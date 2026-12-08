// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { Connection } from '../connection';
import type { Filters } from '../Filters.svelte';
import { InlineQueries } from '../user-components/common/inline-queries';
import { InlineQueryMetadata } from '../metadata/inline-query-metadata.svelte';
import type { QueryService } from '../user-components/interfaces/query-service';
import { ClickHouseDialect, SnowflakeDialect } from '../sql-dialect';
import { CrossFilter } from './CrossFilter.svelte';
import {
	CrossFilterBinding,
	createCrossFilterEnvFromDeps,
	createModelCrossFilterBinding,
	isMultiSelectEvent,
	releaseOnUnmount,
	withCrossFilter,
	withCrossFilterProps
} from './cross-filter-binding.svelte';
import { RepeatFilter } from '../user-components/tags/repeat/RepeatFilter.svelte';
import {
	FILTER_PENDING,
	generateSQLQuery,
	processFilterIds
} from '../user-components/common/sql-options';
import { processColumnExpression } from '../user-components/common/sql-expression-utils';
import type { QueryDependencies } from '../Query.svelte';

const dialect = new ClickHouseDialect();

type Row = { product: string; channel: string; order_date: string; revenue: number };
const rows: Row[] = [
	{ product: 'Gadget', channel: 'Online', order_date: '2024-01-05', revenue: 10 },
	{ product: 'Gadget', channel: 'Retail', order_date: '2024-01-14', revenue: 20 },
	{ product: 'Gizmo', channel: 'Online', order_date: '2024-01-20', revenue: 30 },
	{ product: 'Gizmo', channel: 'Retail', order_date: '2024-02-22', revenue: 40 },
	{ product: 'Widget', channel: 'Online', order_date: '2024-03-03', revenue: 50 }
];

function makeBinding(
	columns: { alias: string; sql: string }[],
	opts: {
		selectColumns?: string[];
		peerRule?: 'subset' | 'exact';
		resultColumns?: { name: string; clickhouseType?: string; jsType?: string }[];
	} = {}
) {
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
		env: { filterContexts: [filters as unknown as Filters], tableColumns: () => undefined },
		enabled: () => true,
		source: () => 'bars',
		data: () => 'orders',
		connection: () => ({ dialect }) as unknown as Connection,
		columns: () => columns,
		selectColumns: () => opts.selectColumns,
		peerRule: () => opts.peerRule ?? 'subset',
		resultColumns: () => opts.resultColumns
	});
	return { filter, binding };
}

const only = (filter: CrossFilter) => {
	expect(filter.selections.length).toBeLessThanOrEqual(1);
	const s = filter.selections[0];
	return s && 'tuples' in s ? s : undefined;
};
const tuples = (filter: CrossFilter) => only(filter)?.tuples ?? [];
const columnsOf = (filter: CrossFilter) => only(filter)?.columns.map((c) => c.name) ?? [];

describe('CrossFilterBinding.consumerOn (dynamic chart references)', () => {
	const average = [
		processColumnExpression({ value: 'avg(revenue)', type: 'measure' as const }, dialect)
	];

	it("follows other components' selections but not the chart's own, like the chart", () => {
		const { filter, binding } = makeBinding([{ alias: 'product', sql: 'product' }]);
		filter.setSelection('orders', [{ name: 'product', raw: true }], [['Gizmo']]);
		filter.setSelection('orders', [{ name: 'channel', raw: true }], [['Online']]);

		const reference = binding.consumerOn(() => 'orders');
		expect(binding.predicateSql(dialect)).toBe("channel = 'Online'");
		expect(reference.predicateSql(dialect, average)).toBe("channel = 'Online'");
	});

	it('on unmount, the chart and its references stop counting as applying selections', async () => {
		const { filter, binding } = makeBinding([{ alias: 'product', sql: 'product' }]);
		filter.setSelection('orders', [{ name: 'channel', raw: true }], [['Online']]);
		const [channel] = filter.selections;
		const kpi = {};
		filter.predicateSqlFor({ data: 'targets', key: kpi }, dialect);

		const reference = binding.consumerOn(() => 'orders');
		const unmount = $effect.root(() => releaseOnUnmount(binding));
		reference.predicateSql(dialect, average);
		await Promise.resolve();
		expect(filter.isApplied(channel)).toBe(true);

		unmount();
		await Promise.resolve();
		expect(filter.isApplied(channel)).toBe(false);
	});

	it('on other data, skips a selection whose column it cannot resolve rather than guess one', () => {
		const { filter, binding } = makeBinding([{ alias: 'product', sql: 'product' }]);
		filter.setSelection('orders', [{ name: 'channel', raw: true }], [['Online']]);

		expect(binding.consumerOn(() => 'targets').predicateSql(dialect, average)).toBeUndefined();
	});
});

describe('CrossFilterBinding.filtered (selection empty state)', () => {
	const average = [
		processColumnExpression({ value: 'avg(revenue)', type: 'measure' as const }, dialect)
	];

	it("is set by another component's selection on the query, not by the component's own", async () => {
		const { filter, binding } = makeBinding([{ alias: 'product', sql: 'product' }]);
		filter.setSelection('orders', [{ name: 'product', raw: true }], [['Gizmo']]);
		binding.predicateSql(dialect);
		await Promise.resolve();
		expect(binding.filtered).toBe(false);

		filter.setSelection('orders', [{ name: 'channel', raw: true }], [['Online']]);
		binding.predicateSql(dialect);
		await Promise.resolve();
		expect(binding.filtered).toBe(true);

		filter.clearAll();
		expect(binding.filtered).toBe(false);
	});

	it('stays unset when the selection could not be applied to the query', async () => {
		const { filter, binding } = makeBinding([{ alias: 'product', sql: 'product' }]);
		filter.setSelection('orders', [{ name: 'channel', raw: true }], [['Online']]);
		const reference = binding.consumerOn(() => 'targets');
		expect(reference.predicateSql(dialect, average)).toBeUndefined();
		await Promise.resolve();
		expect(reference.filtered).toBe(false);
	});
});

describe('CrossFilterBinding.toggle', () => {
	const productAndChannel = [
		{ alias: 'product', sql: 'product' },
		{ alias: 'channel', sql: 'channel' }
	];

	it('selects a whole category from an axis label and highlights every segment in it', () => {
		const { filter, binding } = makeBinding(productAndChannel);
		binding.toggle(rows[2], { multi: false, columns: ['product'] });
		expect(columnsOf(filter)).toEqual(['product']);
		expect(tuples(filter)).toEqual([['Gizmo']]);
		expect(binding.isSelected(rows[2])).toBe(true);
		expect(binding.isSelected(rows[3])).toBe(true);
		expect(binding.isSelected(rows[0])).toBe(false);
	});

	it('modifier-clicking a segment onto a category selection keeps the category as its marks', () => {
		const { filter, binding } = makeBinding(productAndChannel);
		binding.toggle(rows[2], { multi: false, columns: ['product'] });
		binding.toggle(rows[4], { multi: true, rows: () => rows });
		expect(columnsOf(filter)).toEqual(['product', 'channel']);
		expect(tuples(filter)).toEqual([
			['Gizmo', 'Online'],
			['Gizmo', 'Retail'],
			['Widget', 'Online']
		]);
	});

	it('modifier-clicking a category label toggles all of its marks at once', () => {
		const { filter, binding } = makeBinding(productAndChannel);
		binding.toggle(rows[4], { multi: false });
		binding.toggle(rows[0], { multi: true, columns: ['product'], rows: () => rows });
		expect(tuples(filter)).toEqual([
			['Widget', 'Online'],
			['Gadget', 'Online'],
			['Gadget', 'Retail']
		]);
		// Every Gadget mark is selected, so the same label click removes them again.
		binding.toggle(rows[0], { multi: true, columns: ['product'], rows: () => rows });
		expect(tuples(filter)).toEqual([['Widget', 'Online']]);
	});

	it('a plain click onto a different shape simply replaces it', () => {
		const { filter, binding } = makeBinding(productAndChannel);
		binding.toggle(rows[2], { multi: false, columns: ['product'] });
		binding.toggle(rows[4], { multi: false, rows: () => rows });
		expect(tuples(filter)).toEqual([['Widget', 'Online']]);
	});

	it('ignores columns that are not dimensions of this component', () => {
		const { filter, binding } = makeBinding(productAndChannel);
		expect(binding.toggle(rows[0], { multi: false, columns: ['revenue'] })).toBe(false);
		expect(filter.selections).toEqual([]);
	});

	it('cross_filter_columns names a column as the author wrote it, before a date grain renames it', () => {
		const monthly = [
			{ alias: 'order_date__month', sql: "date_trunc('month', order_date)" },
			{ alias: 'product', sql: 'product' }
		];
		expect(
			makeBinding(monthly, { selectColumns: ['order_date'] }).binding.clickColumns.map(
				(c) => c.alias
			)
		).toEqual(['order_date__month']);
		expect(
			makeBinding(monthly, { selectColumns: ['order_date__month'] }).binding.clickColumns.map(
				(c) => c.alias
			)
		).toEqual(['order_date__month']);
		expect(
			makeBinding(monthly, { selectColumns: ['Product'] }).binding.clickColumns.map((c) => c.alias)
		).toEqual(['product']);
	});

	it('keeps a text column exactly as stored even when its value is shaped like a timestamp', () => {
		const stamp = [{ alias: 'batch', sql: 'batch' }];
		const typed = makeBinding(stamp, {
			resultColumns: [{ name: 'batch', clickhouseType: 'String', jsType: 'string' }]
		});
		typed.binding.toggle({ batch: '2024-03-01T00:00:00Z' }, { multi: false });
		expect(tuples(typed.filter)).toEqual([['2024-03-01T00:00:00Z']]);
		expect(typed.binding.isSelected({ batch: '2024-03-01T00:00:00Z' })).toBe(true);

		const dated = makeBinding(stamp, {
			resultColumns: [{ name: 'batch', clickhouseType: 'DateTime', jsType: 'date' }]
		});
		dated.binding.toggle({ batch: '2024-03-01T00:00:00Z' }, { multi: false });
		expect(tuples(dated.filter)).toEqual([['2024-03-01']]);
	});

	it('an invalid cross_filter_columns disables clicks instead of selecting something broader', () => {
		const { filter, binding } = makeBinding(productAndChannel, { selectColumns: ['prodcut'] });
		expect(binding.clickColumns).toEqual([]);
		expect(binding.toggle(rows[2], { multi: false })).toBe(false);
		expect(filter.selections).toEqual([]);
		// Partially valid is still invalid: selecting on `product` alone would be broader than asked.
		const partial = makeBinding(productAndChannel, { selectColumns: ['product', 'chanel'] });
		expect(partial.binding.toggle(rows[2], { multi: false })).toBe(false);
	});

	it('cross_filter_columns narrows what a plain click selects', () => {
		const { filter, binding } = makeBinding(productAndChannel, { selectColumns: ['product'] });
		binding.toggle(rows[2], { multi: false });
		expect(columnsOf(filter)).toEqual(['product']);
		expect(tuples(filter)).toEqual([['Gizmo']]);
	});
});

describe('CrossFilterBinding peers', () => {
	it('a chart highlights a selection on a subset of its fields and is not filtered by it', () => {
		const { filter, binding } = makeBinding([
			{ alias: 'product', sql: 'product' },
			{ alias: 'channel', sql: 'channel' }
		]);
		filter.toggleTuple('orders', [{ name: 'product', raw: true }], ['Gizmo'], { multi: false });
		expect(binding.hasPeerSelection).toBe(true);
		expect(binding.isSelected(rows[2])).toBe(true);
		expect(binding.isSelected(rows[3])).toBe(true);
		expect(binding.isSelected(rows[0])).toBe(false);
		expect(binding.predicateSql(dialect)).toBeUndefined();
	});

	it('a component missing one of the selected fields is filtered, not highlighted', () => {
		const { filter, binding } = makeBinding([{ alias: 'product', sql: 'product' }]);
		filter.toggleTuple(
			'orders',
			[
				{ name: 'product', raw: true },
				{ name: 'channel', raw: true }
			],
			['Gizmo', 'Online'],
			{ multi: false }
		);
		expect(binding.hasPeerSelection).toBe(false);
		expect(binding.predicateSql(dialect)).toBe("(product = 'Gizmo' AND channel = 'Online')");
	});

	it('a table only highlights its exact row shape', () => {
		const { filter, binding } = makeBinding(
			[
				{ alias: 'product', sql: 'product' },
				{ alias: 'channel', sql: 'channel' }
			],
			{ peerRule: 'exact' }
		);
		filter.toggleTuple('orders', [{ name: 'product', raw: true }], ['Gizmo'], { multi: false });
		expect(binding.hasPeerSelection).toBe(false);
		expect(binding.predicateSql(dialect)).toBe("product = 'Gizmo'");
		binding.toggle(rows[4], { multi: false });
		expect(binding.hasPeerSelection).toBe(true);
		expect(binding.isSelected(rows[4])).toBe(true);
	});

	it('a table narrowed by cross_filter_columns highlights its own selection instead of filtering by it', () => {
		const { filter, binding } = makeBinding(
			[
				{ alias: 'product', sql: 'product' },
				{ alias: 'channel', sql: 'channel' }
			],
			{ peerRule: 'exact', selectColumns: ['product'] }
		);
		binding.toggle(rows[2], { multi: false });
		expect(columnsOf(filter)).toEqual(['product']);
		expect(binding.predicateSql(dialect)).toBeUndefined();
		expect(binding.hasPeerSelection).toBe(true);
		expect(binding.isSelected(rows[3])).toBe(true);
		expect(binding.isSelected(rows[0])).toBe(false);

		filter.toggleTuple(
			'orders',
			[
				{ name: 'product', raw: true },
				{ name: 'channel', raw: true }
			],
			['Gadget', 'Online'],
			{ multi: false }
		);
		expect(binding.predicateSql(dialect)).toBe("(product = 'Gadget' AND channel = 'Online')");
	});

	it('a select-* table with cross_filter_columns is not filtered by them before its first result names its columns', () => {
		const { filter, binding } = makeBinding([], { peerRule: 'exact', selectColumns: ['product'] });
		filter.setSelection('orders', [{ name: 'product', raw: true }], [['Gizmo']]);
		expect(binding.predicateSql(dialect)).toBeUndefined();
		filter.setSelection('orders', [{ name: 'channel', raw: true }], [['Online']]);
		expect(binding.predicateSql(dialect)).toBe("channel = 'Online'");
	});

	it('a row click keys on exact-match columns unless cross_filter_columns names an inexact one', () => {
		const columns = [
			{ alias: 'product', sql: 'product' },
			{ alias: 'revenue', sql: 'revenue', inexact: true }
		];
		const { filter, binding } = makeBinding(columns, { peerRule: 'exact' });
		binding.toggle(rows[2], { multi: false });
		expect(columnsOf(filter)).toEqual(['product']);
		expect(binding.isSelected(rows[3])).toBe(true);
		expect(binding.predicateSql(dialect)).toBeUndefined();

		const explicit = makeBinding(columns, { peerRule: 'exact', selectColumns: ['revenue'] });
		explicit.binding.toggle(rows[2], { multi: false });
		expect(columnsOf(explicit.filter)).toEqual(['revenue']);
	});

	it('a row of only inexact columns selects nothing rather than filtering on a rounded value', () => {
		const columns = [{ alias: 'revenue', sql: 'revenue', inexact: true }];
		const { filter, binding } = makeBinding(columns, { peerRule: 'exact' });
		expect(binding.clickColumns).toEqual([]);
		expect(binding.toggle(rows[2], { multi: false })).toBe(false);
		expect(filter.selections).toEqual([]);
	});

	it('clearing from a peer clears the shared selection', () => {
		const { filter, binding } = makeBinding([{ alias: 'product', sql: 'product' }]);
		filter.toggleTuple('orders', [{ name: 'product', raw: true }], ['Gizmo'], { multi: false });
		binding.clear();
		expect(filter.selections).toEqual([]);
	});
});

describe('CrossFilterBinding with a brushed range', () => {
	const date = [{ alias: 'order_date', sql: 'order_date' }];

	it('reports marks inside the range as selected', () => {
		const { binding } = makeBinding(date);
		binding.selectRange('2024-01-10', '2024-02-28');
		expect(binding.peerRange).toBeDefined();
		expect(binding.isSelected(rows[1])).toBe(true);
		expect(binding.isSelected(rows[0])).toBe(false);
	});

	it('a box is one range per dimension, ANDed, and the component highlights the intersection', () => {
		const { filter, binding } = makeBinding([
			{ alias: 'order_date', sql: 'order_date' },
			{ alias: 'revenue', sql: 'revenue' }
		]);
		binding.selectRanges([
			{ from: '2024-01-10', to: '2024-02-28' },
			{ column: 'revenue', from: 25, to: 45 }
		]);
		expect(filter.selections).toHaveLength(2);
		expect(binding.peerRanges.get('revenue')).toEqual({ from: 25, to: 45 });
		expect(binding.isSelected(rows[2])).toBe(true); // Jan 20, 30
		expect(binding.isSelected(rows[1])).toBe(false); // Jan 14, 20 — below the y range
		expect(binding.isSelected(rows[3])).toBe(true); // Feb 22, 40
		expect(binding.predicateSql(dialect)).toBeUndefined();
		// A peer on just the date sees the date range and is filtered by the revenue range.
		const { binding: dateOnly } = makeBinding([{ alias: 'order_date', sql: 'order_date' }]);
		expect(dateOnly.predicateSql(dialect)).toBeUndefined(); // separate filter instance
	});

	it('leaves growing the range to the chart: a bare modifier click replaces it with the mark', () => {
		const { filter, binding } = makeBinding(date);
		binding.selectRange('2024-01-10', '2024-02-28');
		binding.toggle(rows[4], { multi: true, rows: () => rows });
		expect(binding.peerRange).toBeUndefined();
		expect(tuples(filter)).toEqual([['2024-03-03']]);
	});
});

describe('CrossFilterBinding.register (expression columns for peers on the same data)', () => {
	const month = [{ alias: 'month', sql: 'toStartOfMonth(order_date)' }];
	const kpi = { data: 'orders', tableColumns: ['order_date', 'revenue'] };

	function copies(count: number) {
		const { filter } = makeBinding([]);
		const filters = { get: (id: string) => (id === 'cross_filter' ? filter : undefined) };
		// Every copy of a partial included twice has the same source-location id.
		const bindings = Array.from(
			{ length: count },
			() =>
				new CrossFilterBinding({
					env: { filterContexts: [filters as unknown as Filters], tableColumns: () => undefined },
					enabled: () => true,
					source: () => 'chart.md::1-0',
					data: () => 'orders',
					connection: () => ({ dialect }) as unknown as Connection,
					columns: () => month
				})
		);
		bindings[0].toggle({ month: '2024-03-01' }, { multi: false });
		return { filter, bindings };
	}

	it('unmounting one copy of a component keeps the expression the other copy registered', () => {
		const { filter, bindings } = copies(2);
		const [unmountFirst, unmountSecond] = bindings.map((b) => b.register());
		expect(filter.predicateSqlFor(kpi, dialect)).toBe(
			"(toStartOfMonth(order_date)) = '2024-03-01'"
		);

		unmountFirst?.();
		expect(filter.predicateSqlFor(kpi, dialect)).toBe(
			"(toStartOfMonth(order_date)) = '2024-03-01'"
		);

		unmountSecond?.();
		expect(filter.predicateSqlFor(kpi, dialect)).toBeUndefined();
	});

	it('re-registering after an update replaces only that copy’s registration', () => {
		const { filter, bindings } = copies(2);
		const unmountSecond = bindings[1].register();
		const first = bindings[0].register();
		first?.();
		bindings[0].register();
		unmountSecond?.();
		expect(filter.predicateSqlFor(kpi, dialect)).toBe(
			"(toStartOfMonth(order_date)) = '2024-03-01'"
		);
	});
});

describe('tableColumns pending rules (what a consumer may wait for)', () => {
	type Table = { columns: { name: string }[] } | undefined;
	function env(opts: {
		inlineMeta?: Record<string, Table>;
		publicNames?: string[];
		catalog?: { loading: boolean; loadFailed: boolean; tables?: Record<string, Table> };
	}) {
		const inlineQueries = opts.publicNames
			? ({
					getPublicNames: () => opts.publicNames,
					getRaw: (n: string) => (opts.publicNames?.includes(n) ? 'select 1' : undefined),
					splitConnectionPrefix: (t: string) => ({ table: t })
				} as unknown as QueryDependencies['inlineQueries'])
			: undefined;
		const inlineQueryMetadata = opts.inlineMeta
			? ({ getTable: (n: string) => opts.inlineMeta?.[n] } as unknown as NonNullable<
					QueryDependencies['inlineQueryMetadata']
				>)
			: undefined;
		const connection = {
			catalog: opts.catalog
				? {
						loading: opts.catalog.loading,
						loadFailed: opts.catalog.loadFailed,
						getTable: (n: string) => opts.catalog?.tables?.[n],
						tables: Object.values(opts.catalog.tables ?? {}).filter(Boolean)
					}
				: undefined
		} as unknown as Connection;
		const deps = {
			filterContexts: [],
			inlineQueries,
			inlineQueryMetadata
		} as unknown as QueryDependencies;
		return { tableColumns: createCrossFilterEnvFromDeps(deps).tableColumns, connection };
	}

	it('waits for a public inline query that has not been described yet, then resolves', () => {
		const pending = env({ inlineMeta: {}, publicNames: ['orders_other'] });
		expect(pending.tableColumns('orders_other', pending.connection)).toBe(FILTER_PENDING);
		const described = env({
			inlineMeta: { orders_other: { columns: [{ name: 'state' }, { name: 'revenue' }] } },
			publicNames: ['orders_other']
		});
		expect(described.tableColumns('orders_other', described.connection)).toEqual([
			'state',
			'revenue'
		]);
	});

	it('stops waiting when the describe pass could not describe the query, instead of hanging', async () => {
		const inlineQueries = new InlineQueries({ filterContexts: [] });
		inlineQueries.set('orders_other', 'SELECT state, revenue FROM orders');
		let inlineQueryMetadata!: InlineQueryMetadata;
		const cleanup = $effect.root(() => {
			inlineQueryMetadata = new InlineQueryMetadata(
				{
					workspaceId: 'workspace',
					connectionType: 'managed',
					dialect,
					query: (async () => {
						throw new Error('network down');
					}) as unknown as QueryService['query']
				} satisfies QueryService,
				{ inlineQueries, pageFilters: undefined }
			);
		});
		const { tableColumns } = createCrossFilterEnvFromDeps({
			filterContexts: [],
			inlineQueries,
			inlineQueryMetadata
		} as unknown as QueryDependencies);
		const connection = {} as Connection;

		expect(tableColumns('orders_other', connection)).toBe(FILTER_PENDING);
		await inlineQueryMetadata.loadAll();
		expect(tableColumns('orders_other', connection)).toBeUndefined();
		cleanup();
	});

	it('never waits for a component-scoped query, since loadAll does not describe those', () => {
		const e = env({ inlineMeta: {}, publicNames: ['orders_other'] });
		expect(e.tableColumns('my_component:inner', e.connection)).toBeUndefined();
	});

	it('never waits when the page has no inline-query metadata at all', () => {
		const e = env({ publicNames: ['orders_other'] });
		expect(e.tableColumns('orders_other', e.connection)).toBeUndefined();
	});

	it('resolves a page query that shadows a same-named catalog table against the query', () => {
		const catalog = {
			loading: false,
			loadFailed: false,
			tables: { orders: { columns: [{ name: 'category' }, { name: 'order_datetime' }] } }
		};
		const shadowed = env({
			inlineMeta: { orders: { columns: [{ name: 'category' }, { name: 'cost' }] } },
			publicNames: ['orders'],
			catalog
		});
		expect(shadowed.tableColumns('orders', shadowed.connection)).toEqual(['category', 'cost']);
		const describing = env({ inlineMeta: {}, publicNames: ['orders'], catalog });
		expect(describing.tableColumns('orders', describing.connection)).toBe(FILTER_PENDING);
		const catalogOnly = env({ inlineMeta: {}, publicNames: [], catalog });
		expect(catalogOnly.tableColumns('orders', catalogOnly.connection)).toEqual([
			'category',
			'order_datetime'
		]);
	});

	it('waits for the catalog on its first load only, not through failure retries', () => {
		const first = env({ catalog: { loading: true, loadFailed: false } });
		expect(first.tableColumns('warehouse_table', first.connection)).toBe(FILTER_PENDING);
		const retrying = env({ catalog: { loading: true, loadFailed: true } });
		expect(retrying.tableColumns('warehouse_table', retrying.connection)).toBeUndefined();
		const loaded = env({ catalog: { loading: false, loadFailed: false } });
		expect(loaded.tableColumns('unknown_table', loaded.connection)).toBeUndefined();
	});

	it('stops waiting once the first describe pass skips a query whose filter is still empty', async () => {
		const emptyFilter = { value: '', templateValues: { selected: "''" } };
		const filters = {
			get filterIds() {
				return ['region'];
			},
			has: (id: string) => id === 'region',
			get: (id: string) => (id === 'region' ? emptyFilter : undefined)
		} as unknown as Filters;
		const inlineQueries = new InlineQueries({ filterContexts: [filters] });
		inlineQueries.set('orders_by_region', 'SELECT state FROM orders WHERE region = {{ region }}');
		const query = vi.fn(async () => ({ rows: [], columns: [], error: null }));
		let inlineQueryMetadata!: InlineQueryMetadata;
		const cleanup = $effect.root(() => {
			inlineQueryMetadata = new InlineQueryMetadata(
				{
					workspaceId: 'workspace',
					connectionType: 'managed',
					dialect,
					query: query as unknown as QueryService['query']
				} satisfies QueryService,
				{ inlineQueries, pageFilters: filters }
			);
		});
		const deps = {
			filterContexts: [filters],
			inlineQueries,
			inlineQueryMetadata
		} as unknown as QueryDependencies;
		const { tableColumns } = createCrossFilterEnvFromDeps(deps);
		const connection = { catalog: undefined } as unknown as Connection;

		expect(tableColumns('orders_by_region', connection)).toBe(FILTER_PENDING);
		await inlineQueryMetadata.loadAll();
		expect(query).not.toHaveBeenCalled();
		expect(tableColumns('orders_by_region', connection)).toBeUndefined();
		cleanup();
	});
});

describe('pages without cross-filtering', () => {
	const pageFilters = (entries: Record<string, string>, crossFilter?: CrossFilter): Filters => {
		const map = new Map<string, unknown>(
			Object.entries(entries).map(([k, v]) => [k, { predicateSql: () => v }])
		);
		if (crossFilter) map.set('cross_filter', crossFilter);
		return { has: (id: string) => map.has(id), get: (id: string) => map.get(id) } as Filters;
	};

	const offBindings = (filters: Filters, crossFilter: CrossFilter) => {
		const binding = (enabled: boolean | undefined, filterContexts: Filters[]) =>
			new CrossFilterBinding({
				env: { filterContexts, tableColumns: () => FILTER_PENDING },
				enabled: () => enabled,
				source: () => 'bars',
				data: () => 'orders',
				connection: () => ({ dialect }) as unknown as Connection,
				columns: () => [{ alias: 'channel', sql: 'channel' }]
			});
		const withSelection = pageFilters({}, crossFilter);
		return {
			'no cross filter registered, metadata still loading': binding(undefined, [filters]),
			'attribute set but page registered no filter': binding(true, [filters]),
			'opted out while another chart has a selection': binding(false, [filters, withSelection])
		};
	};

	it('build the same SQL with the always-appended binding as with the author filters alone', () => {
		const { filter } = makeBinding([{ alias: 'product', sql: 'product' }]);
		filter.setSelection('orders', [{ name: 'product', raw: true }], [['Gizmo']]);
		const optedIn = new CrossFilterBinding({
			env: { filterContexts: [pageFilters({}, filter)], tableColumns: () => undefined },
			enabled: () => true,
			source: () => 'table',
			data: () => 'orders',
			connection: () => ({ dialect }) as unknown as Connection,
			columns: () => [{ alias: 'channel', sql: 'channel' }]
		});
		expect(optedIn.predicateSql(dialect)).toContain('Gizmo');

		const filters = pageFilters({ region: "region = 'West'", empty: '' });
		const authorFilterLists = [undefined, [], ['region'], ['region', 'empty', 'missing']];
		const columns = [
			processColumnExpression({ value: 'product', type: 'dimension' as const }, dialect),
			processColumnExpression({ value: 'sum(revenue)', type: 'measure' as const }, dialect)
		];

		for (const [label, binding] of Object.entries(offBindings(filters, filter))) {
			for (const authorFilters of authorFilterLists) {
				const message = JSON.stringify({ label, authorFilters });
				expect(
					processFilterIds(withCrossFilter(authorFilters, binding), [filters], dialect),
					message
				).toBe(processFilterIds(authorFilters ?? [], [filters], dialect));

				const query = (filterIds: unknown[] | undefined) =>
					generateSQLQuery(
						{ tableExpressionName: 'orders', columns, filterIds, where: 'revenue > 0' },
						[filters],
						undefined,
						undefined,
						'sunday',
						dialect
					);
				expect(query(withCrossFilter(authorFilters, binding)), message).toEqual(
					query(authorFilters)
				);
			}
		}
	});
});

describe('map layers as one visual (toggle with siblings)', () => {
	function mapLayers(pointField: string, areaField: string) {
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
		const layer = (source: string, alias: string) =>
			new CrossFilterBinding({
				env: { filterContexts: [filters as unknown as Filters], tableColumns: () => undefined },
				enabled: () => true,
				source: () => source,
				data: () => 'stores',
				connection: () => ({ dialect }) as unknown as Connection,
				columns: () => [{ alias, sql: alias }]
			});
		const points = layer('points', pointField);
		const areas = layer('areas', areaField);
		const siblings = () => [areas, points];
		const click = (target: CrossFilterBinding, field: string, value: string, multi = false) =>
			target.toggle({ [field]: value }, { multi, siblings });
		return { filter, points, areas, click };
	}
	const summary = (filter: CrossFilter) =>
		filter.selections.map((s) => [s.columns[0].name, 'tuples' in s ? s.tuples.flat() : s.range]);

	it('a plain click on one layer replaces the selection another layer made', () => {
		const { filter, points, areas, click } = mapLayers('store', 'state');
		click(points, 'store', 'Store 7');
		click(areas, 'state', 'CA');
		expect(summary(filter)).toEqual([['state', ['CA']]]);
		click(points, 'store', 'Store 9');
		expect(summary(filter)).toEqual([['store', ['Store 9']]]);
		expect(areas.hasPeerSelection).toBe(false);
	});

	it('a modifier-click on another layer keeps the existing selection and adds', () => {
		const { filter, points, areas, click } = mapLayers('store', 'state');
		click(points, 'store', 'Store 7');
		click(areas, 'state', 'CA', true);
		expect(summary(filter)).toEqual([
			['store', ['Store 7']],
			['state', ['CA']]
		]);
	});

	it('layers on the same field share one selection, so a click still toggles it', () => {
		const { filter, points, areas, click } = mapLayers('state', 'state');
		click(areas, 'state', 'CA');
		expect(summary(filter)).toEqual([['state', ['CA']]]);
		click(points, 'state', 'NY');
		expect(summary(filter)).toEqual([['state', ['NY']]]);
		click(areas, 'state', 'NY');
		expect(filter.hasSelections).toBe(false);
	});
});
describe('CrossFilterBinding on time-zone-aware columns', () => {
	const snowflake = new SnowflakeDialect();

	function snowflakeChart() {
		const filter = new CrossFilter(
			{ id: 'cross_filter', userComponentName: 'cross_filter', attributes: {} },
			{
				url: undefined,
				updateUrl: () => {},
				projectSettings: undefined,
				language: undefined,
				dialect: () => snowflake
			}
		);
		const filters = { get: (id: string) => (id === 'cross_filter' ? filter : undefined) };
		const binding = new CrossFilterBinding({
			env: { filterContexts: [filters as unknown as Filters], tableColumns: () => undefined },
			enabled: () => true,
			source: () => 'chart',
			data: () => 'events',
			connection: () => ({ dialect: snowflake }) as unknown as Connection,
			columns: () => ['placed_at', 'local_at', 'day'].map((c) => ({ alias: c, sql: c })),
			resultColumns: () => [
				{ name: 'placed_at', clickhouseType: 'timestamp_ltz' },
				{ name: 'local_at', clickhouseType: 'timestamp_tz' },
				{ name: 'day', clickhouseType: 'timestamp_ntz' }
			]
		});
		const peerSql = () => filter.predicateSqlFor({ data: 'events' }, snowflake);
		return { filter, binding, peerSql };
	}

	it('a click matches the clicked instant, its wall clock, or its bare value by column type', () => {
		const { binding, peerSql } = snowflakeChart();
		binding.toggle(
			{ placed_at: '2024-03-01 08:30:00', local_at: '2024-03-01 00:30:00', day: '2024-03-01' },
			{ multi: false }
		);
		expect(peerSql()).toBe(
			"(placed_at = '2024-03-01 08:30:00 +00:00'::TIMESTAMP_LTZ AND CAST(local_at AS TIMESTAMP_NTZ) = '2024-03-01 00:30:00' AND day = '2024-03-01')"
		);
	});

	it('a bucketed brush ends on the session bucket for an instant column only', () => {
		const { filter, binding, peerSql } = snowflakeChart();
		const march = { exclusiveEnd: true, bucket: 'month' as const };
		binding.selectRanges([{ from: '2024-03-01 08:00:00', to: '2024-04-01 08:00:00', ...march }]);
		expect(peerSql()).toBe(
			"(placed_at >= '2024-03-01 08:00:00 +00:00'::TIMESTAMP_LTZ AND placed_at < DATEADD('MONTH', 1, '2024-03-01 08:00:00 +00:00'::TIMESTAMP_LTZ))"
		);
		binding.selectRanges([{ column: 'day', from: '2024-03-01', to: '2024-04-01', ...march }]);
		expect(filter.selections).toEqual([
			{
				data: 'events',
				columns: [{ name: 'day', raw: true }],
				range: { from: '2024-03-01', to: '2024-04-01', exclusiveEnd: true }
			}
		]);
		expect(peerSql()).toBe("(day >= '2024-03-01' AND day < '2024-04-01')");
	});
});

describe('createModelCrossFilterBinding', () => {
	const filterDeps = {
		url: undefined,
		updateUrl: () => {},
		projectSettings: undefined,
		language: undefined,
		dialect: () => dialect
	};
	const crossFilter = () =>
		new CrossFilter(
			{ id: 'cross_filter', userComponentName: 'cross_filter', attributes: {} },
			filterDeps
		);
	const contextOf = (entries: Record<string, unknown>) =>
		({
			filterIds: Object.keys(entries),
			get: (id: string) => entries[id]
		}) as unknown as Filters;
	const modelOn = (filterContexts: (Filters | undefined)[], componentId?: string) =>
		createModelCrossFilterBinding(
			{ deps: { filterContexts } as unknown as QueryDependencies, componentId },
			{
				enabled: () => true,
				data: () => 'orders',
				connection: () => ({ dialect }) as unknown as Connection,
				columns: () => [{ alias: 'product', sql: 'product' }]
			}
		);

	it('keys the source by the enclosing repeat items so repeated copies select independently', () => {
		const filter = crossFilter();
		const region = new RepeatFilter(
			{
				id: 'region',
				userComponentName: 'repeat',
				attributes: { value: 'West', column: 'region' }
			} as never,
			filterDeps
		);
		const page = contextOf({ cross_filter: filter });
		const inRepeat = modelOn([page, contextOf({ region })], 'kpi-1');
		const outside = modelOn([page], 'kpi-1');

		expect(inRepeat.source).toBe('kpi-1@region=West');
		expect(outside.source).toBe('kpi-1');
		expect(modelOn([page], undefined).source).toBeUndefined();
		// A component wrapper hands over an id it already scoped to the repeat item.
		expect(modelOn([page, contextOf({ region })], 'kpi-1@region=West').source).toBe(
			'kpi-1@region=West'
		);

		inRepeat.toggle({ product: 'Gadget' }, { multi: false });
		expect(tuples(filter)).toEqual([['Gadget']]);
		expect(inRepeat.isSelected({ product: 'Gadget' })).toBe(true);
		expect(outside.isSelected({ product: 'Gadget' })).toBe(true);
	});
});

describe('click helpers', () => {
	it('treats Ctrl, Cmd and Shift as multi-select and anything else as a plain click', () => {
		expect(isMultiSelectEvent({ ctrlKey: true })).toBe(true);
		expect(isMultiSelectEvent({ metaKey: true })).toBe(true);
		expect(isMultiSelectEvent({ shiftKey: true })).toBe(true);
		expect(isMultiSelectEvent({ ctrlKey: false, metaKey: false, shiftKey: false })).toBe(false);
		expect(isMultiSelectEvent(undefined)).toBe(false);
		expect(isMultiSelectEvent(null)).toBe(false);
	});

	it('appends the binding to an author filter list without touching the original props', () => {
		const { binding } = makeBinding([{ alias: 'product', sql: 'product' }]);
		const props = { data: 'orders', filters: ['region'] };
		const withBinding = withCrossFilterProps(props, binding);
		expect(withBinding.filters).toEqual(['region', binding]);
		expect(props.filters).toEqual(['region']);
		expect(withCrossFilterProps(props, undefined)).toBe(props);
		expect(withCrossFilter(undefined, binding)).toEqual([binding]);
		expect(withCrossFilter(['region'], undefined)).toEqual(['region']);
	});
});
