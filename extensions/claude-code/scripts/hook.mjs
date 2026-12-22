/**
 * Runs on every hook event: notes what happened and when, and now and then starts `send.mjs` in the background. It
 * must stay fast and silent, because Claude waits for some of these and reads what they print. Only event names,
 * times, ids, tool names and the project are kept; never prompts, commands or output.
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { detectProject } from './project.mjs';
import { appendEvent, due, home, log } from './store.mjs';

const KINDS = {
	SessionStart: 'session',
	UserPromptSubmit: 'prompt',
	PreToolUse: 'tool',
	PostToolUse: 'tool_done',
	PostToolUseFailure: 'tool_done',
	PermissionDenied: 'tool_done',
	PermissionRequest: 'wait',
	Elicitation: 'ask',
	ElicitationResult: 'answer',
	SubagentStart: 'activity',
	SubagentStop: 'agent_done',
	PreCompact: 'activity',
	Stop: 'stop',
	StopFailure: 'stop',
	Interrupt: 'stop',
	SessionEnd: 'stop',
};
/** A running turn is sent this often, so that the dashboard keeps up and a crash loses little. */
const SEND_EVERY_SECONDS = 60;

try {
	// The moment the hook fired, not when Node finished starting.
	const t = Math.round(Date.now() - process.uptime() * 1000) / 1000;
	const input = JSON.parse(readFileSync(0, 'utf8'));
	const kind = KINDS[input.hook_event_name];

	// Compacting restarts the session in the middle of a turn.
	if (kind && input.session_id && !(kind === 'session' && input.source === 'compact')) {
		const event = { t, e: kind };
		if (kind === 'prompt' || kind === 'tool') Object.assign(event, detectProject(input.cwd));
		// Fields that an event doesn't have are left out of the JSON.
		Object.assign(event, { id: input.tool_use_id, name: input.tool_name, agent: input.agent_id });
		if (typeof input.duration_ms === 'number') event.ms = input.duration_ms;
		appendEvent(input.session_id, event);

		if (due('send', SEND_EVERY_SECONDS) || kind === 'stop') {
			spawn(process.execPath, [fileURLToPath(new URL('./send.mjs', import.meta.url)), input.cwd ?? ''], {
				// Not the project: Windows wouldn't let the user move or delete it meanwhile.
				cwd: home(),
				detached: true,
				stdio: 'ignore',
				windowsHide: true,
			}).unref();
		}
	}
} catch (error) {
	log(`hook: ${error?.stack ?? error}`);
}
