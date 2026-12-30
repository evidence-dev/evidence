import { describe, expect, it } from 'vitest';
import { frozenRowsAt, planFrozenRows } from './table-frozen-rows';
import { RowOffsets } from './table-row-offsets';

const HEIGHT = 20;
const VIEW = 200;

const total = { render_type: 'row_total', __dimKey: '[[GROUPED]]|~|[[GROUPED]]|~|[[GROUPED]]' };
const subtotal = (...group: string[]) => ({
	render_type: 'row_subtotal',
	__dimKey: [...group, '[[GROUPED]]', '[[GROUPED]]'].slice(0, 3).join('|~|')
});
const data = (...values: string[]) => ({ render_type: 'cell_data', __dimKey: values.join('|~|') });

type Rows = Parameters<typeof planFrozenRows>[0];
type Options = Partial<Parameters<typeof planFrozenRows>[1]>;

/** Rows that stay in view after scrolling so that row `first` is the topmost one. */
function heldAt(rows: Rows, first: number, options: Options = {}, viewHeight = VIEW) {
	const plan = planFrozenRows(rows, {
		totals: true,
		subtotals: true,
		subtotalEdge: 'top',
		...options
	});
	return frozenRowsAt(plan, new RowOffsets(rows.length, HEIGHT), first * HEIGHT, viewHeight);
}

/** Two regions with two cities of 20 rows each; subtotals above or below their rows. */
function nested(edge: 'top' | 'bottom') {
	const rows: { render_type: string; __dimKey: string }[] = [];
	for (const region of ['East', 'West']) {
		const cities = ['A', 'B'].flatMap((city) => {
			const own = Array.from({ length: 20 }, (_, i) => data(region, city, String(i)));
			return edge === 'top' ? [subtotal(region, city), ...own] : [...own, subtotal(region, city)];
		});
		rows.push(...(edge === 'top' ? [subtotal(region), ...cities] : [...cities, subtotal(region)]));
	}
	return rows;
}

describe('frozen grand totals', () => {
	const body = Array.from({ length: 50 }, (_, i) => data(String(i)));

	it('holds a total at the bottom wherever the table is scrolled', () => {
		const rows = [...body, total];
		for (const first of [0, 20, 41]) {
			const frozen = heldAt(rows, first);
			expect(frozen.held).toEqual([50]);
			expect(frozen.stick(50)).toMatchObject({ edge: 'bottom', offset: 0 });
			expect(frozen.bottomHeight).toBe(HEIGHT);
		}
	});

	it('holds a total at the top', () => {
		const frozen = heldAt([total, ...body], 20);
		expect(frozen.held).toEqual([0]);
		expect(frozen.stick(0)).toMatchObject({ edge: 'top', offset: 0 });
		expect(frozen.topHeight).toBe(HEIGHT);
	});

	it('lets the total scroll away when it is not frozen', () => {
		expect(heldAt([...body, total], 20, { totals: false }).held).toEqual([]);
	});

	it('counts a table of nothing but totals once', () => {
		expect(heldAt([total], 0).held).toEqual([0]);
	});
});

describe('frozen subtotals', () => {
	it('stacks the subtotals of the group in view at the top, outer group first', () => {
		const rows = nested('top');
		// Rows: 0 East, 1 East A, 2-21 its rows, 22 East B, 23-42 its rows, 43 West, ...
		const frozen = heldAt(rows, 10);
		expect(frozen.held).toEqual([0, 1]);
		expect(frozen.stick(0)).toMatchObject({ edge: 'top', offset: 0 });
		expect(frozen.stick(1)).toMatchObject({ edge: 'top', offset: HEIGHT });
		expect(frozen.stick(0)!.order).toBeGreaterThan(frozen.stick(1)!.order);
	});

	it('moves on to the next group once its rows are reached', () => {
		const rows = nested('top');
		expect(heldAt(rows, 30).held).toEqual([0, 22]);
		expect(heldAt(rows, 50).held).toEqual([43, 44]);
	});

	it('stacks subtotals at the bottom when they come after their rows', () => {
		const rows = nested('bottom');
		// Rows: 0-19 East A, 20 its subtotal, 21-40 East B, 41 its subtotal, 42 East, ...
		const frozen = heldAt(rows, 0, { subtotalEdge: 'bottom' });
		expect(frozen.held).toEqual([20, 42]);
		expect(frozen.stick(42)).toMatchObject({ edge: 'bottom', offset: 0 });
		expect(frozen.stick(20)).toMatchObject({ edge: 'bottom', offset: HEIGHT });
	});

	it('sits next to a frozen grand total without covering it', () => {
		const frozen = heldAt([total, ...nested('top')], 12);
		expect(frozen.held).toEqual([0, 1, 2]);
		expect([0, 1, 2].map((index) => frozen.stick(index)!.offset)).toEqual([0, 20, 40]);
		expect(frozen.topHeight).toBe(60);
	});

	it('gives subtotals that are about to arrive a place, so they stop there without a redraw', () => {
		const frozen = heldAt(nested('top'), 10);
		expect(frozen.stick(22)).toMatchObject({ edge: 'top', offset: HEIGHT });
		expect(frozen.stick(22)!.order).toBeGreaterThan(frozen.stick(1)!.order);
		expect(frozen.stick(12)).toBeUndefined();
	});

	it('leaves collapsed groups out: they have no rows to scroll through', () => {
		const rows = Array.from({ length: 50 }, (_, i) => subtotal(`Group ${i}`));
		expect(heldAt(rows, 20).held).toEqual([]);
	});

	it('never covers more than 40% of the rows: inner levels scroll as usual', () => {
		expect(heldAt(nested('top'), 10, {}, 60).held).toEqual([0]);
		expect(heldAt(nested('top'), 10, {}, 40).held).toEqual([]);
	});

	it('does not mix up groups whose names start alike', () => {
		const rows = [
			subtotal('North'),
			...Array.from({ length: 20 }, (_, i) => data('North', String(i), 'x')),
			subtotal('North East'),
			...Array.from({ length: 20 }, (_, i) => data('North East', String(i), 'x'))
		];
		expect(heldAt(rows, 5).held).toEqual([0]);
		expect(heldAt(rows, 25).held).toEqual([21]);
	});

	it('scrolls all subtotals when they are not frozen', () => {
		expect(heldAt(nested('top'), 10, { subtotals: false }).held).toEqual([]);
	});
});
