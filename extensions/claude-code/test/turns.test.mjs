import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { unzipEntry } from '../scripts/cli.mjs';
import { detectProject } from '../scripts/project.mjs';
import { eventsFromLine } from '../scripts/transcripts.mjs';
import { turnsFromEvents } from '../scripts/turns.mjs';

const T = 1_800_000_000;
const MIN = 60;
const e = (minute, kind, extra = {}) => ({ t: T + minute * MIN, e: kind, ...extra });
/** Segments in minutes from T, one list per turn. */
const segments = (events, options) =>
	turnsFromEvents('s', events, options).map((turn) => turn.segments.map((pair) => pair.map((t) => (t - T) / MIN)));

describe('turnsFromEvents', () => {
	it('counts from prompt to stop, and not in between turns', () => {
		const events = [e(0, 'prompt', { project: 'api', branch: 'main' }), e(3, 'stop'), e(10, 'prompt'), e(12, 'stop')];
		expect(segments(events)).toEqual([[[0, 3]], [[10, 12]]]);
		expect(turnsFromEvents('s', events)[0]).toMatchObject({ turn_id: `s:${T * 1000}`, project: 'api', branch: 'main' });
	});

	it('counts a tool that runs longer than the idle limit', () => {
		expect(
			segments([e(0, 'prompt'), e(1, 'tool', { id: 'a' }), e(46, 'tool_done', { id: 'a' }), e(47, 'stop')]),
		).toEqual([[[0, 47]]]);
	});

	it('leaves out the wait for permission, but not the tool that follows it', () => {
		const events = [
			e(0, 'prompt'),
			e(1, 'tool', { id: 'a', name: 'Bash' }),
			e(1, 'wait', { name: 'Bash' }),
			e(31, 'tool_done', { id: 'a', name: 'Bash', ms: 5 * MIN * 1000 }),
			e(32, 'stop'),
		];
		expect(segments(events)).toEqual([
			[
				[0, 1],
				[26, 32],
			],
		]);
	});

	it('handles a permission prompt recorded just before its tool', () => {
		const events = [
			e(0, 'prompt'),
			{ t: T + 60, e: 'wait', name: 'Bash' },
			{ t: T + 60.05, e: 'tool', id: 'a', name: 'Bash' },
			e(11, 'tool_done', { id: 'a', name: 'Bash', ms: 60_000 }),
			e(12, 'stop'),
		];
		expect(segments(events)).toEqual([
			[
				[0, 1],
				[10, 12],
			],
		]);
	});

	it('leaves out the time a question waits for its answer', () => {
		const question = { id: 'q', name: 'AskUserQuestion' };
		const events = [
			e(0, 'prompt'),
			e(2, 'tool', question),
			e(2, 'wait', { name: 'AskUserQuestion' }),
			e(9, 'tool_done', { ...question, ms: 7 * MIN * 1000 }),
			e(10, 'stop'),
		];
		expect(segments(events)).toEqual([
			[
				[0, 2],
				[9, 10],
			],
		]);
	});

	it('ends at the prompt when the user walks away from it', () => {
		expect(
			segments([
				e(0, 'prompt'),
				e(2, 'tool', { id: 'a', name: 'Bash' }),
				e(2, 'wait', { name: 'Bash' }),
				e(300, 'stop'),
			]),
		).toEqual([[[0, 2]]]);
	});

	it('ends a crashed turn at its last sign of life', () => {
		const crashed = [e(0, 'prompt'), e(4, 'tool', { id: 'a' })];
		expect(segments(crashed)).toEqual([[[0, 4]]]);
		expect(segments([...crashed, e(9, 'session'), e(10, 'prompt'), e(11, 'stop')])).toEqual([[[0, 4]], [[10, 11]]]);
	});

	it('leaves out a night asleep in the middle of a turn', () => {
		expect(segments([e(0, 'prompt'), e(5, 'activity'), e(500, 'activity'), e(502, 'stop')])).toEqual([
			[
				[0, 5],
				[500, 502],
			],
		]);
	});

	it('keeps a message sent while Claude works in the same turn', () => {
		expect(segments([e(0, 'prompt'), e(2, 'tool', { id: 'a' }), e(3, 'prompt'), e(6, 'stop')])).toEqual([[[0, 6]]]);
	});

	it('counts background agents after the stop, without the idle time before the next prompt', () => {
		const events = [
			e(0, 'prompt'),
			e(1, 'stop'),
			e(2, 'tool', { id: 'b' }),
			e(5, 'tool_done', { id: 'b' }),
			e(12, 'prompt'),
			e(13, 'stop'),
		];
		expect(segments(events)).toEqual([[[0, 1]], [[2, 5]], [[12, 13]]]);
	});

	describe('with parallel tools', () => {
		const bash = (id, extra) => ({ id, name: 'Bash', ...extra });
		const read = (id, extra) => ({ id, name: 'Read', ...extra });

		it('keeps waiting for permission when another tool ends', () => {
			const events = [
				e(0, 'prompt'),
				e(1, 'tool', bash('a')),
				e(1, 'tool', read('b')),
				e(1, 'wait', { name: 'Bash' }),
				e(3, 'tool_done', read('b', { ms: 2 * MIN * 1000 })),
				e(40, 'tool_done', bash('a', { ms: 5 * MIN * 1000 })),
				e(41, 'stop'),
			];
			expect(segments(events)).toEqual([
				[
					[0, 3],
					[35, 41],
				],
			]);
			// Before the answer, too.
			expect(segments(events.slice(0, 5))).toEqual([[[0, 3]]]);
		});

		it('tells which of two calls to the same tool is waiting', () => {
			const events = [
				e(0, 'prompt'),
				e(1, 'tool', bash('a')),
				e(1, 'tool', bash('b')),
				e(1, 'wait', { name: 'Bash' }),
				e(2, 'tool_done', bash('b', { ms: MIN * 1000 })),
				e(60, 'tool_done', bash('a', { ms: MIN * 1000 })),
				e(61, 'stop'),
			];
			expect(segments(events)).toEqual([
				[
					[0, 2],
					[59, 61],
				],
			]);
		});

		it('does not count a subagent that waits for permission as work of its parent', () => {
			const events = [
				e(0, 'prompt'),
				e(1, 'tool', { id: 'p', name: 'Agent' }),
				e(2, 'tool', bash('c', { agent: 'x' })),
				e(2, 'wait', { name: 'Bash' }),
				e(30, 'tool_done', bash('c', { agent: 'x', ms: MIN * 1000 })),
				e(31, 'tool_done', { id: 'p', name: 'Agent', ms: 30 * MIN * 1000 }),
				e(32, 'stop'),
			];
			expect(segments(events)).toEqual([
				[
					[0, 2],
					[29, 32],
				],
			]);
		});
	});

	it('leaves out the time an MCP server waits for an answer', () => {
		const call = { id: 'm', name: 'mcp__shop__buy' };
		const events = [
			e(0, 'prompt'),
			e(1, 'tool', call),
			e(2, 'ask'),
			e(12, 'answer'),
			e(13, 'tool_done', { ...call, ms: 12 * MIN * 1000 }),
			e(14, 'stop'),
		];
		expect(segments(events)).toEqual([
			[
				[0, 2],
				[12, 14],
			],
		]);
	});

	it('counts a background tool that is still running at the stop, up to its end', () => {
		const tool = { id: 'b', name: 'Bash', agent: 'x' };
		const events = [
			e(0, 'prompt', { project: 'api' }),
			e(1, 'tool', tool),
			e(2, 'stop'),
			e(32, 'tool_done', { ...tool, ms: 31 * MIN * 1000 }),
			e(33, 'stop'),
		];
		expect(segments(events)).toEqual([[[0, 2]], [[2, 33]]]);
		expect(turnsFromEvents('s', events)[1]).toMatchObject({ project: 'api', turn_id: `s:${T * 1000}:1` });
		// A prompt in the meantime takes over without a gap or an overlap.
		expect(segments([...events.slice(0, 3), e(10, 'prompt'), e(12, 'stop'), ...events.slice(3)])).toEqual([
			[[0, 2]],
			[[2, 10]],
			[[10, 12]],
			[[12, 33]],
		]);
	});

	it('does not count a tool that was interrupted', () => {
		const tool = { id: 'a', name: 'Bash' };
		expect(segments([e(0, 'prompt'), e(1, 'tool', tool), e(5, 'stop'), e(90, 'prompt'), e(91, 'stop')])).toEqual([
			[[0, 5]],
			[[90, 91]],
		]);
	});

	it('keeps the id of a turn without a prompt when an earlier event is recorded late', () => {
		const events = [e(0, 'prompt'), e(1, 'stop'), e(3, 'tool', { id: 'b' }), e(5, 'tool_done', { id: 'b' })];
		const late = [...events, e(2, 'tool', { id: 'c' })];
		const ids = (list) => turnsFromEvents('s', list).map((turn) => turn.turn_id);
		expect(ids(late)).toEqual(ids(events));
		expect(segments(late)).toEqual([[[0, 1]], [[2, 5]]]);
	});

	it('counts a long build during which the user sends a message', () => {
		const events = [
			e(0, 'prompt'),
			e(1, 'tool', { id: 'a', name: 'Bash' }),
			e(31, 'prompt'),
			e(50, 'tool_done', { id: 'a', name: 'Bash', ms: 49 * MIN * 1000 }),
			e(51, 'stop'),
		];
		expect(segments(events)).toEqual([[[0, 51]]]);
	});

	it('does not treat a rejected tool as still running', () => {
		const events = [
			e(0, 'prompt'),
			e(1, 'tool', { id: 'a', name: 'Bash' }),
			e(1, 'wait', { name: 'Bash' }),
			e(5, 'tool', { id: 'b', name: 'Read' }),
			e(6, 'tool_done', { id: 'b', name: 'Read', ms: MIN * 1000 }),
			e(60, 'activity'),
			e(61, 'stop'),
		];
		expect(segments(events)).toEqual([
			[
				[0, 1],
				[5, 6],
				[60, 61],
			],
		]);
	});

	it('counts the thinking of one subagent while another waits for permission', () => {
		const work = (minute, id) => [
			e(minute, 'tool', { id, name: 'Read', agent: 'y' }),
			e(minute + 1, 'tool_done', { id, name: 'Read', agent: 'y', ms: MIN * 1000 }),
		];
		const events = [
			e(0, 'prompt'),
			e(0, 'tool', { id: 'p', name: 'Agent' }),
			e(1, 'tool', { id: 'c', name: 'Bash', agent: 'x' }),
			e(1, 'activity', { agent: 'y' }),
			e(1, 'wait', { name: 'Bash' }),
			...work(3, 'r1'),
			...work(8, 'r2'),
			e(12, 'agent_done', { agent: 'y' }),
			e(40, 'tool_done', { id: 'c', name: 'Bash', agent: 'x', ms: MIN * 1000 }),
			e(41, 'stop'),
		];
		expect(segments(events)).toEqual([
			[
				[0, 12],
				[39, 41],
			],
		]);
	});

	it('never takes back a turn once a background tool turns out to have been running', () => {
		const tool = { id: 'b', name: 'Bash', agent: 'x' };
		const events = [
			e(0, 'prompt'),
			e(1, 'tool', tool),
			e(2, 'stop'),
			e(5, 'prompt'),
			e(6, 'activity'),
			e(25, 'prompt'),
			e(26, 'activity'),
			e(40, 'tool_done', { ...tool, ms: 39 * MIN * 1000 }),
			e(41, 'stop'),
		];
		const ids = (list) => turnsFromEvents('s', list).map((turn) => turn.turn_id);
		expect(ids(events)).toEqual(expect.arrayContaining(ids(events.slice(0, 7))));
	});

	it('counts a background tool that was approved after a long wait', () => {
		const tool = { id: 'b', name: 'Bash', agent: 'x' };
		const events = [
			e(0, 'prompt'),
			e(1, 'tool', tool),
			e(1, 'wait', { name: 'Bash' }),
			e(181, 'stop'),
			e(190, 'tool_done', { ...tool, ms: 10 * MIN * 1000 }),
			e(191, 'stop'),
		];
		expect(segments(events).at(-1)).toEqual([[181, 191]]);
	});

	it('keeps its promises for any order of events', () => {
		// A fixed seed, so that a failure can be repeated.
		let seed = 7;
		const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
		const kinds = 'prompt tool tool tool_done tool_done tool_done wait ask answer agent_done activity stop'.split(' ');
		for (let run = 0; run < 3000; run++) {
			const events = [];
			const calls = [];
			let t = T;
			let sent = [];
			for (let step = 0; step < 14; step++) {
				// Recorded times are whole milliseconds.
				t = Math.round((t + [0, 0.001, 0.4, 30, 400, 1500][random(6)]) * 1000) / 1000;
				const event = { t, e: kinds[random(kinds.length)], agent: [undefined, 'x', 'y'][random(3)] };
				if (event.e === 'tool') {
					Object.assign(event, { id: `${step}`, name: ['Bash', 'Agent', 'mcp__a__b', 'AskUserQuestion'][random(4)] });
					calls.push(event);
				} else if (event.e === 'wait') event.name = 'Bash';
				else if (event.e === 'tool_done') {
					const call = calls.splice(random(calls.length || 1), 1)[0];
					if (!call) continue;
					Object.assign(event, call, { t, e: 'tool_done', ms: Math.round((t - call.t) * [1000, 500][random(2)]) });
				}
				events.push(event);

				const turns = turnsFromEvents('s', events);
				const times = turns.flatMap((turn) => turn.segments.flat());
				const ids = turns.map((turn) => turn.turn_id);
				expect(times).toEqual([...times].sort((a, b) => a - b));
				expect(turns.flatMap((turn) => turn.segments).every(([start, end]) => end > start)).toBe(true);
				expect(new Set(ids).size).toBe(ids.length);
				const lost = sent.filter((id) => !ids.includes(id));
				if (lost.length) throw new Error(`${lost} vanished: ${JSON.stringify(events)}`);
				sent = ids;
			}
		}
	});

	it('does not depend on the order events were written in', () => {
		const events = [e(0, 'prompt'), e(1, 'tool', { id: 'a' }), e(5, 'tool_done', { id: 'a' }), e(6, 'stop')];
		expect(segments([...events].reverse())).toEqual(segments(events));
	});

	it('drops turns without any time in them', () => {
		expect(segments([e(0, 'prompt'), e(0, 'stop'), e(3, 'tool_done', { id: 'x' })])).toEqual([]);
	});
});

describe('transcripts', () => {
	const timestamp = new Date(T * 1000).toISOString();
	const line = (type, content, extra = {}) => ({ type, timestamp, message: { content }, ...extra });

	it('reads prompts, tools, results, interruptions and turn ends', () => {
		const kinds = (input) => eventsFromLine(input).map((event) => event.e);
		expect(kinds(line('user', 'hello'))).toEqual(['prompt']);
		expect(kinds(line('user', 'sub task', { isSidechain: true }))).toEqual(['activity']);
		expect(kinds(line('user', [{ type: 'text', text: '[Request interrupted by user]' }]))).toEqual(['stop']);
		expect(kinds(line('user', [{ type: 'tool_result', tool_use_id: 'a' }]))).toEqual(['tool_done']);
		expect(kinds(line('assistant', [{ type: 'text', text: 'hi' }]))).toEqual(['activity']);
		expect(
			kinds(
				line('assistant', [
					{ type: 'tool_use', id: 'a' },
					{ type: 'tool_use', id: 'b' },
				]),
			),
		).toEqual(['tool', 'tool']);
		expect(kinds({ type: 'system', subtype: 'turn_duration', timestamp })).toEqual(['stop']);
		expect(kinds({ type: 'attachment', timestamp })).toEqual([]);
	});

	it('starts a new turn at each prompt, without the idle time before it', () => {
		const at = (minute, type, content) => ({
			type,
			timestamp: new Date((T + minute * MIN) * 1000).toISOString(),
			message: { content },
		});
		const events = [at(0, 'user', 'a'), at(2, 'assistant', []), at(10, 'user', 'b'), at(11, 'assistant', [])];
		expect(segments(events.flatMap(eventsFromLine))).toEqual([[[0, 2]], [[10, 11]]]);
	});
});

describe('detectProject', () => {
	const root = mkdtempSync(join(tmpdir(), 'wakacraft-'));
	const write = (path, text) => {
		mkdirSync(join(root, path, '..'), { recursive: true });
		writeFileSync(join(root, path), text);
	};

	it('finds the repository, its worktrees and submodules, and the branch', () => {
		write('api/.git/HEAD', 'ref: refs/heads/feat/x\n');
		write('api/src/deep/file.ts', '');
		write('api/.git/worktrees/wt/HEAD', 'ref: refs/heads/wt-branch\n');
		write('wt/.git', `gitdir: ${join(root, 'api/.git/worktrees/wt')}\n`);
		write('api/lib/.git', 'gitdir: ../.git/modules/lib\n');
		expect(detectProject(join(root, 'api/src/deep'))).toEqual({ project: 'api', branch: 'feat/x' });
		expect(detectProject(join(root, 'wt'))).toEqual({ project: 'api', branch: 'wt-branch' });
		expect(detectProject(join(root, 'api/lib')).project).toBe('lib');
	});

	it('prefers a .wakatime-project file and falls back to the folder', () => {
		write('named/.git/HEAD', 'ref: refs/heads/main\n');
		write('named/.wakatime-project', 'Client work\n');
		mkdirSync(join(root, 'plain'));
		expect(detectProject(join(root, 'named'))).toEqual({ project: 'Client work', branch: 'main' });
		expect(detectProject(join(root, 'plain')).project).toBe('plain');
	});
});

describe('unzipEntry', () => {
	it('inflates the named file', () => {
		const name = Buffer.from('tool.exe');
		const body = deflateRawSync(Buffer.from('binary'));
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(name.length, 26);
		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(8, 10);
		central.writeUInt32LE(body.length, 20);
		central.writeUInt16LE(name.length, 28);
		const end = Buffer.alloc(22);
		end.writeUInt32LE(0x06054b50, 0);
		end.writeUInt16LE(1, 10);
		end.writeUInt32LE(30 + name.length + body.length, 16);
		const zip = Buffer.concat([local, name, body, central, name, end]);
		expect(unzipEntry(zip, 'tool.exe').toString()).toBe('binary');
	});
});
