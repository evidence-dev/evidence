import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { Connection } from '../../connection';
import type { Filters } from '../../Filters.svelte';
import {
	ClickHouseDialect,
	SnowflakeDialect,
	PostgresDialect,
	type SqlDialect
} from '../../sql-dialect';
import { CrossFilter } from '../../cross-filter/CrossFilter.svelte';
import { CrossFilterBinding } from '../../cross-filter/cross-filter-binding.svelte';
import type { CrossFilterColumn, CrossFilterScalar } from '../../cross-filter/cross-filter-values';
import { FILTER_PENDING } from '../common/sql-options';
import { isSqlSentinelChar } from '../../interpolate-query-strings';
import { SandboxCrossFilterHost, type SandboxResultColumn } from './cross-filter-host.svelte';

/**
 * A sandboxed block asks the host for the predicate on query `orders`; a built-in chart on `data=orders`
 * gets its predicate from its own binding. Both must be the same SQL for the same page selection, so the
 * sandbox path can never filter more, less or differently than the chart next to it.
 */

const TABLE_COLUMNS: SandboxResultColumn[] = [
	{ name: 'state', clickhouseType: 'String', jsType: 'string' },
	{ name: 'product', clickhouseType: 'String', jsType: 'string' },
	{ name: 'amount', clickhouseType: 'Float64', jsType: 'number' },
	{ name: 'ts', clickhouseType: 'DateTime', jsType: 'date' }
];

function makePage(dialect: SqlDialect, blockColumns: string[]) {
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
	const env = {
		filterContexts: [filters as unknown as Filters],
		tableColumns: (table: string | undefined) =>
			table === 'orders' ? TABLE_COLUMNS.map((c) => c.name) : undefined,
		tableColumnType: (table: string | undefined, _c: Connection, column: string) =>
			table === 'orders' ? TABLE_COLUMNS.find((c) => c.name === column)?.clickhouseType : undefined
	};
	const connection = () => ({ dialect }) as unknown as Connection;
	const chart = new CrossFilterBinding({
		env,
		enabled: () => true,
		source: () => 'chart',
		data: () => 'orders',
		connection,
		columns: () => blockColumns.map((name) => ({ alias: name, sql: name })),
		resultColumns: () => TABLE_COLUMNS,
		selectColumns: () => undefined,
		peerRule: () => 'subset'
	});
	let host: SandboxCrossFilterHost;
	const block = new CrossFilterBinding({
		env,
		enabled: () => true,
		source: () => 'block',
		data: () => 'orders',
		connection,
		columns: () => blockColumns.map((name) => ({ alias: name, sql: name })),
		selectColumns: () => undefined,
		peerRule: () => 'subset',
		resultColumns: () => host.resultColumns
	});
	host = new SandboxCrossFilterHost(block, { sleep: async () => {} });
	host.noteResultColumns('orders', TABLE_COLUMNS);
	return { filter, chart, host };
}

const scalar: fc.Arbitrary<CrossFilterScalar> = fc.oneof(
	fc.string({ minLength: 1, maxLength: 12 }).filter((s) => ![...s].some(isSqlSentinelChar)),
	fc.double({ noNaN: true, noDefaultInfinity: true, min: -1e6, max: 1e6 }),
	fc
		.integer({ min: 1_500_000_000_000, max: 1_800_000_000_000 })
		.map((ms) => new Date(ms).toISOString())
);

const columnName = fc.constantFrom('state', 'product', 'amount', 'ts');
const column: fc.Arbitrary<CrossFilterColumn> = fc.record({
	name: columnName,
	raw: fc.constant(true)
});

const tupleSelection = fc
	.uniqueArray(column, { minLength: 1, maxLength: 2, selector: (c) => c.name })
	.chain((columns) =>
		fc.record({
			columns: fc.constant(columns),
			tuples: fc.array(fc.array(scalar, { minLength: columns.length, maxLength: columns.length }), {
				minLength: 1,
				maxLength: 3
			})
		})
	);

const rangeSelection = fc.record({
	column: fc.record({ name: fc.constantFrom('amount', 'ts'), raw: fc.constant(true) }),
	from: fc.oneof(
		fc.double({ noNaN: true, noDefaultInfinity: true, min: -1e6, max: 1e6 }),
		fc
			.integer({ min: 1_500_000_000_000, max: 1_800_000_000_000 })
			.map((ms) => new Date(ms).toISOString())
	),
	to: fc.oneof(
		fc.double({ noNaN: true, noDefaultInfinity: true, min: -1e6, max: 1e6 }),
		fc
			.integer({ min: 1_500_000_000_000, max: 1_800_000_000_000 })
			.map((ms) => new Date(ms).toISOString())
	),
	exclusiveEnd: fc.boolean()
});

const blockColumns = fc.uniqueArray(columnName, { minLength: 0, maxLength: 2 });

const dialects = [new ClickHouseDialect(), new SnowflakeDialect(), new PostgresDialect()];

describe('sandbox predicate parity with a built-in chart', () => {
	it('gives the block exactly the predicate a chart on the same query gets, for any selection', async () => {
		let predicates = 0;
		let skipped = 0;
		await fc.assert(
			fc.asyncProperty(
				fc.constantFrom(...dialects),
				blockColumns,
				fc.array(fc.oneof(tupleSelection, rangeSelection), { minLength: 1, maxLength: 3 }),
				async (dialect, columns, selections) => {
					const { filter, chart, host } = makePage(dialect, columns);
					for (const selection of selections) {
						if ('tuples' in selection) {
							filter.setSelection('other', selection.columns, selection.tuples);
						} else {
							filter.setRangeSelection('other', selection.column, {
								from: selection.from,
								to: selection.to,
								exclusiveEnd: selection.exclusiveEnd
							});
						}
					}
					const expected = chart.predicateSql(dialect);
					expect(expected).not.toBe(FILTER_PENDING);
					const actual = await host.predicateFor('orders', dialect);
					expect(actual).toBe(expected);
					if (expected === undefined) skipped++;
					else predicates++;
				}
			),
			{ numRuns: 300 }
		);
		// Both outcomes must occur, or the property proved nothing: a selection on the block's own
		// columns is a highlight (no predicate), any other is a WHERE clause.
		expect(predicates).toBeGreaterThan(100);
		expect(skipped).toBeGreaterThan(10);
	});
});
