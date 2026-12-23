import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';

// Never read ~/.evd: keeps validation in syntax-only mode, with no warehouse.
vi.mock('$lib/auth/credentials.server', () => ({ loadCredentials: async () => null }));

import { GET } from './+server';

const CONFIG = `project:
  name: Validate Test
  evidence: '0.4.6'
pages: ./pages
`;

type ValidateResponse = {
	valid: boolean;
	fileCount: number;
	errorCount: number;
	warningCount: number;
	files: {
		path: string;
		errors: { severity: string; line: number; message: string; id?: string }[];
	}[];
};

async function validate(query = ''): Promise<ValidateResponse> {
	const response = await GET({ url: new URL(`http://localhost/api/validate${query}`) } as never);
	return response.json();
}

let projectDir: string;
let previousCwd: string | undefined;

async function writePage(content: string) {
	await writeFile(path.join(projectDir, 'pages', 'home.md'), content);
}

beforeEach(async () => {
	projectDir = await mkdtemp(path.join(tmpdir(), 'evd-validate-route-'));
	await mkdir(path.join(projectDir, 'pages'));
	await writeFile(path.join(projectDir, 'evidence.config.yaml'), CONFIG);
	previousCwd = process.env.EVIDENCE_PROJECT_CWD;
	process.env.EVIDENCE_PROJECT_CWD = projectDir;
});

afterEach(async () => {
	if (previousCwd === undefined) delete process.env.EVIDENCE_PROJECT_CWD;
	else process.env.EVIDENCE_PROJECT_CWD = previousCwd;
	await rm(projectDir, { recursive: true, force: true });
});

describe('validate route — error counting', () => {
	it('reports a clean page as valid', async () => {
		await writePage('# Hello\n');

		const result = await validate();

		expect(result.valid).toBe(true);
		expect(result.errorCount).toBe(0);
	});

	it.each([
		['an undefined tag', '{% unknown_tag /%}\n', 'tag-undefined'],
		['an unclosed block', '{% details title="x" %}\nhi\n', 'missing-closing']
	])('counts %s (a critical Markdoc error) as an error', async (_, content, id) => {
		await writePage(content);

		const result = await validate();

		const errors = result.files.flatMap((f) => f.errors);
		expect(errors).toContainEqual(expect.objectContaining({ severity: 'critical', id }));
		expect(result.errorCount).toBe(1);
		expect(result.valid).toBe(false);
	});

	it('counts critical and regular errors together', async () => {
		await writePage('{% /details %}\n');

		const result = await validate();

		const severities = result.files.flatMap((f) => f.errors.map((e) => e.severity));
		expect(severities.sort()).toEqual(['critical', 'error']);
		expect(result.errorCount).toBe(2);
	});
});

describe('validate route — metrics', () => {
	const PAGE_QUERY = '```sql recent_orders\nselect * from orders where year = 2026\n```\n\n';
	const table = (attributes: string, metric = 'revenue') =>
		`{% table ${attributes} %}\n{% dimension value="region" /%}\n{% measure metric="${metric}" /%}\n{% /table %}\n`;

	async function writeMetrics(source: string) {
		await mkdir(path.join(projectDir, 'metrics', 'sales'), { recursive: true });
		await writeFile(
			path.join(projectDir, 'metrics', 'sales', 'orders.yaml'),
			`name: orders\n${source}\nmetrics:\n  revenue:\n    sql: sum(amount)\n`
		);
	}

	async function errorIds() {
		const result = await validate();
		return result.files.flatMap((f) => f.errors.map((e) => e.id));
	}

	it('reports a table whose data= differs from its metric base', async () => {
		await writeMetrics('base: orders');
		await writePage(PAGE_QUERY + table('data="recent_orders"'));

		expect(await errorIds()).toEqual(['table-measure-data-mismatch']);
	});

	it('reports a metric that is not defined', async () => {
		await writeMetrics('base: orders');
		await writePage(table('data="orders"', 'revenu'));

		expect(await errorIds()).toEqual(['invalid-metric']);
	});

	it.each([
		['data= matches the metric base', 'base: orders', table('data="orders"')],
		['the table only uses metrics', 'base: orders', table('')],
		[
			'the metric uses base_sql',
			'base_sql: select * from orders',
			PAGE_QUERY + table('data="recent_orders"')
		]
	])('passes when %s', async (_, source, page) => {
		await writeMetrics(source);
		await writePage(page);

		expect(await errorIds()).toEqual([]);
	});
});

describe('validate route — theme.yaml', () => {
	async function validateTheme(theme: string, query?: string) {
		await writePage('# Hello\n');
		await writeFile(path.join(projectDir, 'theme.yaml'), theme);
		const result = await validate(query);
		const errors = result.files.find((f) => f.path === 'theme.yaml')?.errors;
		return { ...result, theme: errors?.map((e) => [e.severity, e.line]) };
	}

	it('warns about unknown keys and ignored values, and still passes', async () => {
		const result = await validateTheme('shadow: 1\ndepth: flatt\n');

		expect(result).toMatchObject({ valid: true, fileCount: 2, errorCount: 0, warningCount: 2 });
		expect(result.theme).toEqual([
			['warning', 1],
			['warning', 2]
		]);
	});

	it.each([
		['a color that blocks publishing', 'colors:\n  base:\n    light: #ffffff\n', 3],
		['broken YAML', 'colors:\n  base: "x": y\n', 2]
	])('fails on %s', async (_, theme, line) => {
		const result = await validateTheme(theme);

		expect(result.valid).toBe(false);
		expect(result.theme).toEqual([['error', line]]);
	});

	it('is left out when validating a single page', async () => {
		const result = await validateTheme('depth: flatt\n', '?path=home.md');

		expect(result).toMatchObject({ valid: true, fileCount: 1, warningCount: 0 });
		expect(result.theme).toBeUndefined();
	});
});
