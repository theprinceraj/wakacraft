import { readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

const read = (path) => {
	try {
		return readFileSync(path, 'utf8');
	} catch {
		return null;
	}
};
const isDirectory = (path) => {
	try {
		return statSync(path).isDirectory();
	} catch {
		return false;
	}
};

function branchOf(gitDir) {
	const head = read(join(gitDir, 'HEAD'))?.trim();
	return head?.startsWith('ref: refs/heads/') ? head.slice('ref: refs/heads/'.length) : undefined;
}

/**
 * The project and branch of a folder, named as wakatime-cli names them so that agent time and coding time line up: a
 * `.wakatime-project` file, else the git repository's folder (the main one, for a worktree), else the folder itself.
 */
export function detectProject(cwd) {
	if (!cwd) return {};
	let named;
	for (let dir = resolve(cwd); ; dir = dirname(dir)) {
		if (named === undefined) {
			const [project, branch] = read(join(dir, '.wakatime-project'))?.split(/\r?\n/) ?? [];
			if (project !== undefined) {
				named = { project: project.trim() || basename(dir), branch: branch?.trim() || undefined };
			}
		}

		const git = join(dir, '.git');
		let found;
		if (isDirectory(git)) found = { project: basename(dir), branch: branchOf(git) };
		else {
			const link = /^gitdir:\s*(.+)$/m.exec(read(git) ?? '')?.[1].trim();
			if (link) {
				const gitDir = resolve(dir, link);
				const worktree = /^(.*)[\\/]\.git[\\/]worktrees[\\/][^\\/]+[\\/]?$/.exec(gitDir);
				found = { project: basename(worktree ? worktree[1] : dir), branch: branchOf(gitDir) };
			}
		}
		if (found) return { project: named?.project ?? found.project, branch: named?.branch ?? found.branch };
		if (dirname(dir) === dir) return named ?? { project: basename(resolve(cwd)) || undefined };
	}
}
