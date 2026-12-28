// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { UnifiedColumnDefinition } from './unified-column-definition.types';

const fake = vi.hoisted(() => ({ model: undefined as unknown }));

vi.mock('../../model-context.svelte', () => ({ getModelContext: () => fake.model }));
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
vi.mock('../../../shims/logo-url', () => ({
	getLogoUrl: (domain: string) => `https://logos.test/${domain}`
}));

const { default: Table } = await import('./Table.svelte');

beforeAll(() => {
	vi.stubGlobal(
		'ResizeObserver',
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		}
	);
});

let mounted: ReturnType<typeof mount> | undefined;
afterEach(() => {
	if (mounted) unmount(mounted);
	mounted = undefined;
	document.body.innerHTML = '';
});

type Options = {
	count: number;
	infiniteScroll?: boolean;
	props?: Record<string, unknown>;
	column?: Partial<UnifiedColumnDefinition>;
};

function render({ count, infiniteScroll = true, props = {}, column = {} }: Options) {
	const columns = [
		{ type: 'dimension', sqlWithAlias: 'name', alias: 'name', columnIdForRendering: 'name' },
		{ type: 'dimension', sqlWithAlias: 'day', alias: 'day', columnIdForRendering: 'day' }
	];
	fake.model = {
		allUnifiedColumns: [{ ...columns[0], ...column }, columns[1]],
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
		dimensions: ['name', 'day'],
		measures: [],
		pivots: [],
		passThroughMeasures: [],
		needsSubtotals: false,
		page: 0,
		searchTerm: '',
		serverSidePaginated: false,
		infiniteScroll,
		usePivotTableFunction: true,
		projectSettings: {},
		resolvedTitle: 'Orders',
		query: {
			loading: false,
			error: null,
			count,
			queryCount: 1,
			paginationForced: false,
			columnLimitExceeded: false,
			result: {
				rows: Array.from({ length: count }, (_, i) => ({ name: `Row ${i}`, day: `Day ${i}` })),
				columns: ['name', 'day'].map((name) => ({ name, jsType: 'string', type: 'String' }))
			}
		}
	};
	const target = document.body.appendChild(document.createElement('div'));
	mounted = mount(Table, {
		target,
		props: { page_size: 10, repeat_values: true, show_total_row: false, ...props } as never
	});
	flushSync();
	return target;
}

const names = (target: HTMLElement) =>
	[...target.querySelectorAll('tbody tr[data-row] td:first-child')].map((td) =>
		td.textContent?.trim()
	);

describe('Table with infinite_scroll', () => {
	it('draws the first rows of a long table, without pages', () => {
		const target = render({ count: 5000 });
		expect(names(target)[0]).toBe('Row 0');
		expect(names(target).length).toBeLessThan(60);
		expect(target.querySelector('button[aria-label="Next page"]')).toBeNull();
		expect(target.textContent).toContain('of 5,000 rows');
	});

	it('draws other rows after scrolling', () => {
		const target = render({ count: 5000 });
		const scroller = target.querySelector<HTMLElement>('.row-scroller')!;
		scroller.scrollTop = 3000 * 25;
		scroller.dispatchEvent(new Event('scroll'));
		flushSync();
		expect(names(target)).toContain('Row 3000');
		expect(names(target)).not.toContain('Row 0');
	});

	it('can be reached by keyboard and tells assistive technology how many rows there are', () => {
		const target = render({ count: 5000 });
		const scroller = target.querySelector('[role="region"]')!;
		expect(scroller.getAttribute('aria-label')).toBe('Orders');
		expect(scroller.getAttribute('tabindex')).toBe('0');
		expect(target.querySelector('table')!.getAttribute('aria-rowcount')).toBe('5001');
		expect(target.querySelector('tr[data-row="0"]')!.getAttribute('aria-rowindex')).toBe('2');
	});

	it('leaves a table that fits alone', () => {
		const target = render({ count: 5 });
		expect(names(target)).toHaveLength(5);
		expect(target.querySelector('[role="region"]')).toBeNull();
		expect(target.textContent).not.toContain('of 5 rows');
	});

	it('counts rows from 1 below a frozen total', () => {
		render({ count: 5000 });
		unmount(mounted!);
		const model = fake.model as { query: { result: { rows: object[]; columns: object[] } } };
		const { rows, columns } = model.query.result;
		fake.model = {
			...model,
			allUnifiedColumns: [
				{ type: 'dimension', sqlWithAlias: 'name', alias: 'name', columnIdForRendering: 'name' },
				{ type: 'measure', alias: 'amount', columnIdForRendering: 'amount' }
			],
			dimensions: ['name'],
			measures: ['amount'],
			needsSubtotals: true,
			query: {
				...model.query,
				result: {
					rows: [
						{ name: null, amount: 5000, __ev_render_type: 'row_total' },
						...rows.map((row) => ({ ...row, amount: 1, __ev_render_type: 'cell_data' }))
					],
					columns: [...columns, { name: 'amount', jsType: 'number', type: 'Int64' }]
				}
			}
		};
		mounted = mount(Table, {
			target: document.body.firstElementChild!,
			props: { page_size: 10, show_total_row: true, total_position: 'top' } as never
		});
		flushSync();
		expect(document.querySelector('tbody tr[data-row="0"]')!.textContent).toContain('Total');
		expect(document.body.textContent).toMatch(/1 - \d+ of 5,000 rows/);
	});

	it('changes nothing for tables that do not ask for it', () => {
		const target = render({ count: 5000, infiniteScroll: false });
		expect(target.querySelector('.row-scroller')).toBeNull();
		expect(target.querySelectorAll('tbody tr')).toHaveLength(10);
		expect(target.querySelector('button[aria-label="Next page"]')).not.toBeNull();
	});

	it('reserves room for the widest values and their logos', () => {
		const target = render({ count: 5000, column: { logo: 'name' } as never });
		const reserved = [...target.querySelectorAll<HTMLElement>('thead [aria-hidden="true"]')].find(
			(span) => span.textContent?.includes('Row 1000')
		)!;
		expect(reserved.style.paddingLeft).toBe('calc(1.25em + 0.25rem)');
	});
});

describe('Table images', () => {
	// With a percentage max-width, browsers leave an image out of its column's width and it is cut off
	it.each([
		['logos', { logo: 'name' }, false],
		['images with a width', { image: 'name', image_options: { width: 40 } }, false],
		['images with a height', { image: 'name', image_options: { height: 20 } }, false],
		['images without a size', { image: 'name' }, true]
	])('%s', (_label, column, shrinks) => {
		const target = render({ count: 3, infiniteScroll: false, column: column as never });
		const images = [...target.querySelectorAll('tbody img')];
		expect(images.length).toBeGreaterThan(0);
		for (const image of images) {
			expect(image.classList.contains('max-w-full')).toBe(shrinks);
			expect(image.classList.contains('max-w-none')).toBe(!shrinks);
		}
	});
});

describe('Table with infinite_scroll that loads as you scroll', () => {
	function renderPaged(props: Record<string, unknown> = {}) {
		const TOTAL = 5000;
		const row = (i: number) => ({ name: `Row ${i}`, amount: (i * 7919) % TOTAL, url: `/x/${i}` });
		const rows = Array.from({ length: 1000 }, (_, i) => row(i));
		const state = $state({ paged: true });
		const query = {
			loading: false,
			error: null,
			queryCount: 1,
			columnLimitExceeded: false,
			get sql() {
				return state.paged ? 'all' : 'searched';
			},
			get count() {
				return state.paged ? TOTAL : 50;
			},
			get result() {
				return {
					rows: state.paged ? rows : rows.slice(0, 50),
					columns: ['name', 'amount', 'url'].map((name) => ({
						name,
						jsType: name === 'amount' ? 'number' : 'string',
						type: 'String'
					}))
				};
			}
		};
		const target = render({ count: 1 });
		unmount(mounted!);
		fake.model = {
			...(fake.model as object),
			allUnifiedColumns: [],
			dimensions: [],
			usePivotTableFunction: false,
			get serverSidePaginated() {
				return state.paged;
			},
			rowChunks: {
				rows,
				unbrokenCount: rows.length,
				loading: false,
				failed: false,
				want: () => undefined,
				positionOf: (index: number) => (index < rows.length ? index : undefined)
			},
			query
		};
		mounted = mount(Table, {
			target,
			props: { page_size: 10, repeat_values: true, show_total_row: false, ...props } as never
		});
		flushSync();
		return { target, state };
	}
	const shown = (cells: Iterable<Element>) =>
		[...cells].filter((cell) => !cell.classList.contains('hidden')).length;

	it('keeps the order of the server after a small search result was sorted', () => {
		const { target, state } = renderPaged();
		state.paged = false;
		flushSync();
		const amount = [...target.querySelectorAll<HTMLElement>('th')].find((th) =>
			/amount/i.test(th.textContent ?? '')
		)!;
		(amount.querySelector<HTMLElement>('button, [role="button"]') ?? amount).click();
		flushSync();
		expect(names(target)[0]).not.toBe('Row 0');
		state.paged = true;
		flushSync();
		expect(names(target).slice(0, 3)).toEqual(['Row 0', 'Row 1', 'Row 2']);
	});

	it('gives rows that are still loading as many cells as the others, without the link column', () => {
		const { target } = renderPaged({ link: 'url' });
		const loadedCells = shown(target.querySelector('tr[data-row]')!.children);
		const scroller = target.querySelector<HTMLElement>('.row-scroller')!;
		scroller.scrollTop = 3000 * 25;
		scroller.dispatchEvent(new Event('scroll'));
		flushSync();
		const loadingRow = [...target.querySelectorAll('tbody tr')].find((tr) =>
			tr.querySelector('span.bg-muted')
		)!;
		expect(shown(loadingRow.children)).toBe(loadedCells);
		const gap = target.querySelector<HTMLTableCellElement>('.row-gap')!;
		expect(gap.colSpan).toBe(loadedCells);
	});
});
