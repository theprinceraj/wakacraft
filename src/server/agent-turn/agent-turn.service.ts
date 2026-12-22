import { mongoAgentTurnService } from '@/lib/mongo/agent-turn/agent-turn.service';
import { eachDate, localDayBounds } from '@/lib/util/Time';
import { applyRules } from '@/server/custom-rule/custom-rule.matcher';
import { customRuleService } from '@/server/custom-rule/custom-rule.service';
import { machineService } from '@/server/machine/machine.service';
import { projectService } from '@/server/project/project.service';
import { computeAgentTotals, type AgentTotals } from '@/server/stats/engine';
import { statsService } from '@/server/stats/stats.service';
import { parseUserAgent } from '@/server/user-agent/user-agent.parser';

import { AgentTurnRequestSchema, type AgentSummariesQuery } from './agent-turn.request.dto';
import { toAgentTotals, type AgentSummariesResponse } from './agent-turn.response.dto';

type ItemResult = [{ data: { turn_id: string } }, 201] | [{ error: string }, 400];

export interface AgentTime extends AgentTotals {
	/** One entry per requested date, in order. */
	days: (AgentTotals & { date: string })[];
}

class AgentTurnService {
	/** Validates each turn on its own. Re-sending a `turn_id` replaces that turn, which is how a running one grows. */
	public async upsertMany(
		userId: string,
		raw: unknown[],
		context: { userAgent: string | null; machineName: string | null },
	): Promise<ItemResult[]> {
		const machineName = context.machineName?.trim().slice(0, 256) || null;
		const [machines, rules] = await Promise.all([
			machineService.touchMany(userId, [machineName]),
			customRuleService.rulesFor(userId),
		]);
		const agent = parseUserAgent(context.userAgent);
		const source = {
			editor: agent.editor ?? undefined,
			operatingSystem: agent.os ?? undefined,
			machine: machineName ? machines.get(machineName)?.name : undefined,
		};
		const touched: { project: string; time: number }[] = [];

		const results = await Promise.all(
			raw.map(async (item): Promise<ItemResult> => {
				const parsed = AgentTurnRequestSchema.safeParse(item);
				if (!parsed.success) return [{ error: parsed.error.issues[0]?.message ?? 'Invalid agent turn' }, 400];

				const { turnId, ...fields } = parsed.data;
				const accepted: ItemResult = [{ data: { turn_id: turnId } }, 201];
				const turn = applyRules({ ...fields, ...source }, rules);
				// Dropped by a delete rule, but still acknowledged so that the plugin doesn't retry it forever.
				if (!turn) return accepted;

				await mongoAgentTurnService.updateOne(
					{ userId, turnId },
					{ $set: turn, $setOnInsert: { userId, turnId } },
					{ upsert: true, setDefaultsOnInsert: true },
				);
				if (turn.project) {
					touched.push({ project: turn.project, time: turn.startTime }, { project: turn.project, time: turn.endTime });
				}
				return accepted;
			}),
		);
		await projectService.touchFromHeartbeats(userId, touched);
		return results;
	}

	/** Agent time on each of `dates` (consecutive local dates) and in total. */
	public async getTime(userId: string, dates: string[], timezone: string, project?: string): Promise<AgentTime> {
		const { start } = localDayBounds(dates[0], timezone);
		const { end } = localDayBounds(dates.at(-1)!, timezone);
		const turns = await mongoAgentTurnService.findOverlapping(userId, start, end, project);
		return {
			...computeAgentTotals(turns, start, end),
			days: dates.map((date) => {
				const day = localDayBounds(date, timezone);
				return { date, ...computeAgentTotals(turns, day.start, day.end) };
			}),
		};
	}

	public async getSummaries(userId: string, query: AgentSummariesQuery): Promise<AgentSummariesResponse> {
		const { timezone } = await statsService.resolveSettings(userId);
		const time = await this.getTime(userId, eachDate(query.start, query.end), timezone, query.project);
		return {
			...toAgentTotals(time),
			data: time.days.map((day) => ({ date: day.date, ...toAgentTotals(day) })),
			timezone,
		};
	}
}

export const agentTurnService = new AgentTurnService();
