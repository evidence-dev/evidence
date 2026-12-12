// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Connection } from '../../connection';
import type { Filters } from '../../Filters.svelte';
import { ClickHouseDialect } from '../../sql-dialect';
import { CrossFilter } from '../../cross-filter/CrossFilter.svelte';
import { CrossFilterBinding } from '../../cross-filter/cross-filter-binding.svelte';
import { FILTER_PENDING } from '../common/sql-options';
import { SandboxCrossFilterHost, type SandboxResultColumn } from './cross-filter-host.svelte';

const dialect = new ClickHouseDialect();

function makeHost(opts: {
	enabled?: boolean;
	columns?: string[];
	tableColumns?: (table: string | undefined) => string[] | typeof FILTER_PENDING | undefined;
	filtersItself?: (query: string, filterId: string) => boolean;
	now?: () => number;
	schedule?: (callback: () => void, ms: number) => void;
	sleep?: (ms: number) => Promise<void>;
}) {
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
	const binding: CrossFilterBinding = new CrossFilterBinding({
		env: {
			filterContexts: [filters as unknown as Filters],
			tableColumns: opts.tableColumns ?? (() => undefined)
		},
		enabled: () => opts.enabled ?? true,
		source: () => 'block',
		data: () => 'orders',
		connection: () => ({ dialect }) as unknown as Connection,
		columns: () => (opts.columns ?? []).map((name) => ({ alias: name, sql: name })),
		selectColumns: () => undefined,
		peerRule: () => 'subset',
		resultColumns: (): readonly SandboxResultColumn[] => host.resultColumns
	});
	const reports: string[] = [];
	const host: SandboxCrossFilterHost = new SandboxCrossFilterHost(binding, {
		report: (m) => reports.push(m),
		filtersItself: opts.filtersItself,
		sleep: opts.sleep,
		now: opts.now,
		schedule: opts.schedule
	});
	return { filter, binding, host, reports };
}

describe('SandboxCrossFilterHost.state', () => {
	it('is the block’s view: active, its columns, and only the selections it highlights', () => {
		const { filter, host } = makeHost({ columns: ['state'] });
		expect(host.state).toEqual({
			active: true,
			columns: ['state'],
			selections: [],
			anySelection: false
		});

		filter.setSelection('orders', [{ name: 'state', raw: true }], [['Maryland']]);
		filter.setSelection('orders', [{ name: 'channel', raw: true }], [['Online']]);
		expect(host.state.selections.map((s) => s.columns[0].name)).toEqual(['state']);
		expect(host.state.anySelection).toBe(true);

		// A selection that only filters this block still counts as one on the page.
		filter.clearSelection([{ name: 'state' }]);
		expect(host.state.selections).toEqual([]);
		expect(host.state.anySelection).toBe(true);
	});

	it('is inactive, and lists no selections, when cross-filtering is off for the block', () => {
		const { filter, host } = makeHost({ enabled: false, columns: ['state'] });
		filter.setSelection('orders', [{ name: 'state', raw: true }], [['Maryland']]);
		expect(host.state).toEqual({
			active: false,
			columns: ['state'],
			selections: [],
			anySelection: false
		});
	});
});

describe('SandboxCrossFilterHost.predicateFor', () => {
	it("applies other components' selections to the named query but not the block's own", async () => {
		const { filter, host } = makeHost({ columns: ['state'] });
		filter.setSelection('orders', [{ name: 'state', raw: true }], [['Maryland']]);
		filter.setSelection('orders', [{ name: 'channel', raw: true }], [['Online']]);

		expect(await host.predicateFor('orders', dialect)).toBe("channel = 'Online'");
	});

	it('is undefined when the block is not taking part', async () => {
		const { filter, host } = makeHost({ enabled: false });
		filter.setSelection('orders', [{ name: 'channel', raw: true }], [['Online']]);
		expect(await host.predicateFor('orders', dialect)).toBeUndefined();
	});

	it('waits while the metadata a column needs is still loading, then answers', async () => {
		let polls = 0;
		const { filter, host } = makeHost({
			tableColumns: () => (polls < 3 ? FILTER_PENDING : ['channel', 'revenue']),
			sleep: async () => {
				polls += 1;
			}
		});
		filter.setSelection('bars', [{ name: 'channel', raw: true }], [['Online']]);

		expect(await host.predicateFor('orders', dialect)).toBe("channel = 'Online'");
		expect(polls).toBe(3);
	});

	it('says once, per query and selection, when a selection narrows the page but not this query', async () => {
		const { filter, host, reports } = makeHost({
			columns: ['state'],
			tableColumns: (table) => (table === 'by_channel' ? ['channel', 'revenue'] : undefined)
		});
		filter.setSelection('orders', [{ name: 'state', raw: true }], [['Maryland']]);
		filter.setSelection('orders', [{ name: 'product', raw: true }], [['Shoes']]);

		expect(await host.predicateFor('by_channel', dialect)).toBeUndefined();
		expect(reports).toEqual([
			'Selection on "product" does not reach query "by_channel": it returns no "product" column, so its rows stay unfiltered. Aggregate in the block from a row-level query, or add {{cross_filter}} to the query.'
		]);

		await host.predicateFor('by_channel', dialect);
		expect(reports).toHaveLength(1);

		// A selection on a column the query does return reaches it, so there is nothing to say.
		filter.setSelection('orders', [{ name: 'channel', raw: true }], [['Online']]);
		expect(await host.predicateFor('by_channel', dialect)).toBe("channel = 'Online'");
		expect(reports).toHaveLength(1);
	});

	it('stays quiet for a query that reads the block filter itself', async () => {
		const { filter, host, reports } = makeHost({
			columns: ['state'],
			tableColumns: () => ['channel', 'revenue'],
			filtersItself: (query) => query === 'by_channel'
		});
		filter.setSelection('orders', [{ name: 'product', raw: true }], [['Shoes']]);
		expect(await host.predicateFor('by_channel', dialect)).toBeUndefined();
		expect(reports).toEqual([]);
	});
});

describe('SandboxCrossFilterHost.handleMessage', () => {
	it('applies a burst up to the budget, then only the latest call once the window ends', () => {
		let clock = 1000;
		const timers: Array<{ cb: () => void; ms: number }> = [];
		const { filter, host, reports } = makeHost({
			columns: ['state'],
			now: () => clock,
			schedule: (cb, ms) => timers.push({ cb, ms })
		});
		const selectedStates = () => {
			const s = filter.selections[0];
			return s && 'tuples' in s ? s.tuples.map((row) => row[0]) : [];
		};

		for (let i = 0; i < 40; i++) {
			host.handleMessage({ type: 'cross-filter-select', values: { state: `s${i}` }, multi: false });
		}
		expect(selectedStates()).toEqual(['s31']);
		expect(reports).toHaveLength(1);
		expect(reports[0]).toContain('more than 32 calls in 100 ms');
		expect(timers).toHaveLength(1);
		expect(timers[0].ms).toBe(100);

		clock += 100;
		timers[0].cb();
		expect(selectedStates()).toEqual(['s39']);

		host.handleMessage({ type: 'cross-filter-select', values: { state: 'after' }, multi: false });
		expect(selectedStates()).toEqual(['after']);
		expect(reports).toHaveLength(1);
	});

	it('drops a deferred call when the block is gone before the window ends', () => {
		let clock = 0;
		const timers: Array<{ cb: () => void; ms: number }> = [];
		const { filter, host } = makeHost({
			columns: ['state'],
			now: () => clock,
			schedule: (cb, ms) => timers.push({ cb, ms })
		});
		for (let i = 0; i < 40; i++) {
			host.handleMessage({ type: 'cross-filter-select', values: { state: `s${i}` }, multi: false });
		}
		host.dispose();
		clock = 100;
		timers[0].cb();
		const s = filter.selections[0];
		expect(s && 'tuples' in s ? s.tuples : []).toEqual([['s31']]);
		host.handleMessage({ type: 'cross-filter-select', values: { state: 'late' }, multi: false });
		expect(
			filter.selections[0] && 'tuples' in filter.selections[0] ? filter.selections[0].tuples : []
		).toEqual([['s31']]);
	});

	it('does not count a window that has passed against the next gesture', () => {
		let clock = 0;
		const { filter, host, reports } = makeHost({ columns: ['state'], now: () => clock });
		for (let i = 0; i < 32; i++) {
			host.handleMessage({ type: 'cross-filter-select', values: { state: 'a' }, multi: false });
		}
		clock = 150;
		host.handleMessage({ type: 'cross-filter-select', values: { state: 'b' }, multi: false });
		const s = filter.selections[0];
		expect(s && 'tuples' in s ? s.tuples : []).toEqual([['b']]);
		expect(reports).toEqual([]);
	});

	const tuples = (filter: CrossFilter) => {
		const s = filter.selections[0];
		return s && 'tuples' in s ? s.tuples : [];
	};

	it('selects on the block’s columns from whatever keys the author passed, replacing or toggling', () => {
		const { filter, host, reports } = makeHost({ columns: ['state'] });
		expect(
			host.handleMessage({
				type: 'cross-filter-select',
				values: { state: 'Maryland', revenue: 10 },
				multi: false
			})
		).toBe(true);
		expect(tuples(filter)).toEqual([['Maryland']]);

		host.handleMessage({ type: 'cross-filter-select', values: { state: 'Ohio' }, multi: true });
		expect(tuples(filter)).toEqual([['Maryland'], ['Ohio']]);

		host.handleMessage({ type: 'cross-filter-select', values: { state: 'Ohio' }, multi: false });
		expect(tuples(filter)).toEqual([['Ohio']]);

		expect(host.handleMessage({ type: 'cross-filter-clear' })).toBe(true);
		expect(filter.selections).toEqual([]);
		expect(reports).toEqual([]);
	});

	it('reads a selected value by the type of the query column the block ran, once it knows it', () => {
		const { filter, host } = makeHost({ columns: ['label'] });
		const iso = '2024-03-01T00:00:00Z';
		host.handleMessage({ type: 'cross-filter-select', values: { label: iso }, multi: false });
		expect(tuples(filter)).toEqual([['2024-03-01']]);

		host.noteResultColumns('a', [{ name: 'label', clickhouseType: 'String', jsType: 'string' }]);
		host.handleMessage({ type: 'cross-filter-select', values: { label: iso }, multi: false });
		expect(tuples(filter)).toEqual([[iso]]);

		const before = host.resultColumns;
		host.noteResultColumns('a', [{ name: 'label', clickhouseType: 'String', jsType: 'string' }]);
		expect(host.resultColumns).toBe(before);
		host.noteResultColumns('b', [{ name: 'n', clickhouseType: 'UInt64', jsType: 'number' }]);
		expect(host.resultColumns.map((c) => c.name)).toEqual(['label', 'n']);
		expect(host.resultColumnsOf('b')?.map((c) => c.name)).toEqual(['n']);
	});

	it('keeps the first type a name was seen with when another query disagrees, and says so once', () => {
		const { filter, host, reports } = makeHost({ columns: ['label'] });
		const iso = '2024-03-01T00:00:00Z';
		host.noteResultColumns('texts', [
			{ name: 'label', clickhouseType: 'String', jsType: 'string' }
		]);
		host.noteResultColumns('times', [
			{ name: 'label', clickhouseType: 'DateTime', jsType: 'date' }
		]);
		host.noteResultColumns('times', [
			{ name: 'label', clickhouseType: 'DateTime', jsType: 'date' }
		]);
		expect(reports).toEqual([
			'Column "label" is String in query "texts" and DateTime in query "times"; a selection on it is read as String. Alias one of them so each name has one type.'
		]);
		host.handleMessage({ type: 'cross-filter-select', values: { label: iso }, multi: false });
		expect(tuples(filter)).toEqual([[iso]]);

		// The same query returning the name with a new type is a re-run, not a conflict.
		host.noteResultColumns('texts', [
			{ name: 'label', clickhouseType: 'DateTime', jsType: 'date' }
		]);
		expect(reports).toHaveLength(1);
	});

	it('selects a range on one of the block’s columns', () => {
		const { filter, host } = makeHost({ columns: ['day'] });
		host.handleMessage({
			type: 'cross-filter-range',
			column: 'day',
			from: '2024-01-01',
			to: '2024-01-31',
			exclusiveEnd: false
		});
		const [selection] = filter.selections;
		expect(selection && 'range' in selection ? selection.range : undefined).toMatchObject({
			from: '2024-01-01',
			to: '2024-01-31'
		});
	});

	it('explains, instead of selecting, when the tag declares no columns or the values miss them', () => {
		const silent = makeHost({});
		silent.host.handleMessage({ type: 'cross-filter-select', values: { state: 'Ohio' } });
		expect(silent.filter.selections).toEqual([]);
		expect(silent.reports[0]).toContain('cross_filter_columns');

		const off = makeHost({ enabled: false, columns: ['state'] });
		off.host.handleMessage({ type: 'cross-filter-range', column: 'state', from: 'A', to: 'B' });
		expect(off.reports[0]).toContain('cross_filter=true');

		const { filter, host, reports } = makeHost({ columns: ['state'] });
		host.handleMessage({ type: 'cross-filter-select', values: { region: 'East' } });
		host.handleMessage({ type: 'cross-filter-range', column: 'region', from: 'A', to: 'B' });
		expect(filter.selections).toEqual([]);
		expect(reports).toHaveLength(2);
		expect(reports[0]).toContain('region');
		expect(reports[1]).toContain('"region" is not in cross_filter_columns');
	});

	it('refuses a value carrying a templating sentinel, as the deep link does', () => {
		const { filter, host, reports } = makeHost({ columns: ['state', 'day'] });
		host.handleMessage({ type: 'cross-filter-select', values: { state: 'Ohio\u0000', other: 1 } });
		host.handleMessage({
			type: 'cross-filter-range',
			column: 'day',
			from: '2024-01-01',
			to: '2024\uE001-01-31'
		});
		expect(filter.selections).toEqual([]);
		expect(reports).toHaveLength(2);
		expect(reports[0]).toContain(
			'evidence.crossFilter.select(…): a value contains a reserved character'
		);
		expect(reports[1]).toContain(
			'evidence.crossFilter.selectRange(…): a value contains a reserved character'
		);

		host.handleMessage({ type: 'cross-filter-select', values: { state: 'Ohio', other: '\u0000' } });
		expect(tuples(filter)).toEqual([['Ohio']]);
		expect(reports).toHaveLength(2);
	});

	it('refuses a selection on a column no query on the page returns, once a consumer has said what it has', async () => {
		const { filter, host, reports } = makeHost({
			columns: ['state', 'nope'],
			tableColumns: () => ['state', 'channel']
		});
		// Nothing has asked yet: the block cannot be told, so the selection goes through.
		host.handleMessage({ type: 'cross-filter-select', values: { nope: 'x' }, multi: false });
		expect(filter.selections).toHaveLength(1);
		filter.clearAll();

		// A chart on `orders` queried; the filter now knows which columns the page can resolve.
		filter.predicateSqlFor(
			{ data: 'orders', tableColumns: ['state', 'channel'], key: {} },
			dialect
		);
		host.handleMessage({ type: 'cross-filter-select', values: { nope: 'x' }, multi: false });
		host.handleMessage({ type: 'cross-filter-range', column: 'nope', from: 'a', to: 'b' });
		expect(filter.selections).toEqual([]);
		expect(reports).toHaveLength(2);
		expect(reports[0]).toContain('no query on this page returns "nope"');
		expect(reports[1]).toContain('selectRange');

		// A column a consumer resolves through its own SELECT list counts too.
		host.handleMessage({ type: 'cross-filter-select', values: { state: 'Ohio' }, multi: false });
		expect(filter.selections).toHaveLength(1);
		filter.clearAll();

		// While some consumer is still waiting for metadata, the answer is not knowable: let it through.
		filter.predicateSqlFor({ data: 'other', tableColumns: FILTER_PENDING, key: {} }, dialect);
		host.handleMessage({ type: 'cross-filter-select', values: { nope: 'x' }, multi: false });
		expect(filter.selections).toHaveLength(1);
		expect(reports).toHaveLength(2);

		// Case-folding warehouses report upper-cased names; the author's spelling still resolves.
		const folded = makeHost({ columns: ['state'] });
		folded.filter.predicateSqlFor({ data: 'orders', tableColumns: ['STATE'], key: {} }, dialect);
		folded.host.handleMessage({
			type: 'cross-filter-select',
			values: { state: 'Ohio' },
			multi: false
		});
		expect(folded.filter.selections).toHaveLength(1);
		expect(folded.reports).toEqual([]);
	});

	it('ignores malformed messages and leaves other message types to the caller', () => {
		const { filter, host } = makeHost({ columns: ['state'] });
		expect(host.handleMessage({ type: 'cross-filter-select', values: { state: {} } })).toBe(true);
		expect(filter.selections).toEqual([]);
		expect(host.handleMessage({ type: 'query', name: 'orders' })).toBe(false);
	});
});
