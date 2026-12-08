import { describe, expect, it } from 'vitest';
import { axisSpanOf, rangeWindowBounds } from './axis-span';

describe('axisSpanOf', () => {
	it('spans the earliest to the latest mark and snaps a date end to its bucket', () => {
		expect(axisSpanOf(['2024-03-01', '2024-01-01', '2024-02-01'], 'month')).toEqual({
			from: '2024-01-01',
			to: '2024-04-01',
			exclusiveEnd: true,
			bucket: 'month'
		});
		expect(axisSpanOf(['2024-02-02', '2024-04-06'], 'day')).toEqual({
			from: '2024-02-02',
			to: '2024-04-07',
			exclusiveEnd: true,
			bucket: 'day'
		});
	});

	it('keeps numeric spans inclusive', () => {
		expect(axisSpanOf([8, 3, 5], undefined)).toEqual({ from: 3, to: 8 });
		expect(axisSpanOf([5], undefined)).toEqual({ from: 5, to: 5 });
	});

	it('is undefined without a usable mark', () => {
		expect(axisSpanOf([null, undefined], 'day')).toBeUndefined();
	});
});

describe('rangeWindowBounds', () => {
	const ms = (iso: string) => new Date(iso).getTime();
	const toAxis = (v: unknown) => (v === undefined ? undefined : ms(String(v).replace(' ', 'T')));

	it('brackets bucket-centred marks by half a bucket at each end', () => {
		const [lo, hi] = rangeWindowBounds(
			{ from: '2024-02-01', to: '2024-05-01', exclusiveEnd: true },
			'month',
			toAxis
		)!;
		// Feb 1 minus half of February; May 1 minus half of April.
		expect(lo).toBe(ms('2024-02-01') - (ms('2024-03-01') - ms('2024-02-01')) / 2);
		expect(hi).toBe(ms('2024-05-01') - (ms('2024-05-01') - ms('2024-04-01')) / 2);
	});

	it('uses inclusive ranges as drawn', () => {
		expect(rangeWindowBounds({ from: 3, to: 8 }, undefined, (v) => Number(v))).toEqual([3, 8]);
	});
});
