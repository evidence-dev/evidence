import { lstat, readdir, readFile } from 'node:fs/promises';
import type { Dirent, Stats } from 'node:fs';
import path from 'node:path';

export type LocalAgentFile = { path: string; content: string };

const EVALS_PREFIX = 'agent/evals/';

/** Suites sit directly in agent/evals/; Studio parses and validates them. */
function isEvalSuitePath(rel: string): boolean {
	if (!rel.startsWith(EVALS_PREFIX)) return false;
	const file = rel.slice(EVALS_PREFIX.length);
	return (
		!file.includes('/') &&
		['.yaml', '.yml'].some((ext) => file.endsWith(ext) && file.length > ext.length)
	);
}

/** The `agent/` subfolders Studio reads; anything else in `agent/` means nothing to a run. */
const AGENT_SUBDIRS = ['context', 'skills', 'evals'];

const isMissing = (err: unknown) => (err as NodeJS.ErrnoException).code === 'ENOENT';

/** Files under `dir`. Symlinked entries are skipped (they are neither files nor folders here). */
async function listFiles(dir: string): Promise<string[]> {
	let entries: Dirent[];
	try {
		entries = await readdir(dir, { withFileTypes: true });
	} catch (err) {
		if (isMissing(err)) return [];
		throw err;
	}
	const nested = await Promise.all(
		entries
			.filter((e) => !e.name.startsWith('.'))
			.map(async (e) => {
				const full = path.join(dir, e.name);
				if (e.isDirectory()) return listFiles(full);
				return e.isFile() ? [full] : [];
			})
	);
	return nested.flat();
}

/** Whether `dir` is a folder. A symlink could point outside the project, so it is refused rather than uploaded. */
async function realFolder(dir: string, label: string): Promise<boolean> {
	let stats: Stats;
	try {
		stats = await lstat(dir);
	} catch (err) {
		if (isMissing(err)) return false;
		throw err;
	}
	if (stats.isSymbolicLink()) {
		throw new Error(`${label} is a symlink. Evals only upload folders inside your project.`);
	}
	return stats.isDirectory();
}

/**
 * The context, skill and eval files of the `agent/` folder in `projectRoot`, with
 * project-relative POSIX paths, or `null` when there's no `agent/` folder.
 */
export async function readLocalAgentFiles(projectRoot: string): Promise<LocalAgentFile[] | null> {
	const agentDir = path.join(projectRoot, 'agent');
	if (!(await realFolder(agentDir, 'agent'))) return null;
	const files: LocalAgentFile[] = [];
	for (const sub of AGENT_SUBDIRS) {
		const dir = path.join(agentDir, sub);
		if (!(await realFolder(dir, `agent/${sub}`))) continue;
		for (const full of await listFiles(dir)) {
			const rel = path.relative(projectRoot, full).split(path.sep).join('/');
			if (sub === 'evals' && !isEvalSuitePath(rel)) continue;
			files.push({ path: rel, content: await readFile(full, 'utf8') });
		}
	}
	return files.sort((a, b) => a.path.localeCompare(b.path));
}
