import { describe, expect, it, vi } from 'vitest';
import type { SandboxHost } from './runtime-bootstrap';
import { createCrossFilterSdk, isSelectedBy } from './cross-filter-sdk';
import type { SandboxCrossFilterState } from './cross-filter-protocol';
import type { CrossFilterSelection } from '../../cross-filter/cross-filter-values';

function makeHost(): { host: SandboxHost; posts: Record<string, unknown>[] } {
	const posts: Record<string, unknown>[] = [];
	const host = {
		post: (m: Record<string, unknown>) => posts.push(m),
		postLog: vi.fn(),
		request: vi.fn()
	} as unknown as SandboxHost;
	return { host, posts };
}

const stateSelection: CrossFilterSelection = {
	columns: [{ name: 'state' }],
	tuples: [['Maryland'], ['Ohio']]
};
const active = (
	selections: CrossFilterSelection[] = [],
	anySelection = selections.length > 0
): SandboxCrossFilterState => ({
	active: true,
	columns: ['state'],
	selections,
	anySelection
});

describe('isSelectedBy', () => {
	it('is false with no selection, so nothing fades', () => {
		expect(isSelectedBy({ state: 'Maryland' }, [])).toBe(false);
	});

	it('matches tuples after the same normalisation the page applies', () => {
		expect(isSelectedBy({ state: 'Maryland' }, [stateSelection])).toBe(true);
		expect(isSelectedBy({ state: 'Texas' }, [stateSelection])).toBe(false);
		const numeric: CrossFilterSelection = { columns: [{ name: 'year' }], tuples: [[2024]] };
		expect(isSelectedBy({ year: 2024 }, [numeric])).toBe(true);
		expect(isSelectedBy({ year: BigInt(2024) }, [numeric])).toBe(true);
		const when: CrossFilterSelection = {
			columns: [{ name: 'day' }],
			tuples: [['2024-01-01']]
		};
		expect(isSelectedBy({ day: new Date('2024-01-01T00:00:00Z') }, [when])).toBe(true);
	});

	it('matches a timestamp-looking string both as text and as a date, since the iframe has no column types', () => {
		const iso = '2024-01-01T00:00:00Z';
		const asText: CrossFilterSelection = { columns: [{ name: 'stamp' }], tuples: [[iso]] };
		const asDate: CrossFilterSelection = { columns: [{ name: 'stamp' }], tuples: [['2024-01-01']] };
		expect(isSelectedBy({ stamp: iso }, [asText])).toBe(true);
		expect(isSelectedBy({ stamp: iso }, [asDate])).toBe(true);
		expect(isSelectedBy({ stamp: '2024-01-02T00:00:00Z' }, [asText])).toBe(false);
		const textRange: CrossFilterSelection = {
			columns: [{ name: 'stamp' }],
			range: { from: '2024-01-01T00:00:00Z', to: '2024-01-31T00:00:00Z' }
		};
		expect(isSelectedBy({ stamp: '2024-01-15T00:00:00Z' }, [textRange])).toBe(true);
	});

	it('requires every selection to match, including ranges', () => {
		const range: CrossFilterSelection = {
			columns: [{ name: 'day' }],
			range: { from: '2024-01-01', to: '2024-01-31' }
		};
		expect(isSelectedBy({ state: 'Ohio', day: '2024-01-15' }, [stateSelection, range])).toBe(true);
		expect(isSelectedBy({ state: 'Ohio', day: '2024-02-15' }, [stateSelection, range])).toBe(false);
		expect(isSelectedBy({ state: 'Ohio' }, [stateSelection, range])).toBe(false);
	});

	it('treats a multi-column selection as one tuple, not a cross product', () => {
		const pair: CrossFilterSelection = {
			columns: [{ name: 'month' }, { name: 'region' }],
			tuples: [
				['Jan', 'A'],
				['Feb', 'B']
			]
		};
		expect(isSelectedBy({ month: 'Jan', region: 'A' }, [pair])).toBe(true);
		expect(isSelectedBy({ month: 'Jan', region: 'B' }, [pair])).toBe(false);
	});

	it('matches a wide selection of timestamp-looking strings without expanding every reading combination', () => {
		const width = 24;
		const columns = Array.from({ length: width }, (_, i) => ({ name: `t${i}` }));
		const iso = (i: number) => `2024-01-${String(i + 1).padStart(2, '0')}T00:00:00Z`;
		const day = (i: number) => `2024-01-${String(i + 1).padStart(2, '0')}`;
		const values = Object.fromEntries(columns.map((c, i) => [c.name, iso(i)]));
		const mixed: CrossFilterSelection = {
			columns,
			tuples: [columns.map((_, i) => (i % 2 ? iso(i) : day(i)))]
		};
		const miss: CrossFilterSelection = {
			columns,
			tuples: [columns.map((_, i) => (i === width - 1 ? '2024-02-01' : day(i)))]
		};
		const started = performance.now();
		expect(isSelectedBy(values, [mixed])).toBe(true);
		expect(isSelectedBy(values, [miss])).toBe(false);
		expect(performance.now() - started).toBeLessThan(200);
	});
});

describe('createCrossFilterSdk', () => {
	it('select keeps only the block\u2019s columns so a whole feature can be passed', () => {
		const { host, posts } = makeHost();
		const { crossFilter } = createCrossFilterSdk(host, active());
		crossFilter.select({ state: 'Maryland', sales: 10, geometry: { type: 'Point' } });
		expect(posts).toEqual([
			{ type: 'cross-filter-select', values: { state: 'Maryland' }, multi: false }
		]);
		crossFilter.select({ state: 'Ohio' }, { multi: true });
		expect(posts[1]).toEqual({
			type: 'cross-filter-select',
			values: { state: 'Ohio' },
			multi: true
		});
	});

	it('select without cross_filter_columns forwards scalar keys and explains when nothing is left', () => {
		const { host, posts } = makeHost();
		const { crossFilter } = createCrossFilterSdk(host, {
			active: true,
			columns: [],
			selections: [],
			anySelection: false
		});
		crossFilter.select({ a: 1, nested: { b: 2 } });
		expect(posts).toEqual([{ type: 'cross-filter-select', values: { a: 1 }, multi: false }]);
		expect(() => crossFilter.select({ nested: { b: 2 } })).toThrow(/cross_filter_columns/);
	});

	it('select names the missing columns when none are in the values', () => {
		const { host } = makeHost();
		const { crossFilter } = createCrossFilterSdk(host, active());
		expect(() => crossFilter.select({ region: 'EU' })).toThrow(/"state"/);
		expect(() => crossFilter.select('Maryland' as unknown as Record<string, unknown>)).toThrow(
			/must be an object/
		);
	});

	it('selectRange and clear post fire-and-forget messages', () => {
		const { host, posts } = makeHost();
		const { crossFilter } = createCrossFilterSdk(host, active());
		crossFilter.selectRange('day', '2024-01-01', '2024-02-01', { exclusiveEnd: true });
		crossFilter.clear();
		expect(posts).toEqual([
			{
				type: 'cross-filter-range',
				column: 'day',
				from: '2024-01-01',
				to: '2024-02-01',
				exclusiveEnd: true
			},
			{ type: 'cross-filter-clear' }
		]);
		expect(() => crossFilter.selectRange('day', null, 1)).toThrow(/both be set/);
		expect(() => crossFilter.selectRange('', 1, 2)).toThrow(/non-empty string/);
	});

	it('applyState notifies subscribers only when something changed', () => {
		const { host } = makeHost();
		const { crossFilter, applyState } = createCrossFilterSdk(host, undefined);
		const seen: boolean[] = [];
		const unsubscribe = crossFilter.subscribe((cf) => seen.push(cf.isDimmed({ state: 'Texas' })));

		expect(crossFilter.active).toBe(false);
		expect(applyState(active())).toBe(true);
		expect(applyState(active())).toBe(false);
		// A selection elsewhere on the page changes what the block can tell, even with nothing to highlight.
		expect(applyState(active([], true))).toBe(true);
		expect(crossFilter.anySelection).toBe(true);
		expect(crossFilter.isDimmed({ state: 'Texas' })).toBe(false);
		expect(applyState(active([stateSelection]))).toBe(true);
		expect(crossFilter.isDimmed({ state: 'Texas' })).toBe(true);
		expect(crossFilter.isDimmed({ state: 'Ohio' })).toBe(false);
		expect(applyState({ ...active([stateSelection]), columns: ['state', 'year'] })).toBe(true);
		expect(seen).toEqual([false, false, true, true]);
		expect(crossFilter.columns).toEqual(['state', 'year']);
		expect(crossFilter.isSelected({ state: 'Ohio' })).toBe(true);
		expect(crossFilter.selections).toEqual([stateSelection]);

		unsubscribe();
		expect(applyState(undefined)).toBe(true);
		expect(seen).toHaveLength(4);
		expect(crossFilter.active).toBe(false);
	});

	it('exposes copies so author code cannot mutate the pushed state', () => {
		const { host } = makeHost();
		const range: CrossFilterSelection = {
			columns: [{ name: 'day' }],
			range: { from: '2024-01-01', to: '2024-01-31' }
		};
		const { crossFilter } = createCrossFilterSdk(host, active([stateSelection, range]));
		crossFilter.columns.push('other');
		crossFilter.selections.pop();
		const [tuples, span] = crossFilter.selections;
		tuples.columns.reverse();
		(tuples as { tuples: unknown[][] }).tuples[0][0] = 'Texas';
		(span as { range: { to: string } }).range.to = '2030-01-01';
		expect(crossFilter.columns).toEqual(['state']);
		expect(crossFilter.selections).toEqual([stateSelection, range]);
		expect(crossFilter.isSelected({ state: 'Maryland', day: '2024-01-15' })).toBe(true);
		expect(crossFilter.isSelected({ state: 'Texas', day: '2025-06-01' })).toBe(false);
	});
});
