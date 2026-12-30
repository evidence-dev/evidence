// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { RowChunks } from './row-chunks.svelte';
import type { UnifiedColumnDefinition } from './unified-column-definition.types';

const fake = vi.hoisted(() => ({
	model: undefined as unknown,
	exportTable: undefined as (() => Promise<void>) | undefined,
	download: vi.fn(),
	toast: { info: vi.fn(), error: vi.fn() }
}));

vi.mock('../../model-context.svelte', () => ({ getModelContext: () => fake.model }));
vi.mock('../../common/component-wrapper-context', () => ({
	getComponentWrapperContext: () => ({
		getComponentId: () => 'table-test',
		setError: () => undefined,
		setCustomExportHandler: (handler?: () => Promise<void>) => (fake.exportTable = handler),
		hasBlockingErrors: () => false
	})
}));
vi.mock('../../Renderer/renderer-context', () => ({
	getRendererContext: () => ({ context: 'preview' })
}));
vi.mock('../../../shims/data-export', async (original) => ({
	...(await original<object>()),
	downloadExcelSheet: fake.download
}));
vi.mock('svelte-sonner', () => ({ toast: fake.toast }));
vi.mock('../../../shims/logo-url', () => ({
	getLogoUrl: (domain: string) => `https://logos.test/${domain}`
}));

const { default: Table } = await import('./Table.svelte');

beforeAll(() => {
	vi.stubGlobal(
		'ResizeObserver',
		class {
			/** Browsers report sizes on their own; tests that need them call this. */
			readonly run: () => void;
			constructor(callback: () => void) {
				this.run = callback;
			}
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

	it('draws one cell for the columns out of view of a wide table', () => {
		vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600);
		const boxes = vi
			.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
			.mockImplementation(() => new DOMRect(0, 0, 100, 25));
		const observers = vi.spyOn(ResizeObserver.prototype, 'observe');
		render({ count: 5000 });
		unmount(mounted!);
		const model = fake.model as { query: { result: { rows: object[]; columns: object[] } } };
		const sales = Array.from({ length: 30 }, (_, i) => `sales_${i}`);
		fake.model = {
			...model,
			allUnifiedColumns: [],
			dimensions: [],
			usePivotTableFunction: false,
			query: {
				...model.query,
				result: {
					rows: model.query.result.rows.map((row, i) => ({
						...row,
						...Object.fromEntries(sales.map((name) => [name, i]))
					})),
					columns: [
						...model.query.result.columns,
						...sales.map((name) => ({ name, jsType: 'number', type: 'Int64' }))
					]
				}
			}
		};
		mounted = mount(Table, {
			target: document.body.firstElementChild!,
			props: { page_size: 10, show_total_row: false } as never
		});
		flushSync();
		for (const observer of observers.mock.contexts) (observer as { run?: () => void }).run?.();
		flushSync();

		const cells = [...document.querySelectorAll<HTMLTableCellElement>('tr[data-row="0"] > td')];
		expect(cells.length).toBeLessThan(15);
		expect(cells.reduce((sum, cell) => sum + cell.colSpan, 0)).toBe(32);
		expect(document.querySelectorAll('thead tr:last-child > th')).toHaveLength(32);
		expect(boxes).toHaveBeenCalled();
		vi.restoreAllMocks();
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

	it.each([
		['logos', { logo: 'name', logo_options: { hide_label: true } }, 'calc(1.25em + 0.25rem)'],
		[
			'images',
			{ image: 'name', image_options: { width: 24, hide_label: true } },
			'calc(24px + 0.25rem)'
		]
	])('reserves no room for text that %s take the place of', (_label, column, room) => {
		const target = render({ count: 5000, column: column as never });
		const header = target.querySelector('thead tr:last-child > th')!;
		const reserved = [...header.querySelectorAll<HTMLElement>('[aria-hidden="true"]')];
		expect(reserved.map((span) => [span.textContent!.trim(), span.style.paddingLeft])).toEqual([
			['', room]
		]);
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

/** Mounts the table again with another model. */
function remount(model: Record<string, unknown>, props: Record<string, unknown> = {}) {
	const target = render({ count: 1 });
	unmount(mounted!);
	fake.model = Object.defineProperties(
		{ ...(fake.model as object) },
		Object.getOwnPropertyDescriptors(model)
	);
	mounted = mount(Table, {
		target,
		props: { page_size: 10, repeat_values: true, show_total_row: false, ...props } as never
	});
	flushSync();
	return target;
}

const columnsOf = (row: object) =>
	Object.entries(row).map(([name, value]) => ({
		name,
		jsType: typeof value === 'number' ? 'number' : 'string',
		type: typeof value === 'number' ? 'Int64' : 'String'
	}));

function scrollTo(scroller: HTMLElement, position: { top?: number; left?: number }) {
	if (position.top !== undefined) scroller.scrollTop = position.top;
	if (position.left !== undefined) scroller.scrollLeft = position.left;
	scroller.dispatchEvent(new Event('scroll'));
	flushSync();
}

const scrollerIn = (target: ParentNode) => target.querySelector<HTMLElement>('.row-scroller')!;
const rowIn = (target: ParentNode, index: number) =>
	target.querySelector<HTMLTableRowElement>(`tr[data-row="${index}"]`);

describe('Table with infinite_scroll that loads as you scroll', () => {
	const TOTAL = 5000;
	const CHUNK = 500;
	const row = (i: number) => ({ name: `Row ${i}`, amount: (i * 7919) % TOTAL, url: `/x/${i}` });
	const all = Array.from({ length: TOTAL }, (_, i) => row(i));
	let stopLoading: (() => void) | undefined;
	afterEach(() => {
		stopLoading?.();
		vi.clearAllMocks();
	});

	function renderPaged(props: Record<string, unknown> = {}) {
		const state = $state<{ paged: boolean; count: number | undefined }>({
			paged: true,
			count: TOTAL
		});
		const firstRows = $derived(all.slice(0, state.paged ? CHUNK : 50));
		const query = {
			loading: false,
			error: null,
			queryCount: 1,
			columnLimitExceeded: false,
			get sql() {
				return state.paged ? 'all' : 'searched';
			},
			get count() {
				return state.paged ? state.count : 50;
			},
			get result() {
				return { rows: firstRows, columns: columnsOf(row(0)) };
			}
		};
		const fetch = vi.fn(async (offset: number) => all.slice(offset, offset + CHUNK));
		let rowChunks!: RowChunks<object>;
		stopLoading = $effect.root(() => {
			rowChunks = new RowChunks<object>({
				firstRows: () => query.result.rows,
				count: () => query.count,
				identity: () => query.sql,
				ready: () => true,
				chunkSize: CHUNK,
				fetch
			});
		});
		const model = {
			allUnifiedColumns: [],
			dimensions: [],
			usePivotTableFunction: false,
			get serverSidePaginated() {
				return state.paged;
			},
			rowChunks,
			query
		};
		return { target: remount(model, props), state, fetch };
	}
	const shown = (cells: Iterable<Element>) =>
		[...cells].filter((cell) => !cell.classList.contains('hidden')).length;
	const eventually = (check: () => void) =>
		vi.waitFor(() => {
			flushSync();
			check();
		});

	it('loads the rows it is scrolled to and puts them in their place', async () => {
		const { target, fetch } = renderPaged();
		scrollTo(scrollerIn(target), { top: 3000 * 25 });
		expect(rowIn(target, 3000)).toBeNull();
		await eventually(() => expect(rowIn(target, 3000)?.textContent).toContain('Row 3000'));
		// Only what is around the view, not everything on the way there
		expect(fetch.mock.calls.map(([offset]) => offset).sort()).toEqual([2500, 3000]);
		expect(rowIn(target, 3005)?.textContent).toContain('Row 3005');
	});

	it('loads the rows the fullscreen view is scrolled to', async () => {
		const { target } = renderPaged();
		target.querySelector<HTMLElement>('button[aria-label="Expand table"]')!.click();
		flushSync();
		const fullscreen = [...document.querySelectorAll<HTMLElement>('.row-scroller')].at(-1)!;
		expect(target.contains(fullscreen)).toBe(false);
		scrollTo(fullscreen, { top: 2000 * 25 });
		await eventually(() => expect(rowIn(fullscreen, 2000)?.textContent).toContain('Row 2000'));
	});

	it('says when rows fail to load, and tries again', async () => {
		const { target, fetch } = renderPaged();
		fetch.mockRejectedValue(new Error('warehouse is asleep'));
		scrollTo(scrollerIn(target), { top: 3000 * 25 });
		await eventually(() => expect(target.querySelector('[role="alert"]')).not.toBeNull());
		fetch.mockImplementation(async (offset) => all.slice(offset, offset + CHUNK));
		target.querySelector<HTMLElement>('[role="alert"] button')!.click();
		await eventually(() => expect(rowIn(target, 3000)).not.toBeNull());
		expect(target.querySelector('[role="alert"]')).toBeNull();
	});

	it('exports the rows up to the first gap, and says so', async () => {
		const { target } = renderPaged();
		scrollTo(scrollerIn(target), { top: 4900 * 25 });
		await eventually(() => expect(rowIn(target, 4900)).not.toBeNull());
		await fake.exportTable!();
		const { sheet } = fake.download.mock.calls[0][0];
		const text = JSON.stringify(sheet.rows);
		expect(text).toContain('"Row 499"');
		expect(text).not.toContain('"Row 4900"');
		expect(fake.toast.info.mock.calls[0][0]).toContain('first 500 of 5,000 rows');
	});

	it('says nothing after exporting a table that is loaded whole', async () => {
		const { state } = renderPaged();
		state.paged = false;
		flushSync();
		await fake.exportTable!();
		expect(fake.download).toHaveBeenCalled();
		expect(fake.toast.info).not.toHaveBeenCalled();
	});

	it('shows no total while it is not known, and still scrolls on', () => {
		const { target, state } = renderPaged();
		state.count = undefined;
		flushSync();
		expect(target.textContent).toMatch(/1 - \d+(?! of)/);
		expect(target.textContent).not.toMatch(/of [\d,]+ rows/);
		expect(target.querySelector('table')!.getAttribute('aria-rowcount')).toBe('-1');
	});

	it('starts at the top again when a search brings other rows', () => {
		const { target, state } = renderPaged();
		scrollTo(scrollerIn(target), { top: 3000 * 25 });
		state.paged = false;
		flushSync();
		expect(scrollerIn(target).scrollTop).toBe(0);
		expect(names(target)[0]).toBe('Row 0');
	});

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
		scrollTo(scrollerIn(target), { top: 3000 * 25 });
		const loadingRow = [...target.querySelectorAll('tbody tr')].find((tr) =>
			tr.querySelector('span.bg-muted')
		)!;
		expect(shown(loadingRow.children)).toBe(loadedCells);
		const gap = target.querySelector<HTMLTableCellElement>('.row-gap')!;
		expect(gap.colSpan).toBe(loadedCells);
	});
});

describe('Groups in a table with infinite_scroll', () => {
	const PER_GROUP = 1000;
	const GROUPS = ['Fruit', 'Tools', 'Toys'];
	const definitions = [
		{ type: 'dimension', sqlWithAlias: 'kind', alias: 'kind', columnIdForRendering: 'kind' },
		{ type: 'dimension', sqlWithAlias: 'name', alias: 'name', columnIdForRendering: 'name' },
		{ type: 'measure', alias: 'amount', columnIdForRendering: 'amount' }
	];
	const NONE = { __ev_grouping_kind: 0, __ev_grouping_name: 0 };
	const rows = GROUPS.flatMap((kind) => [
		...Array.from({ length: PER_GROUP }, (_, i) => ({
			kind: kind as string | null,
			name: `${kind} ${i}` as string | null,
			amount: 1,
			...NONE,
			__ev_render_type: 'cell_data',
			__ev_subtotal_level: 0
		})),
		{
			kind,
			name: null,
			amount: PER_GROUP,
			...NONE,
			__ev_grouping_name: 1,
			__ev_render_type: 'row_subtotal',
			__ev_subtotal_level: 1
		}
	]);

	function renderGroups(props: Record<string, unknown>) {
		const model = {
			allUnifiedColumns: definitions,
			dimensions: ['kind', 'name'],
			measures: ['amount'],
			needsSubtotals: true,
			query: {
				...(fake.model as { query: object }).query,
				count: rows.length,
				result: { rows, columns: columnsOf(rows[0]) }
			}
		};
		return remount(model, { show_subtotal_rows: true, ...props });
	}
	const cellsOf = (tr: HTMLTableRowElement) => [...tr.cells].map((td) => td.textContent!.trim());

	it('labels the drawn part of a merged cell that starts further up', () => {
		const target = renderGroups({ repeat_values: false, freeze_subtotal_rows: false });
		scrollTo(scrollerIn(target), { top: 500 * 25 });
		const drawn = [...target.querySelectorAll<HTMLTableRowElement>('tr[data-row]')];
		expect(cellsOf(drawn[0])).toHaveLength(3);
		expect(cellsOf(drawn[0])[0]).toBe('Fruit');
		expect(drawn[0].cells[0].rowSpan).toBe(drawn.length);
		expect(cellsOf(drawn[1])).toHaveLength(2);

		// Across the end of a group, each part has its own label
		scrollTo(scrollerIn(target), { top: PER_GROUP * 25 });
		const labels = [...target.querySelectorAll<HTMLTableRowElement>('tr[data-row]')]
			.filter((tr) => cellsOf(tr).length === 3)
			.map((tr) => cellsOf(tr)[0]);
		expect(labels[0]).toBe('Fruit');
		expect(labels.at(-1)).toBe('Tools');
	});

	it('goes on with the next group when the one in view is closed from its frozen row', () => {
		const target = renderGroups({ collapsible: true, collapsed: false });
		const table = target.querySelector('table')!;
		const count = () => Number(table.getAttribute('aria-rowcount'));
		const before = count();
		scrollTo(scrollerIn(target), { top: 600 * 25 });
		const frozen = rowIn(target, 0)!;
		expect(frozen.textContent).toContain('Fruit');
		expect(names(target)).not.toContain('Tools');

		frozen.click();
		flushSync();
		expect(count()).toBe(before - PER_GROUP);
		return vi.waitFor(() => {
			flushSync();
			expect(scrollerIn(target).scrollTop).toBe(0);
			expect(names(target).slice(0, 2)).toEqual(['Fruit', 'Tools']);
		});
	});
});

describe('Columns of a wide table with infinite_scroll', () => {
	const WIDTH = 100;
	const sales = Array.from({ length: 36 }, (_, i) => `sales_${i}`);
	const rows = Array.from({ length: 120 }, (_, i) => ({
		id: `Row ${i}`,
		url: `/x/${i}`,
		area: `Area ${i}`,
		// Every value tells which column it belongs to
		...Object.fromEntries(sales.map((name, column) => [name, `${name} of ${i} ${column}`]))
	}));
	afterEach(() => vi.restoreAllMocks());

	function renderWide(props: Record<string, unknown>) {
		vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600);
		vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
			this: HTMLElement
		) {
			return new DOMRect(0, 0, this.classList.contains('hidden') ? 0 : WIDTH, 25);
		});
		const observers = vi.spyOn(ResizeObserver.prototype, 'observe');
		const model = {
			allUnifiedColumns: [],
			dimensions: [],
			usePivotTableFunction: false,
			query: {
				...(fake.model as { query: object }).query,
				count: rows.length,
				result: { rows, columns: columnsOf(rows[0]) }
			}
		};
		const target = remount(model, props);
		for (const observer of observers.mock.contexts) (observer as { run?: () => void }).run?.();
		flushSync();
		return target;
	}

	/** Which of the visible columns every drawn cell of a row stands under. */
	function placed(tr: HTMLTableRowElement) {
		const cells = new Map<number, HTMLTableCellElement>();
		let column = 0;
		for (const td of tr.cells) {
			if (td.classList.contains('hidden')) continue;
			if (td.colSpan === 1) cells.set(column, td);
			column += td.colSpan;
		}
		return { cells, columns: column };
	}

	it.each([
		['hidden links', { link: 'url' }, 1],
		['frozen columns', { freeze_columns: 3 }, 0],
		['both', { freeze_columns: 1, link: 'url' }, 1]
	])('puts values under their own headers with %s', (_label, props, extraCells) => {
		const target = renderWide(props);
		const columnNames = (Object.keys(rows[0]) as (keyof (typeof rows)[0])[]).filter(
			(name) => !('link' in props && name === props.link)
		);
		for (const left of [0, 1500, 3300]) {
			scrollTo(scrollerIn(target), { left });
			const { cells, columns } = placed(rowIn(target, 5)!);
			expect(columns).toBe(columnNames.length + extraCells);
			expect(cells.size).toBeLessThan(25);
			for (const [column, td] of cells) {
				if (column >= columnNames.length) continue;
				expect(td.textContent!.trim()).toBe(rows[5][columnNames[column]]);
			}
			const inView = Math.floor(left / WIDTH) + 2;
			expect(cells.has(inView)).toBe(true);
		}
	});

	it('keeps frozen columns in place while scrolled sideways', async () => {
		const target = renderWide({ freeze_columns: 2 });
		await vi.waitFor(() => {
			flushSync();
			expect(rowIn(target, 5)!.cells[1].style.left).toBe(`${WIDTH}px`);
		});
		scrollTo(scrollerIn(target), { left: 3000 });
		const [first, second, third] = rowIn(target, 5)!.cells;
		expect(first.style.left).toBe('0px');
		expect(second.style.left).toBe(`${WIDTH}px`);
		expect(third.colSpan).toBeGreaterThan(1);
	});
});
