import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, symlink, lstat, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import yaml from 'js-yaml';
import { migrateConnection } from './connection.ts';
import { migrate } from './migrate.ts';
import type { OutputOptions } from '../output.ts';

let workDir: string;
let projectDir: string;
let outsideDir: string;

const JSON_OUTPUT: OutputOptions = {
	format: 'json',
	columns: null,
	limit: null,
	all: false,
	verbose: false,
	interactive: false,
	color: false
};

beforeEach(async () => {
	workDir = await mkdtemp(path.join(tmpdir(), 'evidence-migrate-test-'));
	projectDir = path.join(workDir, 'project');
	outsideDir = path.join(workDir, 'outside');
	await mkdir(projectDir, { recursive: true });
	await mkdir(outsideDir, { recursive: true });
});

afterEach(async () => {
	await rm(workDir, { recursive: true, force: true });
});

async function seedLegacySource(
	root: string,
	sourceName = 'shop',
	sqlContent = 'select * from orders\n'
): Promise<void> {
	const srcDir = path.join(root, 'sources', sourceName);
	await mkdir(srcDir, { recursive: true });
	await writeFile(
		path.join(srcDir, 'connection.yaml'),
		`name: ${sourceName}\ntype: postgres\noptions:\n  host: localhost\n  port: 5432\n  database: mydb\n`,
		'utf-8'
	);
	await writeFile(
		path.join(srcDir, 'connection.options.yaml'),
		`password: ${Buffer.from('secret-pw').toString('base64')}\n`,
		'utf-8'
	);
	await writeFile(path.join(srcDir, 'orders.sql'), sqlContent, 'utf-8');
}

async function runMigrateInDir(
	dir: string,
	opts: { dryRun: boolean; path?: string }
): Promise<void> {
	const origCwd = process.cwd();
	const origExit = process.exit;
	process.exit = ((code?: number) => {
		throw new Error(`process.exit(${code ?? 0})`);
	}) as never;
	process.chdir(dir);
	try {
		await migrate({
			output: JSON_OUTPUT,
			dryRun: opts.dryRun,
			path: opts.path
		});
	} finally {
		process.chdir(origCwd);
		process.exit = origExit;
	}
}

describe('migrateConnection', () => {
	it('converts a legacy source into connection.yaml, updates .gitignore, and copies .sql files into queries/<source>/', async () => {
		await seedLegacySource(projectDir);
		await writeFile(path.join(projectDir, '.gitignore'), 'node_modules/\n', 'utf-8');

		const res = await migrateConnection(projectDir, false);
		expect(res.written).toBe(true);
		expect(res.sourceRefs.get('shop.orders')).toBe('{{ /queries/shop/orders }}');

		const conn = yaml.load(
			await readFile(path.join(projectDir, 'connection.yaml'), 'utf-8')
		) as Record<string, unknown>;
		expect(conn).toMatchObject({
			type: 'postgres',
			host: 'localhost',
			port: 5432,
			database: 'mydb',
			password: 'secret-pw'
		});

		const gitignore = await readFile(path.join(projectDir, '.gitignore'), 'utf-8');
		expect(gitignore).toContain('connection.yaml');

		const copiedSql = await readFile(
			path.join(projectDir, 'queries', 'shop', 'orders.sql'),
			'utf-8'
		);
		expect(copiedSql).toBe('select * from orders\n');
	});

	it('writes connection.yaml and warns when .gitignore does not exist', async () => {
		await seedLegacySource(projectDir);

		const res = await migrateConnection(projectDir, false);
		expect(res.written).toBe(true);
		expect(existsSync(path.join(projectDir, 'connection.yaml'))).toBe(true);
		expect(res.notes.some((n) => n.message.includes('no .gitignore found'))).toBe(true);
	});

	it('respects dryRun without writing connection.yaml, .gitignore, or queries/', async () => {
		await seedLegacySource(projectDir);
		await writeFile(path.join(projectDir, '.gitignore'), 'node_modules/\n', 'utf-8');

		const res = await migrateConnection(projectDir, true);
		expect(res.written).toBe(true);
		expect(res.sourceRefs.get('shop.orders')).toBe('{{ /queries/shop/orders }}');
		expect(res.notes.some((n) => n.message.includes('would copy 1 source SQL file(s)'))).toBe(true);
		expect(res.notes.some((n) => n.message.includes('left'))).toBe(false);
		expect(existsSync(path.join(projectDir, 'connection.yaml'))).toBe(false);
		expect(await readFile(path.join(projectDir, '.gitignore'), 'utf-8')).toBe('node_modules/\n');
		expect(existsSync(path.join(projectDir, 'queries'))).toBe(false);
	});

	it('keeps an existing valid Core connection.yaml untouched while still copying queries', async () => {
		await seedLegacySource(projectDir);
		const existingYaml =
			'type: snowflake\naccount: acct\nusername: u\npassword: p\ndatabase: d\nwarehouse: w\n';
		await writeFile(path.join(projectDir, 'connection.yaml'), existingYaml, 'utf-8');

		const res = await migrateConnection(projectDir, false);
		expect(res.written).toBe(true);
		expect(await readFile(path.join(projectDir, 'connection.yaml'), 'utf-8')).toBe(existingYaml);
		expect(await readFile(path.join(projectDir, 'queries', 'shop', 'orders.sql'), 'utf-8')).toBe(
			'select * from orders\n'
		);
	});

	describe('symlink and path containment', () => {
		it('refuses to read or overwrite connection.yaml when it is a symlink pointing outside projectRoot', async () => {
			await seedLegacySource(projectDir);
			const outsideTarget = path.join(outsideDir, 'victim.yaml');
			await writeFile(outsideTarget, 'original: content\n', 'utf-8');
			await symlink(outsideTarget, path.join(projectDir, 'connection.yaml'));

			await migrateConnection(projectDir, false);

			expect(await readFile(outsideTarget, 'utf-8')).toBe('original: content\n');
			expect((await lstat(path.join(projectDir, 'connection.yaml'))).isSymbolicLink()).toBe(true);
		});

		it('refuses to create a file outside projectRoot when connection.yaml is a dangling symlink', async () => {
			await seedLegacySource(projectDir);
			const outsideDangling = path.join(outsideDir, 'dangling-conn.yaml');
			await symlink(outsideDangling, path.join(projectDir, 'connection.yaml'));

			await migrateConnection(projectDir, false);

			expect(existsSync(outsideDangling)).toBe(false);
		});

		it('refuses to read or append to .gitignore when it is a symlink pointing outside projectRoot', async () => {
			await seedLegacySource(projectDir);
			const outsideGitignore = path.join(outsideDir, 'victim-gitignore');
			await writeFile(outsideGitignore, 'secret-ignore\n', 'utf-8');
			await symlink(outsideGitignore, path.join(projectDir, '.gitignore'));

			await migrateConnection(projectDir, false);

			expect(await readFile(outsideGitignore, 'utf-8')).toBe('secret-ignore\n');
		});

		it('refuses to create a file outside projectRoot when .gitignore is a dangling symlink', async () => {
			await seedLegacySource(projectDir);
			const outsideGitignore = path.join(outsideDir, 'dangling-gitignore');
			await symlink(outsideGitignore, path.join(projectDir, '.gitignore'));

			await migrateConnection(projectDir, false);

			expect(existsSync(outsideGitignore)).toBe(false);
		});

		it('refuses to write SQL files when queries/ is a symlink pointing outside projectRoot', async () => {
			await seedLegacySource(projectDir);
			const outsideQueries = path.join(outsideDir, 'ext-queries');
			await mkdir(outsideQueries, { recursive: true });
			await symlink(outsideQueries, path.join(projectDir, 'queries'));

			await migrateConnection(projectDir, false);

			expect(existsSync(path.join(outsideQueries, 'shop'))).toBe(false);
			expect(existsSync(path.join(outsideQueries, 'shop', 'orders.sql'))).toBe(false);
		});

		it('refuses to write SQL files when queries/<source> is a symlink pointing outside projectRoot', async () => {
			await seedLegacySource(projectDir);
			const outsideSourceQueries = path.join(outsideDir, 'ext-shop-queries');
			await mkdir(outsideSourceQueries, { recursive: true });
			await mkdir(path.join(projectDir, 'queries'), { recursive: true });
			await symlink(outsideSourceQueries, path.join(projectDir, 'queries', 'shop'));

			await migrateConnection(projectDir, false);

			expect(existsSync(path.join(outsideSourceQueries, 'orders.sql'))).toBe(false);
		});

		it('refuses to write SQL files when queries/<source>/<file>.sql is a symlink or dangling symlink pointing outside projectRoot', async () => {
			await seedLegacySource(projectDir);
			const outsideSql = path.join(outsideDir, 'dangling.sql');
			await mkdir(path.join(projectDir, 'queries', 'shop'), { recursive: true });
			await symlink(outsideSql, path.join(projectDir, 'queries', 'shop', 'orders.sql'));

			await migrateConnection(projectDir, false);

			expect(existsSync(outsideSql)).toBe(false);
		});

		it('refuses to read sources when sources/ or sources/<name> is a symlink pointing outside projectRoot', async () => {
			await seedLegacySource(outsideDir, 'ext');
			await symlink(path.join(outsideDir, 'sources'), path.join(projectDir, 'sources'));

			const res = await migrateConnection(projectDir, false);
			expect(res.written).toBe(false);
			expect(existsSync(path.join(projectDir, 'connection.yaml'))).toBe(false);

			await rm(path.join(projectDir, 'sources'));
			await mkdir(path.join(projectDir, 'sources'), { recursive: true });
			await symlink(
				path.join(outsideDir, 'sources', 'ext'),
				path.join(projectDir, 'sources', 'ext')
			);

			const resSub = await migrateConnection(projectDir, false);
			expect(resSub.written).toBe(false);
			expect(existsSync(path.join(projectDir, 'connection.yaml'))).toBe(false);
		});
	});
});

describe('migrate containment and end-to-end', () => {
	it('migrates a normal legacy project (dry-run and non-dry-run)', async () => {
		await seedLegacySource(projectDir);
		await writeFile(path.join(projectDir, 'evidence.config.yaml'), 'plugins: {}\n', 'utf-8');
		await writeFile(path.join(projectDir, '.gitignore'), 'node_modules/\n', 'utf-8');
		await mkdir(path.join(projectDir, 'pages'), { recursive: true });
		await writeFile(
			path.join(projectDir, 'pages', 'index.md'),
			'<LineChart data={q} x=a y=b />\n\n```sql q\nselect * from shop.orders\n```\n',
			'utf-8'
		);

		await runMigrateInDir(projectDir, { dryRun: true });
		expect(await readFile(path.join(projectDir, 'evidence.config.yaml'), 'utf-8')).toBe(
			'plugins: {}\n'
		);
		expect(existsSync(path.join(projectDir, 'connection.yaml'))).toBe(false);

		await runMigrateInDir(projectDir, { dryRun: false });
		expect(await readFile(path.join(projectDir, 'evidence.config.yaml'), 'utf-8')).toContain(
			'project:'
		);
		expect(existsSync(path.join(projectDir, 'connection.yaml'))).toBe(true);
		const page = await readFile(path.join(projectDir, 'pages', 'index.md'), 'utf-8');
		expect(page).toContain('{% line_chart');
		expect(page).toContain('{{ /queries/shop/orders }}');
	});

	it('refuses to overwrite outside files when evidence.config.yaml is a symlink', async () => {
		const outsideConfig = path.join(outsideDir, 'outside-config.yaml');
		await writeFile(outsideConfig, 'plugins: {}\n', 'utf-8');
		await symlink(outsideConfig, path.join(projectDir, 'evidence.config.yaml'));
		await mkdir(path.join(projectDir, 'pages'), { recursive: true });
		await writeFile(
			path.join(projectDir, 'pages', 'index.md'),
			'<LineChart data={q} x=a y=b />\n',
			'utf-8'
		);

		await expect(runMigrateInDir(projectDir, { dryRun: false })).rejects.toThrow(/process\.exit/);
		expect(await readFile(outsideConfig, 'utf-8')).toBe('plugins: {}\n');
	});

	it('refuses to migrate pages outside projectRoot when evidence.config.yaml sets pages: ../outside', async () => {
		const outsidePage = path.join(outsideDir, 'secret.md');
		const originalMd = '<LineChart data={q} x=a y=b />\n';
		await writeFile(outsidePage, originalMd, 'utf-8');
		await writeFile(
			path.join(projectDir, 'evidence.config.yaml'),
			`project:\n  name: test\n  evidence: "0.9.0"\npages: ../outside\n`,
			'utf-8'
		);

		await expect(runMigrateInDir(projectDir, { dryRun: false })).rejects.toThrow(/process\.exit/);
		expect(await readFile(outsidePage, 'utf-8')).toBe(originalMd);
	});

	it('refuses to follow a symlinked page or subdirectory inside pages/', async () => {
		const outsidePage = path.join(outsideDir, 'outside-page.md');
		const originalMd = '<LineChart data={q} x=a y=b />\n';
		await writeFile(outsidePage, originalMd, 'utf-8');
		await mkdir(path.join(projectDir, 'pages'), { recursive: true });
		await symlink(outsidePage, path.join(projectDir, 'pages', 'linked.md'));
		await symlink(outsideDir, path.join(projectDir, 'pages', 'linked-dir'));

		await runMigrateInDir(projectDir, { dryRun: false });
		expect(await readFile(outsidePage, 'utf-8')).toBe(originalMd);

		await expect(runMigrateInDir(projectDir, { dryRun: false, path: 'linked.md' })).rejects.toThrow(
			/process\.exit/
		);
		expect(await readFile(outsidePage, 'utf-8')).toBe(originalMd);
	});

	it('allows a valid pages directory name starting with two dots inside projectRoot (e.g. ./..pages)', async () => {
		const dotPages = path.join(projectDir, '..pages');
		await mkdir(dotPages, { recursive: true });
		await writeFile(path.join(dotPages, 'index.md'), '<LineChart data={q} x=a y=b />\n', 'utf-8');
		await writeFile(
			path.join(projectDir, 'evidence.config.yaml'),
			`project:\n  name: test\n  evidence: "0.9.0"\npages: ./..pages\n`,
			'utf-8'
		);

		await runMigrateInDir(projectDir, { dryRun: false });
		expect(await readFile(path.join(dotPages, 'index.md'), 'utf-8')).toContain('{% line_chart');
	});
});
