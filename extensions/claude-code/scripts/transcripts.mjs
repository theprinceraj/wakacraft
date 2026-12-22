/** Reads Claude Code's own transcripts as the events that `turns.mjs` understands. */
import { createReadStream, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import { detectProject } from './project.mjs';

export function transcriptFiles(claudeDir) {
	const projects = join(claudeDir, 'projects');
	if (!existsSync(projects)) return [];
	return readdirSync(projects, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile() && entry.name.endsWith('.jsonl'))
		.map((entry) => join(entry.parentPath, entry.name));
}

const projects = new Map();
/** Folders repeat on every line, so each is looked up once. The branch is the one noted at the time. */
function place(line) {
	if (!line.cwd) return {};
	if (!projects.has(line.cwd)) projects.set(line.cwd, detectProject(line.cwd).project);
	return {
		project: projects.get(line.cwd),
		branch: line.gitBranch && line.gitBranch !== 'HEAD' ? line.gitBranch : undefined,
	};
}

/** The events in one transcript line; none for bookkeeping lines. */
export function eventsFromLine(line) {
	const t = Date.parse(line.timestamp) / 1000;
	if (!t) return [];

	if (line.type === 'system') return line.subtype === 'turn_duration' && !line.isSidechain ? [{ t, e: 'stop' }] : [];

	const content = line.message?.content;
	const blocks = Array.isArray(content) ? content : [];
	if (line.type === 'assistant') {
		const tools = blocks.filter((block) => block.type === 'tool_use');
		if (!tools.length) return [{ t, e: 'activity' }];
		return tools.map((block) => ({ t, e: 'tool', id: block.id, name: block.name, ...place(line) }));
	}
	if (line.type !== 'user') return [];

	const results = blocks.filter((block) => block.type === 'tool_result');
	if (results.length) return results.map((block) => ({ t, e: 'tool_done', id: block.tool_use_id }));
	if (line.isSidechain) return [{ t, e: 'activity' }];

	const text = typeof content === 'string' ? content : (blocks.find((block) => block.type === 'text')?.text ?? '');
	if (text.startsWith('[Request interrupted')) return [{ t, e: 'stop' }];
	return [{ t, e: 'prompt', fresh: true, ...place(line) }];
}

/** Events per session. Resumed and forked sessions repeat earlier lines, so each line counts once, by its uuid. */
export async function readTranscripts(files, { until }) {
	const sessions = new Map();
	const seen = new Set();
	for (const file of files) {
		const names = new Map();
		for await (const text of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) {
			let line;
			try {
				line = JSON.parse(text);
			} catch {
				continue;
			}
			if (!line.sessionId || !line.uuid || seen.has(line.uuid)) continue;
			seen.add(line.uuid);
			for (const event of eventsFromLine(line)) {
				if (line.agentId) event.agent = line.agentId;
				if (event.t >= until(line.sessionId)) continue;
				if (event.e === 'tool') names.set(event.id, event.name);
				if (event.e === 'tool_done') event.name = names.get(event.id);
				if (!sessions.has(line.sessionId)) sessions.set(line.sessionId, []);
				sessions.get(line.sessionId).push(event);
			}
		}
	}
	return sessions;
}
