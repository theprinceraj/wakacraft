/**
 * wakatime-cli reads Claude Code's transcripts for coding time, tokens and line changes. This is the same copy that
 * wakacraft's VS Code extension installs (`extensions/vscode/src/cli.ts`), in the same home, so they share its state.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';

import { cliHome, PLUGIN } from './api.mjs';
import { due, home, log, withLock } from './store.mjs';

const RELEASES = 'https://github.com/wakatime/wakatime-cli/releases';
const OS = {
	win32: 'windows',
	darwin: 'darwin',
	linux: 'linux',
	freebsd: 'freebsd',
	openbsd: 'openbsd',
	netbsd: 'netbsd',
};
const ARCH = { x64: 'amd64', arm64: 'arm64', ia32: '386', arm: 'arm' };
const EXTENSION = process.platform === 'win32' ? '.exe' : '';
const RETRY_SECONDS = 600;
/** The first run reads every transcript on the machine, which can take many minutes. */
const TIMEOUT_MS = 30 * 60_000;

/** The one file in a release archive. Sizes come from the central directory; local headers may leave them out. */
export function unzipEntry(zip, name) {
	const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
	if (end === -1) throw new Error('Not a zip archive');
	let offset = zip.readUInt32LE(end + 16);
	for (let entry = zip.readUInt16LE(end + 10); entry > 0; entry--) {
		const nameLength = zip.readUInt16LE(offset + 28);
		if (zip.toString('utf8', offset + 46, offset + 46 + nameLength) === name) {
			const local = zip.readUInt32LE(offset + 42);
			const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
			const data = zip.subarray(start, start + zip.readUInt32LE(offset + 20));
			return zip.readUInt16LE(offset + 10) === 0 ? data : inflateRawSync(data);
		}
		offset += 46 + nameLength + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32);
	}
	throw new Error(`${name} is not in the archive`);
}

async function get(url) {
	const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
	if (!response.ok) throw new Error(`${url} answered ${response.status}`);
	return Buffer.from(await response.arrayBuffer());
}

/** Downloads the latest release and checks it against the published SHA-256 before anything runs it. */
async function install(asset, path) {
	const [zip, checksums] = await Promise.all([
		get(`${RELEASES}/latest/download/${asset}.zip`),
		get(`${RELEASES}/latest/download/checksums_sha256.txt`),
	]);
	const line = checksums
		.toString('utf8')
		.split(/\r?\n/)
		.find((entry) => entry.trim().split(/\s+/)[1]?.replace(/^\*/, '') === `${asset}.zip`);
	const expected = line?.trim().split(/\s+/)[0].toLowerCase();
	if (!expected || createHash('sha256').update(zip).digest('hex') !== expected) {
		throw new Error(`${asset}.zip failed its checksum check`);
	}
	mkdirSync(home(), { recursive: true });
	const temp = `${path}.${process.pid}.download`;
	writeFileSync(temp, unzipEntry(zip, asset + EXTENSION));
	chmodSync(temp, 0o755);
	try {
		renameSync(temp, path);
	} catch (error) {
		// Another process installed it first, and Windows won't replace a running program.
		rmSync(temp, { force: true });
		if (!existsSync(path)) throw error;
	}
}

/** Runs one wakatime-cli at a time: a second one would read the same transcripts and send the same activity again. */
export const syncActivity = (server, projectFolder) => withLock('sync', 0, () => runCli(server, projectFolder));

async function runCli(server, projectFolder) {
	const os = OS[process.platform];
	const cpu = ARCH[process.arch];
	if (!os || !cpu) return;
	const asset = `wakatime-cli-${os}-${cpu}`;
	const path = join(home(), asset + EXTENSION);
	if (!existsSync(path)) {
		if (!due('cli-install', RETRY_SECONDS)) return;
		await install(asset, path);
	}

	const cwd = cliHome(server);
	mkdirSync(cwd, { recursive: true });
	const args = ['--sync-ai-activity', '--plugin', PLUGIN];
	args.push('--api-url', server.apiUrl, '--log-file', join(cwd, 'wakacraft.log'));
	if (projectFolder) args.push('--project-folder', projectFolder);
	// The key goes through the environment, where other users of the machine can't see it.
	const env = { ...process.env, WAKATIME_HOME: cwd, WAKATIME_API_KEY: server.apiKey };
	await new Promise((done) => {
		execFile(path, args, { cwd, env, timeout: TIMEOUT_MS, windowsHide: true }, (error, _stdout, stderr) => {
			if (error) log(`wakatime-cli: ${stderr.trim() || error.message.split('\n')[0]}`);
			done();
		});
	});
}
