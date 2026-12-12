// @vitest-environment jsdom
/**
 * The documentation's sandbox examples, run against the real SDK.
 *
 * Two tiers. Every JavaScript snippet in the docs that touches `evidence.` is parsed and each
 * `evidence.<member>` chain, and each call's arity, is checked against the object the runtime
 * really builds; a rename in the SDK fails here before a customer copies a stale example. The
 * cross-filtering page's `{% html %}` examples also run end to end: real SDK, real protocol
 * validation, real host, real `CrossFilter`; a click on the first mark they render must land
 * as a selection on the block's columns, and the re-render must highlight it.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as acorn from 'acorn';
import { describe, expect, it } from 'vitest';
import type { Connection } from '../../connection';
import type { Filters } from '../../Filters.svelte';
import { ClickHouseDialect } from '../../sql-dialect';
import { CrossFilter } from '../../cross-filter/CrossFilter.svelte';
import { CrossFilterBinding } from '../../cross-filter/cross-filter-binding.svelte';
import { createEvidenceSdk, type EvidenceApi } from '../tags/html/sandbox/evidence-sdk';
import {
	createMapEvidenceSdk,
	type EvidenceMapApi
} from '../tags/custom_map/sandbox/map-evidence-sdk';
import type { SandboxHost } from './runtime-bootstrap';
import { INACTIVE_CROSS_FILTER_STATE } from './cross-filter-protocol';
import { SandboxCrossFilterHost, type SandboxResultColumn } from './cross-filter-host.svelte';

const REPO = join(__dirname, '..', '..', '..', '..');
const DOCS = join(REPO, 'docs');

type Snippet = { file: string; line: number; sdk: 'html' | 'custom_map'; code: string };
type Fence = { lang: string; body: string; line: number };

function mdxFiles(dir: string, out: string[] = []): string[] {
	for (const name of readdirSync(dir)) {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) mdxFiles(path, out);
		else if (path.endsWith('.mdx') || path.endsWith('.md')) out.push(path);
	}
	return out;
}

function fenceMarker(line: string): string {
	let n = 0;
	while (line[n] === '`') n++;
	return line.slice(0, n);
}

function fences(text: string): Fence[] {
	const out: Fence[] = [];
	const lines = text.split('\n');
	let i = 0;
	while (i < lines.length) {
		const trimmed = lines[i].trimStart();
		const marker = fenceMarker(trimmed);
		if (marker.length < 3) {
			i++;
			continue;
		}
		const lang = trimmed.slice(marker.length).trim().split(' ')[0];
		const body: string[] = [];
		let j = i + 1;
		while (j < lines.length && !lines[j].trimStart().startsWith(marker)) body.push(lines[j++]);
		out.push({ lang, body: body.join('\n'), line: i + 1 });
		i = j + 1;
	}
	return out;
}

/** Text between `open…>` and `close`, for every occurrence. */
function enclosed(body: string, open: string, close: string): string[] {
	const out: string[] = [];
	let from = 0;
	for (;;) {
		const start = body.indexOf(open, from);
		if (start < 0) return out;
		const tagEnd = body.indexOf(open.startsWith('{%') ? '%}' : '>', start);
		const end = body.indexOf(close, tagEnd);
		if (tagEnd < 0 || end < 0) return out;
		out.push(body.slice(tagEnd + (open.startsWith('{%') ? 2 : 1), end));
		from = end + close.length;
	}
}

function collectSnippets(): Snippet[] {
	const snippets: Snippet[] = [];
	for (const path of mdxFiles(DOCS)) {
		const file = relative(REPO, path);
		const text = readFileSync(path, 'utf8');
		for (const fence of fences(text)) {
			const parts: { sdk: Snippet['sdk']; code: string }[] = [];
			if (fence.lang === 'js' || fence.lang === 'javascript') {
				parts.push({ sdk: file.includes('custom_map') ? 'custom_map' : 'html', code: fence.body });
			}
			for (const block of enclosed(fence.body, '{% html', '{% /html %}')) {
				for (const code of enclosed(block, '<script', '</script>'))
					parts.push({ sdk: 'html', code });
			}
			for (const code of enclosed(fence.body, '{% custom_map', '{% /custom_map %}')) {
				parts.push({ sdk: 'custom_map', code });
			}
			for (const part of parts) {
				if (part.code.includes('evidence.')) snippets.push({ file, line: fence.line, ...part });
			}
		}
	}
	return snippets;
}

const theme = {
	mode: 'light' as const,
	palette: ['#111', '#222', '#333'],
	background: '#fff',
	foreground: '#111',
	mutedForeground: '#666',
	border: '#ddd'
};

const silentHost = {
	post: () => {},
	postLog: () => {},
	request: async () => ({ rows: [] })
} as unknown as SandboxHost;

const htmlEvidence: EvidenceApi = createEvidenceSdk(silentHost, {
	type: 'init',
	html: '',
	variables: {},
	theme,
	filters: {},
	printing: false,
	mode: 'autosize',
	crossFilter: INACTIVE_CROSS_FILTER_STATE
}).evidence;

const mapEvidence: EvidenceMapApi = createMapEvidenceSdk(silentHost, {
	type: 'init',
	userCode: '',
	provider: 'maplibre',
	variables: {},
	theme,
	filters: {},
	printing: false,
	crossFilter: INACTIVE_CROSS_FILTER_STATE
}).evidence;

type AstNode = acorn.Node & Record<string, unknown>;

/** Every `evidence.a.b…` chain in `code`, with whether it is called and with how many arguments. */
function evidenceChains(code: string): { chain: string[]; call?: number }[] {
	const ast = acorn.parse(code, {
		ecmaVersion: 'latest',
		sourceType: 'module',
		allowAwaitOutsideFunction: true,
		allowReturnOutsideFunction: true
	}) as unknown as AstNode;
	const found: { chain: string[]; call?: number }[] = [];
	// `const cf = evidence.crossFilter` is the idiom in the examples; follow such aliases.
	const aliases = new Map<string, string[]>();
	const chainOf = (node: AstNode): string[] | undefined => {
		if (node.type === 'Identifier') {
			return node.name === 'evidence' ? ['evidence'] : aliases.get(node.name as string);
		}
		if (node.type !== 'MemberExpression' || node.computed) return undefined;
		const base = chainOf(node.object as AstNode);
		return base ? [...base, (node.property as AstNode).name as string] : undefined;
	};
	const visit = (node: AstNode, parent: AstNode | undefined) => {
		if (node.type === 'VariableDeclarator' && (node.id as AstNode).type === 'Identifier') {
			const chain = node.init ? chainOf(node.init as AstNode) : undefined;
			if (chain) aliases.set((node.id as AstNode).name as string, chain);
		}
		if (node.type === 'MemberExpression') {
			const chain = chainOf(node);
			const extendsChain = parent?.type === 'MemberExpression' && parent.object === node;
			if (chain && !extendsChain) {
				const call =
					parent?.type === 'CallExpression' && parent.callee === node
						? (parent.arguments as AstNode[]).length
						: undefined;
				found.push({ chain, call });
			}
		}
		for (const value of Object.values(node)) {
			if (Array.isArray(value)) {
				for (const child of value) if (child && typeof child.type === 'string') visit(child, node);
			} else if (
				value &&
				typeof value === 'object' &&
				typeof (value as AstNode).type === 'string'
			) {
				visit(value as AstNode, node);
			}
		}
	};
	visit(ast, undefined);
	return found;
}

/** Follow `chain` through the real object; data objects (`theme`, `variables`) end the walk. */
function resolve(root: object, chain: string[]): { value: unknown; path: string } | string {
	let value: unknown = root;
	let path = chain[0];
	for (const name of chain.slice(1)) {
		if (path === 'evidence.variables' || path === 'evidence.theme') return { value, path };
		if (value === null || typeof value !== 'object' || !Object.hasOwn(value, name)) {
			return `${path}.${name} does not exist on the sandbox SDK`;
		}
		value = (value as Record<string, unknown>)[name];
		path = `${path}.${name}`;
	}
	return { value, path };
}

describe('every sandbox example in the docs uses the real evidence API', () => {
	const snippets = collectSnippets();

	it('finds the examples', () => {
		expect(snippets.length).toBeGreaterThan(15);
		expect(snippets.some((s) => s.file === 'docs/features/cross-filtering.mdx')).toBe(true);
	});

	for (const snippet of snippets) {
		it(`${snippet.file}:${snippet.line} (${snippet.sdk})`, () => {
			const root = snippet.sdk === 'html' ? htmlEvidence : mapEvidence;
			const problems: string[] = [];
			for (const { chain, call } of evidenceChains(snippet.code)) {
				const resolved = resolve(root, chain);
				if (typeof resolved === 'string') {
					problems.push(resolved);
					continue;
				}
				if (call === undefined) continue;
				if (typeof resolved.value !== 'function') {
					problems.push(`${resolved.path} is not a function`);
				} else if (call > resolved.value.length) {
					problems.push(
						`${resolved.path} takes ${resolved.value.length} argument(s), the example passes ${call}`
					);
				}
			}
			expect(problems).toEqual([]);
		});
	}
});

/** The parent side a block talks to: real host, real binding, real page cross-filter. */
function makeParent(columns: string[]) {
	const dialect = new ClickHouseDialect();
	const filter = new CrossFilter(
		{ id: 'cross_filter', userComponentName: 'cross_filter', attributes: {} },
		{
			url: undefined,
			updateUrl: () => {},
			projectSettings: undefined,
			language: undefined,
			dialect: () => dialect
		}
	);
	const filters = { get: (id: string) => (id === 'cross_filter' ? filter : undefined) };
	const binding = new CrossFilterBinding({
		env: {
			filterContexts: [filters as unknown as Filters],
			tableColumns: () => ['order_id', 'state_code', 'channel', 'revenue']
		},
		enabled: () => true,
		source: () => 'block',
		data: () => undefined,
		connection: () => ({ dialect }) as unknown as Connection,
		columns: () => columns.map((name) => ({ alias: name, sql: name })),
		selectColumns: () => columns,
		peerRule: () => 'subset',
		resultColumns: (): readonly SandboxResultColumn[] => host.resultColumns
	});
	const reports: string[] = [];
	const host = new SandboxCrossFilterHost(binding, { report: (m) => reports.push(m) });
	return { filter, host, reports };
}

const ORDERS = [
	{ order_id: 1, state_code: 'NY', channel: 'web', revenue: 1200 },
	{ order_id: 2, state_code: 'NY', channel: 'store', revenue: 800 },
	{ order_id: 3, state_code: 'TX', channel: 'web', revenue: 2500 },
	{ order_id: 4, state_code: 'CA', channel: 'web', revenue: 900 },
	{ order_id: 5, state_code: 'CA', channel: 'store', revenue: 1100 }
];

function attributeList(tag: string, name: string): string[] | undefined {
	const at = tag.indexOf(`${name}=`);
	if (at < 0) return undefined;
	const open = tag.indexOf('[', at);
	const close = tag.indexOf(']', open);
	if (open < 0 || close < 0) return undefined;
	return tag
		.slice(open + 1, close)
		.split(',')
		.map((s) => s.trim().replaceAll('"', '').replaceAll("'", ''))
		.filter(Boolean);
}

/** The `{% html %}` blocks of the cross-filtering page: opening tag, markup and script. */
function crossFilteringHtmlBlocks() {
	const text = readFileSync(join(DOCS, 'features', 'cross-filtering.mdx'), 'utf8');
	const blocks: { line: number; columns: string[]; markup: string; script: string }[] = [];
	for (const fence of fences(text)) {
		let from = 0;
		for (;;) {
			const start = fence.body.indexOf('{% html', from);
			if (start < 0) break;
			const tagEnd = fence.body.indexOf('%}', start);
			const end = fence.body.indexOf('{% /html %}', tagEnd);
			if (tagEnd < 0 || end < 0) break;
			const inner = fence.body.slice(tagEnd + 2, end);
			const [script] = enclosed(inner, '<script', '</script>');
			if (script) {
				blocks.push({
					line: fence.line,
					columns: attributeList(fence.body.slice(start, tagEnd), 'cross_filter_columns') ?? [],
					markup: inner.slice(0, inner.indexOf('<script')),
					script
				});
			}
			from = end + 1;
		}
	}
	return blocks;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('the cross-filtering page examples run against the real SDK and host', () => {
	for (const block of crossFilteringHtmlBlocks()) {
		it(`docs/features/cross-filtering.mdx:${block.line} selects on click and highlights`, async () => {
			const parent = makeParent(block.columns);
			document.body.innerHTML = block.markup;
			let sdk: ReturnType<typeof createEvidenceSdk> | undefined;
			const push = () =>
				sdk?.applyState({ variables: {}, theme, filters: {}, crossFilter: parent.host.state });
			const host = {
				post: (message: Record<string, unknown>) => {
					if (parent.host.handleMessage(message as { type: string })) push();
				},
				postLog: () => {},
				request: async (type: string, payload: { name?: string }) => {
					if (type !== 'query') throw new Error(`unexpected request ${type}`);
					expect(payload.name).toBe('orders');
					parent.host.noteResultColumns('orders', [
						{ name: 'order_id', jsType: 'number' },
						{ name: 'state_code', jsType: 'string' },
						{ name: 'channel', jsType: 'string' },
						{ name: 'revenue', jsType: 'number' }
					] as SandboxResultColumn[]);
					return { rows: ORDERS.map((row) => ({ ...row })) };
				}
			} as unknown as SandboxHost;
			sdk = createEvidenceSdk(host, {
				type: 'init',
				html: block.markup,
				variables: {},
				theme,
				filters: {},
				printing: false,
				mode: 'autosize',
				crossFilter: parent.host.state
			});

			// Elements with an id are globals in a browser; the example leans on that.
			const ids = [...document.querySelectorAll('[id]')].map((el) => el.id);
			const run = new Function(
				'evidence',
				...ids,
				`return (async () => {\n${block.script}\n})();`
			) as (...args: unknown[]) => Promise<void>;
			await run(sdk.evidence, ...ids.map((id) => document.getElementById(id)));

			const marks = [...document.body.querySelectorAll('*')].filter(
				(el) => (el as HTMLElement).onclick
			) as HTMLElement[];
			expect(marks.length).toBeGreaterThan(1);
			const before = document.body.innerHTML;

			marks[0].click();
			expect(parent.reports).toEqual([]);
			expect(parent.filter.selections).toHaveLength(1);
			expect(parent.filter.selections[0].columns.map((c) => c.name)).toEqual(block.columns);
			await tick();
			await tick();

			expect(document.body.innerHTML).not.toBe(before);
			const first = marks[0].textContent ?? '';
			const rendered = [...document.body.querySelectorAll('*')].filter(
				(el) => (el as HTMLElement).onclick
			) as HTMLElement[];
			const selected = rendered.find((el) => el.textContent === first);
			const other = rendered.find((el) => el.textContent !== first);
			// A highlighted mark must look different from a faded one, however the example styles them.
			const look = (el: HTMLElement | undefined) => `${el?.className}|${el?.style.cssText}`;
			expect(look(selected)).not.toBe(look(other));
			expect(sdk.evidence.crossFilter.anySelection).toBe(true);
			expect(sdk.evidence.crossFilter.selections).toHaveLength(1);
		});
	}
});
