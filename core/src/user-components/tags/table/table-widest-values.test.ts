import { describe, expect, it } from 'vitest';
import { findWidestValues } from './table-widest-values';

/** Shows what `format` makes of the values that were kept. */
const textsOf = (
	rows: Record<string, unknown>[],
	format: (value: unknown) => string = (value) =>
		value instanceof Date ? value.toISOString() : String(value)
) => findWidestValues(rows, 'v', (row) => format(row.v));
const plainTexts = (...args: Parameters<typeof textsOf>) =>
	textsOf(...args).map(({ text }) => text);

describe('findWidestValues', () => {
	it('keeps the three longest texts, since letters differ in width', () => {
		const rows = ['a', 'bbbb', 'cc', 'ddddd', 'eee', 'ddddd'].map((v) => ({ v }));
		expect(plainTexts(rows)).toEqual(['ddddd', 'bbbb', 'eee']);
	});

	it('keeps the longest numbers, positive and negative', () => {
		const rows = [3, -2500, 12, 900, 7, 4100].map((v) => ({ v }));
		expect(plainTexts(rows)).toEqual(['-2500', '900', '4100']);
	});

	it('keeps a number that is written out when others are shortened', () => {
		const rows = [12, 3723, 9971, 108_000, 45_000].map((v) => ({ v }));
		const short = (value: unknown) =>
			Number(value) < 9950
				? Number(value).toLocaleString('en')
				: `${Math.round(Number(value) / 1000)}k`;
		expect(plainTexts(rows, short)).toContain('3,723');
	});

	it.each([
		['strings', (date: string) => date],
		['timestamps', (date: string) => `${date} 10:30:00`],
		['dates', (date: string) => new Date(`${date}T00:00:00Z`)]
	])('keeps a date per month, with a two-digit day if there is one (%s)', (_label, toValue) => {
		const rows = ['2024-09-03', '2024-09-28', '2024-05-07', '2025-09-11'].map((date) => ({
			v: toValue(date)
		}));
		const text = (value: unknown) => String(value);
		expect(plainTexts(rows, text)).toEqual([
			text(toValue('2024-09-28')),
			text(toValue('2024-05-07'))
		]);
	});

	it('measures totals on their own, because they are bold', () => {
		const rows = [{ v: 5 }, { v: 8 }, { v: 13, render_type: 'row_total' }];
		expect(textsOf(rows)).toEqual([
			{ text: '8', bold: false },
			{ text: '13', bold: true }
		]);
	});

	it('skips empty values', () => {
		expect(textsOf([{ v: null }, { v: undefined }, {}])).toEqual([]);
	});
});
