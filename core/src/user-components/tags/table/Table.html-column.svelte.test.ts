// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { UnifiedColumnDefinition } from './unified-column-definition.types';

// Query results can contain attacker-controlled HTML.

const fake = vi.hoisted(() => ({ model: undefined as unknown }));

vi.mock('../../model-context.svelte', () => ({
	getModelContext: () => fake.model
}));
vi.mock('../../common/component-wrapper-context', () => ({
	getComponentWrapperContext: () => ({
		getComponentId: () => 'table-test',
		setError: () => undefined,
		hasBlockingErrors: () => false
	})
}));
vi.mock('../../Renderer/renderer-context', () => ({
	getRendererContext: () => ({ context: 'preview' })
}));

const { default: Table } = await import('./Table.svelte');

let mounted: ReturnType<typeof mount> | undefined;
let target: HTMLElement | undefined;

afterEach(() => {
	if (mounted) unmount(mounted);
	target?.remove();
	mounted = undefined;
	target = undefined;
	delete (window as unknown as { __xss?: unknown }).__xss;
});

const htmlColumn: UnifiedColumnDefinition = {
	type: 'dimension',
	sqlWithAlias: 'note AS note',
	alias: 'note',
	columnIdForRendering: 'note',
	html: true
};

function renderHtmlCell(value: string): HTMLTableCellElement {
	fake.model = {
		allUnifiedColumns: [htmlColumn],
		// Cross-filtering off: an inert binding.
		crossFilter: {
			canSelect: false,
			clickColumns: [],
			filtered: false,
			hasPeerSelection: false,
			isSelected: () => false,
			register: () => undefined,
			toggle: () => undefined,
			restore: () => undefined,
			release: () => undefined
		},
		dimensions: ['note'],
		measures: [],
		pivots: [],
		passThroughMeasures: [],
		needsSubtotals: false,
		order: undefined,
		page: 0,
		pageSizeOverride: undefined,
		searchTerm: '',
		serverSidePaginated: false,
		usePivotTableFunction: true,
		projectSettings: {},
		resolvedTitle: undefined,
		resolvedSubtitle: undefined,
		resolvedInfo: undefined,
		resolvedInfo_link: undefined,
		resolvedInfo_link_title: undefined,
		resolvedTotalLabel: undefined,
		query: {
			loading: false,
			error: null,
			count: 1,
			queryCount: 1,
			paginationForced: true,
			columnLimitExceeded: false,
			debugInfo: undefined,
			result: {
				rows: [{ note: value }],
				columns: [{ name: 'note', jsType: 'string', type: 'String' }]
			}
		}
	};
	target = document.createElement('div');
	document.body.appendChild(target);
	mounted = mount(Table, { target, props: {} as never });
	flushSync();
	const cell = [...target.querySelectorAll('td')].find((td) => td.innerHTML.includes('qa-cell'));
	if (!cell) throw new Error(`html cell did not render: ${target.innerHTML.slice(0, 500)}`);
	return cell;
}

describe('Table html column', () => {
	it('keeps legitimate markup (links, bold, italics, spans)', () => {
		const cell = renderHtmlCell(
			'<span class="qa-cell"><b>Bold</b> <i>it</i> <a href="https://evidence.dev" target="_blank">link</a></span>'
		);
		expect(cell.querySelector('b')?.textContent).toBe('Bold');
		expect(cell.querySelector('i')?.textContent).toBe('it');
		expect(cell.querySelector('a')?.getAttribute('href')).toBe('https://evidence.dev');
		expect(cell.querySelector('span.qa-cell')).not.toBeNull();
	});

	it('strips inline event handlers', () => {
		const cell = renderHtmlCell(
			'<span class="qa-cell">x</span><img src="x" onerror="window.__xss = 1">'
		);
		expect(cell.querySelector('img')?.getAttribute('onerror')).toBeNull();
		expect(cell.innerHTML).not.toContain('onerror');
	});

	it.each([
		['script tags', '<span class="qa-cell">x</span><script>window.__xss = 1</script>', 'script'],
		[
			'iframes',
			'<span class="qa-cell">x</span><iframe src="javascript:alert(1)"></iframe>',
			'iframe'
		]
	])('strips %s', (_label, value, tag) => {
		const cell = renderHtmlCell(value);
		expect(cell.querySelector(tag)).toBeNull();
	});

	it('keeps link targets, adds rel=noopener, and still strips handlers', () => {
		const cell = renderHtmlCell(
			'<a class="qa-cell" href="https://evidence.dev" target="_blank" rel="nofollow" onclick="window.__xss = 1">new tab</a><a href="/x" target="_blank">t</a><img src="x" onerror="window.__xss = 1">'
		);
		const [first, second] = cell.querySelectorAll('a');
		expect(first.getAttribute('target')).toBe('_blank');
		expect(first.getAttribute('rel')).toBe('nofollow noopener');
		expect(first.getAttribute('onclick')).toBeNull();
		expect(second.getAttribute('target')).toBe('_blank');
		expect(second.getAttribute('rel')).toBe('noopener');
		expect(cell.innerHTML).not.toMatch(/onerror|onclick/);
	});

	it.each(['_top', '_parent', '_self', 'named-frame', ' _TOP '])(
		'drops target=%s so links cannot navigate an embedding host page',
		(value) => {
			const cell = renderHtmlCell(
				`<a class="qa-cell" href="https://evidence.dev" target="${value}">x</a><form target="${value}"></form>`
			);
			expect(cell.querySelector('a')?.getAttribute('href')).toBe('https://evidence.dev');
			expect(cell.querySelector('[target]')).toBeNull();
		}
	);

	it('normalises _BLANK to _blank with rel=noopener', () => {
		const a = renderHtmlCell('<a class="qa-cell" href="/x" target="_BLANK">x</a>').querySelector(
			'a'
		);
		expect(a?.getAttribute('target')).toBe('_blank');
		expect(a?.getAttribute('rel')).toBe('noopener');
	});

	it('strips javascript: links', () => {
		const cell = renderHtmlCell('<a class="qa-cell" href="javascript:window.__xss=1">click</a>');
		expect(cell.querySelector('a')?.getAttribute('href') ?? '').not.toMatch(/javascript:/i);
	});
});
