import { describe, expect, it } from 'vitest';
import { RowOffsets } from './table-row-offsets';

describe('RowOffsets', () => {
	it('positions rows of one height by arithmetic', () => {
		const offsets = new RowOffsets(100_000, 25);
		expect(offsets.total).toBe(2_500_000);
		expect(offsets.top(400)).toBe(10_000);
		expect(offsets.height(400)).toBe(25);
		expect(offsets.indexAt(10_000)).toBe(400);
		expect(offsets.indexAt(10_024.9)).toBe(400);
	});

	it('takes rows with their own height into account', () => {
		const offsets = new RowOffsets(5, 20, (index) => (index === 1 ? 60 : undefined));
		expect([0, 1, 2, 3, 4].map((index) => offsets.top(index))).toEqual([0, 20, 80, 100, 120]);
		expect(offsets.height(1)).toBe(60);
		expect(offsets.total).toBe(140);
		expect([0, 19, 20, 79, 80, 139].map((y) => offsets.indexAt(y))).toEqual([0, 0, 1, 1, 2, 4]);
	});

	it.each([
		['one height', new RowOffsets(3, 20)],
		['own heights', new RowOffsets(3, 20, () => 20)]
	])('clamps positions outside the rows (%s)', (_label, offsets) => {
		expect(offsets.indexAt(-50)).toBe(0);
		expect(offsets.indexAt(9999)).toBe(2);
	});

	it('handles a table without rows', () => {
		const offsets = new RowOffsets(0, 20);
		expect(offsets.total).toBe(0);
		expect(offsets.indexAt(100)).toBe(0);
	});
});
