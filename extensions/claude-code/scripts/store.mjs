import { createHash, randomUUID } from 'node:crypto';
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	utimesSync,
	writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/** Shared with wakacraft's VS Code and Zed extensions: config, wakatime-cli and its offline queue live here. */
export const home = () => process.env.WAKACRAFT_HOME || join(homedir(), '.wakacraft');
export const dataDir = () => join(home(), 'claude-code');

/**
 * Each Claude Code profile (`CLAUDE_CONFIG_DIR`) has options of its own, and so perhaps another account. Its sessions
 * are kept apart, so that they are never sent with another profile's key.
 */
export const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
export function profileDir(dir = claudeDir()) {
	const path = process.platform === 'win32' ? resolve(dir).toLowerCase() : resolve(dir);
	return join(dataDir(), createHash('sha1').update(path).digest('hex').slice(0, 12));
}
const sessionsDir = () => join(profileDir(), 'sessions');
const eventsFile = (session) => join(sessionsDir(), `${session}.jsonl`);
const sentFile = (session) => join(sessionsDir(), `${session}.sent.json`);
const liveSessionsFile = (dir) => join(profileDir(dir), 'live-sessions.txt');

const DAY_MS = 86_400_000;
const KEEP_SENT_MS = 14 * DAY_MS;
const KEEP_UNSENT_MS = 90 * DAY_MS;
const MAX_LOG_BYTES = 1_000_000;

export function log(message) {
	try {
		mkdirSync(dataDir(), { recursive: true });
		const file = join(dataDir(), 'plugin.log');
		if (existsSync(file) && statSync(file).size > MAX_LOG_BYTES) renameSync(file, `${file}.old`);
		appendFileSync(file, `[${new Date().toISOString()}] ${message}\n`);
	} catch {
		// Logging must never be the thing that fails.
	}
}

/** Session ids are UUIDs; anything else is kept from escaping the folder. */
const safeName = (session) =>
	String(session)
		.replace(/[^\w-]/g, '_')
		.slice(0, 200);

/** One small append per event, which is atomic, so parallel hooks never overwrite each other. */
export function appendEvent(session, event) {
	mkdirSync(sessionsDir(), { recursive: true });
	const file = eventsFile(safeName(session));
	if (!existsSync(file)) appendFileSync(liveSessionsFile(), `${safeName(session)} ${event.t}\n`);
	appendFileSync(file, `${JSON.stringify(event)}\n`);
}

/**
 * When live recording of each session began (epoch seconds). Kept for good, unlike the events, so that an import never
 * counts recorded time again. Sessions that ran without the plugin aren't in it.
 */
export function liveSessions(dir) {
	const since = new Map();
	try {
		for (const line of readFileSync(liveSessionsFile(dir), 'utf8').split('\n')) {
			const [session, t] = line.split(' ');
			if (Number(t)) since.set(session, Math.min(Number(t), since.get(session) ?? Infinity));
		}
	} catch {
		// Nothing recorded yet.
	}
	return since;
}

export const signature = (turn) => createHash('sha1').update(JSON.stringify(turn)).digest('base64url');

/** Sessions with events that the server hasn't confirmed. Fully sent ones are dropped after two weeks. */
export function pendingSessions() {
	if (!existsSync(sessionsDir())) return [];
	const pending = [];
	for (const file of readdirSync(sessionsDir())) {
		if (!file.endsWith('.jsonl')) continue;
		const session = file.slice(0, -'.jsonl'.length);
		const { size, mtimeMs } = statSync(eventsFile(session));
		let sent = { size: 0, turns: {} };
		try {
			sent = JSON.parse(readFileSync(sentFile(session), 'utf8'));
		} catch {
			// Nothing sent yet.
		}
		const age = Date.now() - mtimeMs;
		if (age > (sent.size === size ? KEEP_SENT_MS : KEEP_UNSENT_MS)) {
			rmSync(eventsFile(session), { force: true });
			rmSync(sentFile(session), { force: true });
		} else if (sent.size !== size) pending.push({ session, sent: sent.turns });
	}
	return pending;
}

/** A session's events and how many bytes they took up, which is what `markSent` confirms. */
export function readEvents(session) {
	const buffer = readFileSync(eventsFile(session));
	const events = buffer
		.toString('utf8')
		.split('\n')
		.flatMap((line) => {
			try {
				return line ? [JSON.parse(line)] : [];
			} catch {
				return [];
			}
		});
	return { size: buffer.length, events };
}

export function markSent(session, size, turns) {
	const file = sentFile(session);
	writeFileSync(`${file}.tmp`, JSON.stringify({ size, turns }));
	renameSync(`${file}.tmp`, file);
}

/** True, at most once per `seconds` and profile, for the caller that should do the job called `name`. */
export function due(name, seconds) {
	const file = join(profileDir(), `${name}.stamp`);
	try {
		if (Date.now() - statSync(file).mtimeMs < seconds * 1000) return false;
		utimesSync(file, new Date(), new Date());
	} catch {
		mkdirSync(profileDir(), { recursive: true });
		writeFileSync(file, '');
	}
	return true;
}

/** A running job refreshes its lock, so one this old was left behind by a crash. */
const LOCK_STALE_MS = 2 * 60_000;
const LOCK_REFRESH_MS = 20_000;

/** Takes the lock file, or takes it over from a crashed process. False while another process holds it. */
function acquire(lock, token) {
	try {
		writeFileSync(lock, token, { flag: 'wx' });
		return true;
	} catch (error) {
		if (error.code !== 'EEXIST' && error.code !== 'EPERM') throw error;
	}
	try {
		if (Date.now() - statSync(lock).mtimeMs <= LOCK_STALE_MS) return false;
		const owner = readFileSync(lock, 'utf8');
		// Only one process can move the file away. If it was replaced in the meantime, it goes back.
		const moved = `${lock}.${token}`;
		renameSync(lock, moved);
		if (readFileSync(moved, 'utf8') === owner) rmSync(moved, { force: true });
		else renameSync(moved, lock);
	} catch {
		// Released or taken over in between.
	}
	return false;
}

/** Runs `job` while holding the machine-wide lock `name`, or not at all if it isn't free within `waitMs`. */
export async function withLock(name, waitMs, job) {
	mkdirSync(dataDir(), { recursive: true });
	const lock = join(dataDir(), `${name}.lock`);
	const token = randomUUID();
	const deadline = Date.now() + waitMs;
	// A second try right away, because the first may only have cleared a stale lock.
	for (let tries = 1; !acquire(lock, token); tries++) {
		if (tries > 1 && Date.now() >= deadline) return;
		await new Promise((done) => setTimeout(done, 250));
	}
	const mine = () => {
		try {
			return readFileSync(lock, 'utf8') === token;
		} catch {
			return false;
		}
	};
	const refresh = setInterval(() => {
		try {
			if (mine()) utimesSync(lock, new Date(), new Date());
		} catch {
			// Tried again soon.
		}
	}, LOCK_REFRESH_MS);
	try {
		await job();
	} finally {
		clearInterval(refresh);
		if (mine()) rmSync(lock, { force: true });
	}
}
