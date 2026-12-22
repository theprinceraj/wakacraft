import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { cliHome, connection, postTurns } from '../scripts/api.mjs';
import { appendEvent, liveSessions, pendingSessions, withLock } from '../scripts/store.mjs';

let home;
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'wakacraft-home-'));
	vi.stubEnv('WAKACRAFT_HOME', home);
	vi.stubEnv('CLAUDE_CONFIG_DIR', '');
	vi.stubEnv('CLAUDE_PLUGIN_OPTION_API_KEY', '');
	vi.stubEnv('CLAUDE_PLUGIN_OPTION_API_URL', '');
});
afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(home, { recursive: true, force: true });
});

const sharedConfig = (url, key) =>
	writeFileSync(join(home, '.wakatime.cfg'), `[settings]\napi_url = ${url}\napi_key = ${key}\n`);
const options = (key, url = '') => {
	vi.stubEnv('CLAUDE_PLUGIN_OPTION_API_KEY', key);
	vi.stubEnv('CLAUDE_PLUGIN_OPTION_API_URL', url);
};

describe('connection', () => {
	it("never sends a key to the other source's server", () => {
		sharedConfig('https://self.example/api/v1', 'shared');
		expect(connection()).toEqual({ apiKey: 'shared', apiUrl: 'https://self.example/api/v1' });
		options('mine');
		expect(connection({ fromHook: true })).toEqual({ apiKey: 'mine', apiUrl: 'https://wakacraft.tech/api/v1' });
		options('', 'https://other.example');
		expect(connection({ fromHook: true })).toBeNull();
	});

	it('keeps the options for the import until they are cleared', () => {
		options('mine', 'https://self.example');
		connection({ fromHook: true });
		options('');
		expect(connection()).toEqual({ apiKey: 'mine', apiUrl: 'https://self.example/api/v1' });
		expect(connection({ fromHook: true })).toBeNull();
		expect(connection()).toBeNull();
	});

	it("refuses another server than the shared config's without a key for it, also in the import", () => {
		sharedConfig('https://a.example/api/v1', 'shared');
		options('', 'https://b.example');
		expect(connection({ fromHook: true })).toBeNull();
		options('');
		expect(connection()).toBeNull();
	});

	it("shares the editor extensions' folder only with the same account", () => {
		const server = { apiKey: 'shared', apiUrl: 'https://a.example/api/v1' };
		expect(cliHome(server)).not.toBe(home);
		sharedConfig(server.apiUrl, 'shared');
		expect(cliHome(server)).toBe(home);
		expect(cliHome({ ...server, apiKey: 'other' })).not.toBe(home);
		expect(cliHome({ ...server, apiUrl: 'https://b.example/api/v1' })).not.toBe(home);
	});

	it("keeps each profile's options and sessions to itself", () => {
		vi.stubEnv('CLAUDE_CONFIG_DIR', join(home, 'work'));
		options('work-key');
		connection({ fromHook: true });
		appendEvent('secret', { t: 5, e: 'prompt' });
		expect(pendingSessions()).toHaveLength(1);

		vi.stubEnv('CLAUDE_CONFIG_DIR', join(home, 'personal'));
		options('');
		expect(pendingSessions()).toEqual([]);
		expect(connection()).toBeNull();
		expect([...liveSessions(join(home, 'work'))]).toEqual([['secret', 5]]);
	});
});

describe('postTurns', () => {
	it('waits out a rate limit when patient, and gives up otherwise', async () => {
		let calls = 0;
		const server = createServer((request, response) => {
			request.resume();
			if (++calls % 2) response.writeHead(429, { 'retry-after': '1' }).end('{}');
			else response.end(JSON.stringify({ responses: [[{ data: {} }, 201]] }));
		});
		await new Promise((done) => server.listen(0, '127.0.0.1', done));
		const target = { apiKey: 'k', apiUrl: `http://127.0.0.1:${server.address().port}` };
		const sent = [];
		await postTurns(target, [{ turn_id: 'a' }], { patient: true, accepted: (batch) => sent.push(...batch) });
		expect(sent).toEqual([{ turn_id: 'a' }]);
		await expect(postTurns(target, [{ turn_id: 'b' }])).rejects.toThrow('429');
		server.close();
	});
});

describe('withLock', () => {
	const lockFile = () => join(home, 'claude-code', 'job.lock');

	it('runs one job at a time', async () => {
		let running = 0;
		let most = 0;
		let runs = 0;
		const job = async () => {
			runs++;
			most = Math.max(most, ++running);
			await new Promise((done) => setTimeout(done, 20));
			running--;
		};
		await Promise.all(Array.from({ length: 4 }, () => withLock('job', 10_000, job)));
		expect({ runs, most }).toEqual({ runs: 4, most: 1 });
	});

	it('gives up while another process holds it, and leaves its lock alone', async () => {
		mkdirSync(join(home, 'claude-code'));
		writeFileSync(lockFile(), 'other');
		const job = vi.fn();
		await withLock('job', 0, job);
		expect(job).not.toHaveBeenCalled();
		expect(readFileSync(lockFile(), 'utf8')).toBe('other');
	});

	it('takes over a lock left behind by a crash', async () => {
		mkdirSync(join(home, 'claude-code'));
		writeFileSync(lockFile(), 'crashed');
		const old = new Date(Date.now() - 10 * 60_000);
		utimesSync(lockFile(), old, old);
		const job = vi.fn();
		await withLock('job', 0, job);
		expect(job).toHaveBeenCalledOnce();
		expect(readdirSync(join(home, 'claude-code'))).toEqual([]);
	});
});

describe('liveSessions', () => {
	it('knows when each session was first recorded', () => {
		appendEvent('one', { t: 5, e: 'session' });
		appendEvent('one', { t: 9, e: 'prompt' });
		appendEvent('two', { t: 7, e: 'prompt' });
		expect([...liveSessions()]).toEqual([
			['one', 5],
			['two', 7],
		]);
	});
});
