// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'svelte-sonner';
import { CrossFilter } from './CrossFilter.svelte';
import {
	capSelections,
	MAX_CROSS_FILTER_VALUES,
	selectionValueCount,
	type CrossFilterSelection
} from './cross-filter-values';
import { ClickHouseDialect } from '../sql-dialect';

vi.mock('svelte-sonner', () => ({ toast: { info: vi.fn() } }));

const region = [{ name: 'region', raw: true }];
const monthProduct = [{ name: 'month' }, { name: 'product' }];
const regions = (n: number, from = 0) =>
	Array.from({ length: n }, (_, i) => [`r${String(from + i).padStart(4, '0')}`]);

function makeFilter(url?: string) {
	const writes: URL[] = [];
	const filter = new CrossFilter(
		{ id: 'cross_filter', userComponentName: 'cross_filter', attributes: {} },
		{
			url: () => new URL(url ?? 'https://x.test/page'),
			updateUrl: (u) => writes.push(u),
			projectSettings: undefined,
			language: undefined,
			dialect: () => new ClickHouseDialect()
		}
	);
	return { filter, writes };
}

const urlValues = (url: URL) => {
	const raw = url.searchParams.get('cross_filter');
	const parsed = raw ? (JSON.parse(raw) as CrossFilterSelection[]) : [];
	return parsed.reduce((n, s) => n + selectionValueCount(s), 0);
};

const totalValues = (filter: CrossFilter) =>
	filter.selections.reduce((n, s) => n + selectionValueCount(s), 0);

beforeEach(() => {
	vi.useFakeTimers();
	vi.mocked(toast.info).mockClear();
});
afterEach(() => vi.useRealTimers());

describe('capSelections', () => {
	it('counts one value per field of each tuple and one per range', () => {
		expect(selectionValueCount({ columns: region, tuples: regions(3) })).toBe(3);
		expect(
			selectionValueCount({
				columns: monthProduct,
				tuples: [
					['Jan', 'A'],
					['Feb', 'B']
				]
			})
		).toBe(4);
		expect(selectionValueCount({ columns: region, range: { from: 1, to: 9 } })).toBe(1);
	});

	it('keeps earlier selections whole and trims the one that crosses the limit', () => {
		const range: CrossFilterSelection = { columns: [{ name: 'x' }], range: { from: 1, to: 2 } };
		const { selections, truncated } = capSelections(
			[range, { columns: region, tuples: regions(10) }],
			6
		);
		expect(truncated).toBe(true);
		expect(selections).toEqual([range, { columns: region, tuples: regions(5) }]);
	});

	it('drops a multi-field tuple that would only partly fit, never splitting it', () => {
		const { selections, truncated } = capSelections(
			[
				{
					columns: monthProduct,
					tuples: [
						['Jan', 'A'],
						['Feb', 'B'],
						['Mar', 'C']
					]
				}
			],
			5
		);
		expect(truncated).toBe(true);
		expect(selections).toEqual([
			{
				columns: monthProduct,
				tuples: [
					['Jan', 'A'],
					['Feb', 'B']
				]
			}
		]);
	});

	it('leaves selections within the limit untouched', () => {
		const input: CrossFilterSelection[] = [{ columns: region, tuples: regions(1000) }];
		const { selections, truncated } = capSelections(input);
		expect(truncated).toBe(false);
		expect(selections[0]).toBe(input[0]);
	});
});

describe('CrossFilter selection limit', () => {
	it('truncates a deep link past the limit, filters on the kept values, and shows a notice', async () => {
		const deepLink = JSON.stringify([{ columns: region, tuples: regions(3000) }]);
		const { filter } = makeFilter(
			`https://x.test/page?cross_filter=${encodeURIComponent(deepLink)}`
		);
		expect(totalValues(filter)).toBe(MAX_CROSS_FILTER_VALUES);
		const sql = filter.predicateSqlFor({ acceptRawAliases: true }) as string;
		expect(sql.match(/'r\d{4}'/g)).toHaveLength(MAX_CROSS_FILTER_VALUES);
		expect(sql).toContain("'r0999'");
		expect(sql).not.toContain("'r1000'");

		vi.runAllTimers();
		await vi.dynamicImportSettled();
		expect(toast.info).toHaveBeenCalledWith('Selections are limited to 1,000 values', {
			id: 'cross-filter-selection-limit'
		});
	});

	it('does not notify for a deep link within the limit', async () => {
		const deepLink = JSON.stringify([{ columns: region, tuples: regions(1000) }]);
		makeFilter(`https://x.test/page?cross_filter=${encodeURIComponent(deepLink)}`);
		vi.runAllTimers();
		await vi.dynamicImportSettled();
		expect(toast.info).not.toHaveBeenCalled();
	});

	it('ignores a multi-select add once the group is full, keeping the selection and URL', async () => {
		const { filter, writes } = makeFilter();
		filter.setSelection(undefined, region, regions(MAX_CROSS_FILTER_VALUES));
		const before = filter.selections;
		writes.length = 0;

		filter.toggleTuple(undefined, region, ['extra'], { multi: true });

		expect(filter.selections).toEqual(before);
		expect(filter.isTupleSelected(region, ['extra'])).toBe(false);
		expect(writes).toHaveLength(0);
		vi.runAllTimers();
		await vi.dynamicImportSettled();
		expect(toast.info).toHaveBeenCalledTimes(1);
	});

	it('counts every selection in the group toward one limit', () => {
		const { filter, writes } = makeFilter();
		filter.setSelection(undefined, [{ name: 'state', raw: true }], regions(900));
		filter.setSelection(undefined, region, regions(500));

		expect(totalValues(filter)).toBe(MAX_CROSS_FILTER_VALUES);
		expect(filter.tupleSelectionFor(region)?.tuples).toEqual(regions(100));
		expect(urlValues(writes.at(-1)!)).toBe(MAX_CROSS_FILTER_VALUES);
	});

	it('still allows plain clicks and removals at the limit', async () => {
		const { filter } = makeFilter();
		filter.setSelection(undefined, region, regions(MAX_CROSS_FILTER_VALUES));
		filter.toggleTuple(undefined, region, ['r0000'], { multi: true });
		expect(totalValues(filter)).toBe(MAX_CROSS_FILTER_VALUES - 1);
		filter.toggleTuple(undefined, region, ['solo'], { multi: false });
		expect(filter.selections).toEqual([{ columns: region, tuples: [['solo']] }]);
		vi.runAllTimers();
		await vi.dynamicImportSettled();
		expect(toast.info).not.toHaveBeenCalled();
	});

	it('truncates script-set selections rather than rejecting them', () => {
		const { filter, writes } = makeFilter();
		expect(filter.setFromScript([{ columns: region, tuples: regions(1500) }])).toBeUndefined();
		expect(totalValues(filter)).toBe(MAX_CROSS_FILTER_VALUES);
		expect(urlValues(writes.at(-1)!)).toBe(MAX_CROSS_FILTER_VALUES);
	});

	it('never writes more than the limit to the URL, whatever the in-memory value', () => {
		const { filter, writes } = makeFilter();
		filter.value = [{ columns: region, tuples: regions(2000) }];
		expect(urlValues(writes.at(-1)!)).toBe(MAX_CROSS_FILTER_VALUES);
	});
});
