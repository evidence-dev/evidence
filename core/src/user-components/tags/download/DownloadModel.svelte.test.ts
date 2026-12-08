// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClickHouseDialect } from '../../../sql-dialect';
import { Filters } from '../../../Filters.svelte';
import { CrossFilter } from '../../../cross-filter/CrossFilter.svelte';
import type { Connection } from '../../../connection';
import { queryClickHouse } from '../../../test-utils/ch-parse';
import { generateSQLQuery } from '../../common/sql-options';
import { DownloadModel } from './DownloadModel.svelte';

const dialect = new ClickHouseDialect();
// Seeded by ch-parse: ('Shoes', 'East', …), ('Home', 'West', …).
const TABLE = 'demo.daily_orders';
const COLUMNS = [
	'category',
	'region',
	'date',
	'total_sales',
	'transactions',
	'total',
	'unit_price'
];
const westOnly = [{ data: TABLE, columns: [{ name: 'region', raw: true }], tuples: [['West']] }];

type Catalog = {
	loading: boolean;
	loadFailed: boolean;
	tables: { name: string; columns: { name: string }[] }[];
};

function setup(opts: {
	attributes?: Record<string, unknown>;
	crossFilter?: { pageWide?: boolean; selections?: unknown };
	catalog?: Catalog;
}) {
	const url = opts.crossFilter?.selections
		? `https://x.test/p?cross_filter=${encodeURIComponent(JSON.stringify(opts.crossFilter.selections))}`
		: 'https://x.test/p';
	const pageFilters = new Filters({
		url: () => new URL(url),
		updateUrl: undefined,
		projectSettings: undefined,
		language: undefined,
		dialect: () => dialect
	});
	if (opts.crossFilter) {
		pageFilters.create(
			{
				id: 'cross_filter',
				userComponentName: 'cross_filter',
				attributes: { page_wide: opts.crossFilter.pageWide }
			},
			CrossFilter
		);
	}
	const query = vi.fn(async (sql: string) => ({
		rows: queryClickHouse(sql)
			.trim()
			.split('\n')
			.filter(Boolean)
			.map((line) => Object.fromEntries(line.split('\t').map((v, i) => [COLUMNS[i], v]))),
		columns: [],
		error: null
	}));
	const catalog = opts.catalog;
	const connection = {
		id: 'default',
		type: 'managed',
		dialect,
		query,
		catalog: catalog && {
			get loading() {
				return catalog.loading;
			},
			get loadFailed() {
				return catalog.loadFailed;
			},
			get tables() {
				return catalog.tables;
			},
			getTable: (name: string) => catalog.tables.find((t) => t.name === name)
		}
	} as unknown as Connection;
	let model!: DownloadModel;
	cleanups.push(
		$effect.root(() => {
			model = new DownloadModel({
				attributes: { data: TABLE, ...opts.attributes } as unknown as ConstructorParameters<
					typeof DownloadModel
				>[0]['attributes'],
				validationErrors: [],
				parent: null,
				deps: {
					connection,
					filterContexts: [undefined, pageFilters],
					inlineQueries: undefined,
					projectSettings: undefined,
					defaultRefreshInterval: undefined,
					isQueryEngineV3: () => false
				}
			});
		})
	);
	return { model, query };
}

const regions = async (model: DownloadModel) =>
	(await model.fetchData()).rows.map((row) => String(row.region)).sort();

const cleanups: (() => void)[] = [];
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	vi.useRealTimers();
});

describe('download and cross-filtering', () => {
	it('exports every row on a page without cross-filtering, with the SQL it always built', async () => {
		const { model, query } = setup({});
		expect(await regions(model)).toEqual(['East', 'West']);
		const before = generateSQLQuery(
			{ tableExpressionName: TABLE, columns: [], filterIds: [], limit: 2000 },
			[],
			undefined,
			undefined,
			'sunday',
			dialect
		).sql;
		expect(query.mock.calls[0][0]).toBe(before);
	});

	it('exports only the selected rows when the page cross-filters', async () => {
		const { model } = setup({ crossFilter: { pageWide: true, selections: westOnly } });
		expect(await regions(model)).toEqual(['West']);
	});

	it('follows its own cross_filter attribute: opted in on a component-level page, opted out on a page-wide one', async () => {
		const optedIn = setup({
			attributes: { cross_filter: true },
			crossFilter: { selections: westOnly }
		});
		expect(await regions(optedIn.model)).toEqual(['West']);

		const notOptedIn = setup({ crossFilter: { selections: westOnly } });
		expect(await regions(notOptedIn.model)).toEqual(['East', 'West']);

		const optedOut = setup({
			attributes: { cross_filter: false },
			crossFilter: { pageWide: true, selections: westOnly }
		});
		expect(await regions(optedOut.model)).toEqual(['East', 'West']);
	});

	it('skips a selection on a field its table does not have, like the components on screen', async () => {
		const { model } = setup({
			crossFilter: {
				pageWide: true,
				selections: [
					{ data: 'returns', columns: [{ name: 'reason', raw: true }], tuples: [['Late']] }
				]
			},
			catalog: {
				loading: false,
				loadFailed: false,
				tables: [{ name: TABLE, columns: COLUMNS.map((name) => ({ name })) }]
			}
		});
		expect(await regions(model)).toEqual(['East', 'West']);
	});

	it('waits for the catalog instead of exporting unfiltered, then exports the selection', async () => {
		vi.useFakeTimers();
		const catalog: Catalog = { loading: true, loadFailed: false, tables: [] };
		const { model, query } = setup({
			crossFilter: {
				pageWide: true,
				selections: [
					{ data: 'orders_chart', columns: [{ name: 'region', raw: true }], tuples: [['West']] }
				]
			},
			catalog
		});
		const exported = regions(model);
		await vi.advanceTimersByTimeAsync(2_000);
		expect(query).not.toHaveBeenCalled();

		catalog.tables = [{ name: TABLE, columns: COLUMNS.map((name) => ({ name })) }];
		catalog.loading = false;
		await vi.advanceTimersByTimeAsync(200);
		expect(await exported).toEqual(['West']);
	});

	it('gives up with an error rather than hanging or exporting unfiltered when metadata never arrives', async () => {
		vi.useFakeTimers();
		const { model, query } = setup({
			crossFilter: {
				pageWide: true,
				selections: [
					{ data: 'orders_chart', columns: [{ name: 'region', raw: true }], tuples: [['West']] }
				]
			},
			catalog: { loading: true, loadFailed: false, tables: [] }
		});
		const outcome = model.fetchData().then(
			() => 'exported',
			(error: Error) => error.message
		);
		await vi.advanceTimersByTimeAsync(31_000);
		expect(await outcome).toMatch(/still loading/);
		expect(query).not.toHaveBeenCalled();
	});
});
