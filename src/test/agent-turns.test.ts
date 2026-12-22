import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { GET as getAgentSummaries } from '@/app/api/v1/users/[user]/agent_summaries/route';
import { POST as postTurns } from '@/app/api/v1/users/[user]/agent_turns.bulk/route';
import { GET as getSummaries } from '@/app/api/v1/users/[user]/summaries/route';
import { mongoAgentTurnService } from '@/lib/mongo/agent-turn/agent-turn.service';
import { connectMongo } from '@/lib/mongo/connection';
import { addDays, localDayBounds, todayIn } from '@/lib/util/Time';
import { apiKeyService } from '@/server/api-key/api-key.service';
import { customRuleService } from '@/server/custom-rule/custom-rule.service';
import { dashboardService } from '@/server/dashboard/dashboard.service';
import { projectDetailService } from '@/server/project/project-detail.service';
import { projectService } from '@/server/project/project.service';
import { userProfileService } from '@/server/user/user-profile.service';

import { basicAuth, call } from './api';
import { signUpTestUser } from './users';

const TIMEZONE = 'Asia/Kolkata';
const day = addDays(todayIn(TIMEZONE), -2);
const nextDay = addDays(day, 1);
const at = (hour: number, minute = 0) => localDayBounds(day, TIMEZONE).start + hour * 3600 + minute * 60;

let userId: string;
let apiKey: string;

const turn = (id: string, project: string, ...segments: [number, number][]) => ({
	turn_id: id,
	session_id: id.split(':')[0],
	project,
	branch: 'main',
	segments,
});

const post = (body: unknown[], key = apiKey) =>
	call(postTurns, {
		path: '/api/v1/users/current/agent_turns.bulk',
		method: 'POST',
		body,
		headers: {
			...basicAuth(key),
			'user-agent': 'wakacraft/0.1.0 (windows-10.0.26100-x64) claude-code/2.1.355 claude-code-wakacraft/0.1.0',
			'x-machine-name': 'laptop',
		},
	});

const summaries = async (query = '') =>
	(
		await call(getAgentSummaries, {
			path: `/api/v1/users/current/agent_summaries?start=${day}&end=${nextDay}${query}`,
			headers: basicAuth(apiKey),
		})
	).json;

beforeAll(async () => {
	await connectMongo();
	({
		user: { id: userId },
	} = await signUpTestUser({ body: { email: 'agents@wakacraft.test', name: 'Agents' } }));
	await userProfileService.updateSettings(userId, { timezone: TIMEZONE });
	({ key: apiKey } = await apiKeyService.create(userId, 'test'));
});

afterAll(async () => {
	await (await connectMongo()).disconnect();
});

describe('agent turns', () => {
	it('gives parallel sessions their full time and leaves coding time alone', async () => {
		const { status, json } = await post([
			turn('a:1', 'api', [at(10), at(11)]),
			turn('b:1', 'web', [at(10), at(10, 20)], [at(10, 30), at(11)]),
		]);
		expect(status).toBe(202);
		expect(json.responses).toEqual([
			[{ data: { turn_id: 'a:1' } }, 201],
			[{ data: { turn_id: 'b:1' } }, 201],
		]);

		const agent = await summaries();
		expect(agent.grand_total.total_seconds).toBe(6600);
		expect(agent.data[0].projects).toMatchObject([
			{ name: 'api', total_seconds: 3600 },
			{ name: 'web', total_seconds: 3000 },
		]);

		const coding = await call(getSummaries, {
			path: `/api/v1/users/current/summaries?start=${day}&end=${day}`,
			headers: basicAuth(apiKey),
		});
		expect(coding.json.data[0].grand_total.total_seconds).toBe(0);
	});

	it('records the agent, system and machine', async () => {
		expect(await mongoAgentTurnService.findOne({ userId, turnId: 'a:1' })).toMatchObject({
			editor: 'Claude Code',
			operatingSystem: 'Windows',
			machine: 'laptop',
		});
	});

	it('replaces a turn that is sent again as it grows', async () => {
		await post([turn('a:1', 'api', [at(10), at(11, 30)])]);
		expect((await summaries('&project=api')).grand_total.total_seconds).toBe(5400);
	});

	it('splits a turn at local midnight', async () => {
		await post([turn('c:1', 'night', [at(23, 30), at(25)])]);
		const { data } = await summaries('&project=night');
		expect(data.map((entry: { grand_total: { total_seconds: number } }) => entry.grand_total.total_seconds)).toEqual([
			1800, 3600,
		]);
	});

	it('rejects bad turns one by one', async () => {
		const { json } = await post([
			turn('bad:1', 'api', [at(12), at(11)]),
			turn('bad:2', 'api', [at(10), at(11)], [at(10, 30), at(12)]),
			turn('bad:3', 'api', [Date.now() / 1000, Date.now() / 1000 + 3 * 86_400]),
			{ turn_id: 'bad:4' },
			turn('ok:1', 'api', [at(3), at(3, 1)]),
		]);
		expect(json.responses.map(([, status]: [unknown, number]) => status)).toEqual([400, 400, 400, 400, 201]);
		expect(await mongoAgentTurnService.count({ userId, turnId: { $regex: '^bad' } })).toBe(0);
	});

	it("keeps one user's turns away from another's", async () => {
		const { user } = await signUpTestUser({ body: { email: 'agents2@wakacraft.test', name: 'Other' } });
		const { key } = await apiKeyService.create(user.id, 'test');
		await post([turn('a:1', 'stolen', [at(1), at(2)])], key);
		expect((await mongoAgentTurnService.findOne({ userId, turnId: 'a:1' }))?.project).toBe('api');
	});

	it('shows up on the dashboard and the project page', async () => {
		const view = await dashboardService.getView(userId, '7d');
		expect(view.hasAnyActivity).toBe(true);
		expect(view.totals.rangeSeconds).toBe(0);
		expect(view.agent.projects[0]).toMatchObject({ name: 'api', seconds: 5460 });
		expect(view.agent.daily.find((entry) => entry.date === day)?.series.web).toBe(3000);

		const project = await projectDetailService.getView(userId, 'web', '7d');
		expect(project.totals).toMatchObject({ seconds: 0, agentSeconds: 3000 });
	});

	it('follows custom rules, for stored and new turns, and keeps agent-only projects', async () => {
		const { job } = await customRuleService.replace(userId, [
			{
				id: undefined,
				priority: undefined,
				action: 'change',
				source: 'project',
				operation: 'equals',
				sourceValue: 'web',
				destinations: [{ destination: 'project', destinationValue: 'website' }],
			},
			{
				id: undefined,
				priority: undefined,
				action: 'delete',
				source: 'project',
				operation: 'equals',
				sourceValue: 'night',
				destinations: [],
			},
		]);
		await customRuleService.applyToHistory(job);
		// The renamed project has a record of its own even before new turns arrive, so its page opens.
		expect((await projectService.getByName(userId, 'website')).firstHeartbeatAt).toEqual(new Date(at(10) * 1000));
		await post([turn('b:2', 'web', [at(12), at(13)])]);

		const { projects } = await summaries();
		expect(projects).toMatchObject([
			{ name: 'website', total_seconds: 6600 },
			{ name: 'api', total_seconds: 5460 },
		]);
		const names = (await projectService.list(userId)).map((project) => project.name);
		expect(names).toContain('api');
		expect(names).not.toContain('night');
	});
});
