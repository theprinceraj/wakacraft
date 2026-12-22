import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { arch, hostname, platform, release } from 'node:os';
import { join } from 'node:path';

import { home, log, profileDir } from './store.mjs';

const DEFAULT_API_URL = 'https://wakacraft.tech/api/v1';
const BATCH = 100;
const { version } = JSON.parse(readFileSync(new URL('../.claude-plugin/plugin.json', import.meta.url), 'utf8'));

export const PLUGIN = `claude-code-wakacraft/${version}`;

const configFile = () => join(home(), '.wakatime.cfg');

function readConfig() {
	try {
		const settings = {};
		let section = '';
		for (const line of readFileSync(configFile(), 'utf8').split(/\r?\n/)) {
			const header = /^\s*\[(.+)\]\s*$/.exec(line);
			if (header) section = header[1].trim().toLowerCase();
			const pair = /^\s*([\w-]+)\s*=\s*(.*?)\s*$/.exec(line);
			if (pair && section === 'settings') settings[pair[1]] = pair[2];
		}
		return settings;
	} catch {
		return null;
	}
}

/** Accepts `https://host` as well as `https://host/api/v1`. */
const apiBase = (url) => {
	const base = url.trim().replace(/\/+$/, '');
	return base.endsWith('/api/v1') ? base : `${base}/api/v1`;
};

const optionsFile = () => join(profileDir(), 'connection.json');

function savedOptions() {
	try {
		return JSON.parse(readFileSync(optionsFile(), 'utf8'));
	} catch {
		return null;
	}
}

/** Claude Code gives the plugin's options only to its hooks, so they are kept for the history import. */
function saveOptions(options) {
	if (JSON.stringify(savedOptions()) === JSON.stringify(options)) return;
	if (!options) return rmSync(optionsFile(), { force: true });
	mkdirSync(profileDir(), { recursive: true });
	const temp = `${optionsFile()}.${process.pid}`;
	writeFileSync(temp, JSON.stringify(options), { mode: 0o600 });
	renameSync(temp, optionsFile());
}

/**
 * The API key and server: the plugin's own options, else the config shared with wakacraft's editor extensions. A key
 * only ever goes to the server it was set for, so the two sources are never mixed. `fromHook` says that the options in
 * the environment are current, even if they are empty.
 */
export function connection({ fromHook = false } = {}) {
	const key = process.env.CLAUDE_PLUGIN_OPTION_API_KEY?.trim();
	const url = process.env.CLAUDE_PLUGIN_OPTION_API_URL?.trim();
	const current = key || url ? { ...(key ? { apiKey: key } : {}), apiUrl: apiBase(url || DEFAULT_API_URL) } : null;
	if (fromHook || current) saveOptions(current);
	const options = current ?? (fromHook ? null : savedOptions());
	if (options?.apiKey) return options;

	const shared = sharedConnection();
	if (shared && options && options.apiUrl !== shared.apiUrl) {
		log(`The server URL is set to ${options.apiUrl}, but no API key for it. Set one in the plugin options.`);
		return null;
	}
	return shared;
}

function sharedConnection() {
	const config = readConfig();
	return config?.api_key ? { apiKey: config.api_key, apiUrl: apiBase(config.api_url || DEFAULT_API_URL) } : null;
}

/**
 * wakatime-cli's folder: the one of the editor extensions if they use the same account, else the profile's own. The CLI prefers the key in
 * that folder's config to ours, and would send the time queued there to our server.
 */
export function cliHome({ apiKey, apiUrl }) {
	const shared = sharedConnection();
	return shared?.apiKey === apiKey && shared.apiUrl === apiUrl ? home() : join(profileDir(), 'wakatime');
}

/**
 * Sends turns and calls `accepted` with each batch the server has dealt with. A turn the server rejects as invalid is
 * dealt with too: sending it again can't help. Throws when the server can't be reached or refuses the whole request.
 * With `patient`, a rate limit is waited out instead.
 */
export async function postTurns({ apiKey, apiUrl }, turns, { accepted = () => {}, patient = false } = {}) {
	for (let index = 0; index < turns.length; index += BATCH) {
		const batch = turns.slice(index, index + BATCH);
		const response = await fetch(`${apiUrl}/users/current/agent_turns.bulk`, {
			method: 'POST',
			headers: {
				authorization: `Basic ${Buffer.from(apiKey).toString('base64')}`,
				'content-type': 'application/json',
				'user-agent': `(${platform() === 'win32' ? 'windows' : platform()}-${release()}-${arch()}) ${PLUGIN}`,
				'x-machine-name': encodeURIComponent(hostname()),
			},
			body: JSON.stringify(batch),
			signal: AbortSignal.timeout(30_000),
		});
		if (response.status === 429 && patient) {
			const seconds = Math.min(Number(response.headers.get('retry-after')) || 60, 3600);
			console.log(`The server asks to wait ${seconds} seconds before sending more.`);
			await new Promise((done) => setTimeout(done, seconds * 1000));
			index -= BATCH;
			continue;
		}
		if (!response.ok) throw new Error(`${apiUrl} answered ${response.status}`);
		const { responses } = await response.json();
		responses.forEach(([body, status], position) => {
			if (status >= 400) log(`Turn ${batch[position].turn_id} was rejected: ${body.error}`);
		});
		accepted(batch);
	}
}
