/**
 * Estimates agent time for sessions from before the plugin was installed.
 *
 *   node import-history.mjs [--send] [--days 365] [--dir ~/.claude]...
 *
 * Without `--send` it only prints what it found. Sending twice is harmless: a turn keeps its id and is replaced.
 */
import { parseArgs } from 'node:util';

import { connection, postTurns } from './api.mjs';
import { claudeDir, liveSessions } from './store.mjs';
import { readTranscripts, transcriptFiles } from './transcripts.mjs';
import { MAX_IDLE_SECONDS, turnsFromEvents } from './turns.mjs';

/** The server keeps a year; a day less leaves room for the time the import takes. */
const MAX_DAYS = 364;

const { values } = parseArgs({
	options: {
		send: { type: 'boolean', default: false },
		days: { type: 'string', default: String(MAX_DAYS) },
		dir: { type: 'string', multiple: true },
	},
});
const days = Math.min(Number(values.days), MAX_DAYS);
if (!(days > 0)) throw new Error('--days must be a positive number');
const dirs = values.dir ?? [claudeDir()];

const now = Date.now() / 1000;
const files = dirs.flatMap(transcriptFiles);
const live = new Map(dirs.flatMap((dir) => [...liveSessions(dir)]));
const sessions = await readTranscripts(files, {
	// From then on, the session was recorded live.
	until: (session) => live.get(session) ?? now,
});

// Transcripts don't show when Claude waited for permission, so a long tool call can't be told from a long wait and
// gets no more than any other silence.
// Whole sessions are read and old turns left out afterwards: a turn cut in half would get another id.
const since = now - days * 86_400;
const turns = [...sessions]
	.flatMap(([session, events]) => turnsFromEvents(session, events, { maxToolSeconds: MAX_IDLE_SECONDS }))
	.filter((turn) => turn.segments[0][0] >= since);

const projects = new Map();
for (const turn of turns) {
	const seconds = turn.segments.reduce((sum, [start, end]) => sum + end - start, 0);
	const project = projects.get(turn.project) ?? { seconds: 0, turns: 0 };
	projects.set(turn.project, { seconds: project.seconds + seconds, turns: project.turns + 1 });
}
const hours = (seconds) => `${(seconds / 3600).toFixed(1)}h`;
const total = [...projects.values()].reduce((sum, project) => sum + project.seconds, 0);
console.log(
	`${turns.length} turns in ${new Set(turns.map((turn) => turn.session_id)).size} sessions, ${hours(total)} of agent time`,
);
for (const [name, project] of [...projects].sort((a, b) => b[1].seconds - a[1].seconds)) {
	console.log(`${hours(project.seconds).padStart(8)}  ${name ?? 'Unknown project'} (${project.turns} turns)`);
}

const server = connection();
if (!values.send) {
	console.log(`\nNothing was sent. Run again with --send to add this to ${server?.apiUrl ?? 'your dashboard'}.`);
} else {
	if (!server) throw new Error('No API key. Set one in the plugin options first.');
	let sent = 0;
	await postTurns(server, turns, { patient: true, accepted: (batch) => (sent += batch.length) });
	console.log(`\nSent ${sent} turns to ${server.apiUrl}.`);
}
