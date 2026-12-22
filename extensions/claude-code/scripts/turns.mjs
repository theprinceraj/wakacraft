/**
 * Turns a session's events into agent turns. Pure, so that live hooks and imported transcripts share one set of rules.
 * A session is always replayed from its first event, so what a tool did later can explain what came before.
 *
 * Events (`t` in epoch seconds; `agent` is set for work done by a subagent):
 *   session                a session started or resumed; whatever was still open had crashed
 *   prompt                 the user sent a message (`fresh`: it always begins a new turn)
 *   tool / tool_done       a tool call began / finished (`id`, `name`, and `ms`, its running time without any wait)
 *   wait                   permission is needed for a call to the tool `name`
 *   ask / answer           an MCP server asks the user something while its tool runs / the user answered
 *   agent_done             a subagent finished
 *   activity               any other sign of work
 *   stop                   the turn ended; background agents may go on
 */

/** Silence longer than this, with no tool running, means that the session died or the machine slept. */
export const MAX_IDLE_SECONDS = 15 * 60;
/** A running tool explains a longer silence (builds, test suites), up to a point. */
export const MAX_TOOL_SECONDS = 2 * 3600;
/** Hooks run as separate processes, so events this close together may be recorded in the wrong order. */
const REORDER_SECONDS = 1;

/** Tools that spend their whole running time waiting for the user. */
const INTERACTIVE = new Set(['AskUserQuestion', 'ExitPlanMode']);
/** Tools that only wait for a subagent. They aren't work of their own while that subagent waits for the user. */
const CONTAINERS = new Set(['Agent', 'Task', 'TaskOutput', 'Skill', 'Workflow']);

const round = (seconds) => Math.round(seconds * 1000) / 1000;

/** The events in order, plus a `running` event for the moment each tool really started, after any permission prompt. */
function prepare(events) {
	const called = new Map();
	const ended = new Map();
	const agentEnds = new Map();
	for (const event of events) {
		if (event.e === 'tool') called.set(event.id, event.t);
		if (event.e === 'tool_done' && event.id) ended.set(event.id, event);
		if (event.e === 'agent_done' && event.agent) {
			agentEnds.set(event.agent, Math.max(event.t, agentEnds.get(event.agent) ?? 0));
		}
	}
	const began = new Map();
	const running = [];
	for (const [id, { t, ms, name, agent }] of ended) {
		if (typeof ms !== 'number' || INTERACTIVE.has(name)) continue;
		const start = round(Math.max(t - ms / 1000, called.get(id) ?? 0));
		began.set(id, start);
		running.push({ t: start, e: 'running', id, name, agent });
	}
	return { ordered: [...events, ...running].sort((a, b) => a.t - b.t), ended, began, agentEnds };
}

export function turnsFromEvents(sessionId, events, { maxToolSeconds = MAX_TOOL_SECONDS } = {}) {
	const { ordered, ended, began, agentEnds } = prepare(events);
	const turns = [];
	let turn = null;
	let place = {};
	// Turns without a prompt are numbered after the last one that had one, so that an event recorded late can move
	// their start without giving them a new id.
	let anchor = Math.round((ordered[0]?.t ?? 0) * 1000);
	let unprompted = 0;
	// What was known at the time, without hindsight. Whether a message joins the turn depends on nothing else, or a turn
	// that was already sent could vanish later.
	let heard = 0;
	const calling = new Set();

	const open = (t, { implicit, tools = [] }) => {
		if (!implicit) {
			anchor = Math.round(t * 1000);
			unprompted = 0;
			calling.clear();
		}
		turn = {
			implicit,
			...place,
			segments: [],
			segmentStart: t,
			last: t,
			paused: false,
			/** Running calls by id: `{ name, agent, since }`. */
			tools: new Map(tools),
			/** Calls that wait for the user, by id, or by a stand-in until the call itself is recorded. */
			blocked: new Map(),
			/** Agents at work; the main one is ''. After a stop it is idle until it calls a tool. */
			agents: new Set([...(implicit ? [] : ['']), ...tools.map(([, call]) => call.agent ?? '')]),
		};
	};
	const closeSegment = (end) => {
		if (turn.segmentStart !== null && round(end) > round(turn.segmentStart)) {
			turn.segments.push([round(turn.segmentStart), round(end)]);
		}
		turn.segmentStart = null;
	};
	/** A call that takes time by itself, rather than waiting for the user or for a subagent that does. */
	const works = ([id, { name }]) => !turn.blocked.has(id) && !(turn.blocked.size && CONTAINERS.has(name));
	const limit = () => ([...turn.tools].some(works) ? maxToolSeconds : MAX_IDLE_SECONDS);
	/** Whether an agent is thinking: it has no call that waits. Subagents count once they are known to have finished. */
	const thinks = (agent, t) => {
		if (agent && !(agentEnds.get(agent) > t)) return false;
		const own = (call) => (call.agent ?? '') === agent;
		return (
			![...turn.blocked.values()].some(own) && ![...turn.tools.values()].some((c) => own(c) && CONTAINERS.has(c.name))
		);
	};

	/** Moves the clock to `t`, leaving out the time since the last event if it is too long to have been work. */
	const advance = (t) => {
		if (turn.paused) return;
		if (t - turn.last > limit()) {
			closeSegment(turn.last);
			turn.segmentStart = t;
		}
		turn.last = t;
	};
	/** Pauses the turn when all that is left is waiting for the user, and resumes it when there is work again. */
	const settle = (t) => {
		const busy = () => [...turn.tools].some(works) || [...turn.agents].some((agent) => thinks(agent, t));
		const paused = turn.blocked.size > 0 && !busy();
		if (paused === turn.paused) return;
		if (paused) closeSegment(t);
		else turn.segmentStart = t;
		turn.paused = paused;
		turn.last = t;
	};
	/** Ends the turn at the last moment it was known to be working. */
	const finish = () => {
		closeSegment(turn.last);
		if (turn.segments.length) {
			turns.push({
				turn_id: turn.implicit ? `${sessionId}:${anchor}:${++unprompted}` : `${sessionId}:${anchor}`,
				session_id: sessionId,
				...(turn.project ? { project: turn.project } : {}),
				...(turn.branch ? { branch: turn.branch } : {}),
				segments: turn.segments,
			});
		}
		turn = null;
	};
	/** Ends the turn at `t` and returns the tools that went on running after it: those of background agents. */
	const finishAt = (t) => {
		const carried = [...turn.tools].filter(([id, { name, since }]) => {
			const end = ended.get(id)?.t;
			return (
				end - t > REORDER_SECONDS &&
				end - since <= maxToolSeconds &&
				!turn.blocked.has(id) &&
				!INTERACTIVE.has(name) &&
				!CONTAINERS.has(name)
			);
		});
		if (carried.length) advance(t);
		finish();
		return carried;
	};
	/** Forgets waiting calls that were turned down, which isn't an event: they never finish. */
	const dropRejected = (matches) => {
		for (const [id, call] of turn.blocked) {
			if (ended.has(id) || !matches(call)) continue;
			turn.blocked.delete(id);
			turn.tools.delete(id);
		}
	};
	/** The running call that a permission prompt is about. The prompt names the tool, but not the call or always the agent. */
	const callFor = ({ t, id, name, agent }) => {
		if (id && turn.tools.has(id)) return id;
		const calls = [...turn.tools]
			.filter(([key, call]) => call.name === name && (!agent || call.agent === agent) && !turn.blocked.has(key))
			.map(([key]) => key);
		return calls.find((key) => began.get(key) > t) ?? calls.find((key) => !ended.has(key)) ?? calls.at(-1);
	};

	for (const event of ordered) {
		const { t, id, name, agent } = event;
		if (event.project) place = { project: event.project, branch: event.branch };

		const quiet = t - heard;
		if (event.e !== 'running') heard = t;
		if (event.e === 'tool') calling.add(id);
		if (event.e === 'tool_done') calling.delete(id);

		if (event.e === 'session') {
			if (turn) finish();
			continue;
		}
		if (event.e === 'prompt') {
			// A message sent while Claude works joins the turn. A turn left behind by a crash or by background agents ends.
			let tools;
			const lost = quiet > (calling.size ? maxToolSeconds : MAX_IDLE_SECONDS);
			if (turn && (event.fresh || turn.implicit || lost)) tools = finishAt(t);
			if (!turn) {
				open(t, { implicit: false, tools });
				continue;
			}
		}
		if (!turn) {
			// Without a prompt: background agents, or Claude picking work up again by itself.
			const starts = event.e === 'tool' || (event.e === 'running' && ended.get(id).t - t > REORDER_SECONDS);
			if (!starts) continue;
			open(t, { implicit: true });
		}

		advance(t);
		if (event.e === 'tool' || agent) turn.agents.add(agent ?? '');
		switch (event.e) {
			case 'prompt':
				dropRejected(() => true);
				break;

			case 'tool': {
				turn.tools.set(id, { name, agent, since: t });
				const early = [...turn.blocked].find(
					([key, call]) => !turn.tools.has(key) && call.name === name && (!call.agent || call.agent === agent),
				);
				if (early && t - early[1].since <= REORDER_SECONDS) {
					turn.blocked.delete(early[0]);
					turn.blocked.set(id, { ...early[1], agent });
				} else if (INTERACTIVE.has(name)) turn.blocked.set(id, { name, agent, since: t });
				// An agent that calls its next tool isn't waiting any more.
				dropRejected((call) => call.agent === agent && t - call.since > REORDER_SECONDS);
				break;
			}

			case 'running':
				turn.blocked.delete(id);
				turn.tools.set(id, { name, agent, since: t });
				break;

			case 'wait': {
				const call = callFor(event);
				if (call === undefined) {
					// Questions wait from the start, so their own prompt adds nothing.
					const known = [...turn.blocked.values()].some(
						(other) => other.name === name && (!agent || other.agent === agent),
					);
					if (!known) turn.blocked.set(`wait:${t}`, { name, agent, since: t });
				} else if (!(began.get(call) <= t) && !turn.blocked.has(call)) {
					turn.blocked.set(call, { name, agent: turn.tools.get(call).agent, since: t });
				}
				break;
			}

			case 'ask': {
				const call = [...turn.tools].findLast(
					([key, tool]) => tool.name?.startsWith('mcp__') && !turn.blocked.has(key),
				);
				turn.blocked.set(call?.[0] ?? `ask:${t}`, { asked: true, agent: call?.[1].agent, since: t });
				break;
			}

			case 'answer':
				for (const [key, call] of turn.blocked) if (call.asked) turn.blocked.delete(key);
				break;

			case 'tool_done':
				turn.tools.delete(id);
				turn.blocked.delete(id);
				break;

			case 'agent_done':
				turn.agents.delete(agent);
				for (const calls of [turn.tools, turn.blocked]) {
					for (const [key, call] of calls) if (agent && call.agent === agent) calls.delete(key);
				}
				break;

			case 'stop': {
				const tools = finishAt(t);
				if (tools.length) open(t, { implicit: true, tools });
				continue;
			}
		}
		settle(t);
	}

	// Still running, or cut off: count it up to the last sign of life. It is sent again as it grows.
	if (turn) finish();
	return turns;
}
