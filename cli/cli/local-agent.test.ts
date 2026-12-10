import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readLocalAgentFiles } from './local-agent.ts';

let root: string | null = null;

async function project(files: Record<string, string>): Promise<string> {
	root = await mkdtemp(path.join(os.tmpdir(), 'evals-local-'));
	for (const [rel, content] of Object.entries(files)) {
		await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
		await writeFile(path.join(root, rel), content);
	}
	return root;
}

afterEach(async () => {
	if (root) await rm(root, { recursive: true, force: true });
	root = null;
});

describe('readLocalAgentFiles', () => {
	it('reads context, skills and suites, skipping what Studio ignores', async () => {
		const dir = await project({
			'agent/context/instructions.md': 'Be brief.',
			'agent/skills/cohorts/SKILL.md': 'skill',
			'agent/skills/cohorts/.DS_Store': 'junk',
			'agent/evals/revenue.yaml': 'cases: []',
			'agent/evals/notes.md': 'not a suite',
			'agent/evals/nested/deep.yaml': 'not a suite either',
			'agent/README.md': 'root files mean nothing',
			'pages/index.md': '# Home'
		});
		expect(await readLocalAgentFiles(dir)).toEqual([
			{ path: 'agent/context/instructions.md', content: 'Be brief.' },
			{ path: 'agent/evals/revenue.yaml', content: 'cases: []' },
			{ path: 'agent/skills/cohorts/SKILL.md', content: 'skill' }
		]);
	});

	it('refuses a symlinked agent/ subfolder and skips symlinks inside one', async () => {
		const outside = await mkdtemp(path.join(os.tmpdir(), 'evals-outside-'));
		try {
			await writeFile(path.join(outside, 'secret.txt'), 'secret');
			const dir = await project({ 'agent/evals/revenue.yaml': 'cases: []' });
			await mkdir(path.join(dir, 'agent/skills'));
			await symlink(path.join(outside, 'secret.txt'), path.join(dir, 'agent/skills/secret.md'));
			expect(await readLocalAgentFiles(dir)).toEqual([
				{ path: 'agent/evals/revenue.yaml', content: 'cases: []' }
			]);
			await symlink(outside, path.join(dir, 'agent/context'));
			await expect(readLocalAgentFiles(dir)).rejects.toThrow('agent/context is a symlink');
		} finally {
			await rm(outside, { recursive: true, force: true });
		}
	});

	it('returns null without an agent/ folder', async () => {
		expect(await readLocalAgentFiles(await project({ 'pages/index.md': '# Home' }))).toBeNull();
	});
});
