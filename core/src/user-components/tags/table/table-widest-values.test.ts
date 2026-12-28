import { describe, expect, it } from 'vitest';
import { findWidestValues } from './table-widest-values';

const valuesOf = (rows: Record<string, unknown>[], column = 'v') =>
	findWidestValues(rows, [column])
		.get(column)!
		.map(({ row, bold }) => ({ value: row[column], bold }));

describe('findWidestValues', () => {
	it('keeps the three longest texts, since letters differ in width', () => {
		const rows = ['a', 'bbbb', 'cc', 'ddddd', 'eee', 'ddddd'].map((v) => ({ v }));
		expect(valuesOf(rows).map(({ value }) => value)).toEqual(['ddddd', 'bbbb', 'eee']);
	});

	it('keeps the lowest and highest number', () => {
		const rows = [3, -2500, 12, 900, 7].map((v) => ({ v }));
		expect(valuesOf(rows).map(({ value }) => value)).toEqual([-2500, 900]);
	});

	it.each([
		['strings', (date: string) => date],
		['timestamps', (date: string) => `${date} 10:30:00`],
		['dates', (date: string) => new Date(`${date}T00:00:00Z`)]
	])('keeps a date per month, with a two-digit day if there is one (%s)', (_label, toValue) => {
		const rows = ['2024-09-03', '2024-09-28', '2024-05-07', '2025-09-11'].map((date) => ({
			v: toValue(date)
		}));
		expect(valuesOf(rows).map(({ value }) => value)).toEqual([
			toValue('2024-09-28'),
			toValue('2024-05-07')
		]);
	});

	it('measures totals on their own, because they are bold', () => {
		const rows = [{ v: 5 }, { v: 8 }, { v: 13, render_type: 'row_total' }];
		expect(valuesOf(rows)).toEqual([
			{ value: 5, bold: false },
			{ value: 8, bold: false },
			{ value: 13, bold: true }
		]);
	});

	it('skips empty values', () => {
		expect(valuesOf([{ v: null }, { v: undefined }, {}])).toEqual([]);
	});
});
