import { describe, expect, it } from 'vitest';
import { axisSpanOf } from './axis-span';
import { brushSnapGrain } from './date-bucket';

describe('brushSnapGrain', () => {
	it("uses the author's date_grain as is", () => {
		expect(brushSnapGrain(['2024-03-01'], 'week', true)).toBe('week');
	});

	it('recognises weekly and quarterly buckets the display grain calls day and month', () => {
		const weeks = ['2024-01-01', '2024-01-08', '2024-01-22', '2024-01-29'];
		expect(brushSnapGrain(weeks, 'day', false)).toBe('week');
		expect(axisSpanOf(weeks.slice(2), brushSnapGrain(weeks, 'day', false))).toEqual({
			from: '2024-01-22',
			to: '2024-02-05',
			exclusiveEnd: true,
			bucket: 'week'
		});

		const quarters = ['2023-10-01', '2024-01-01', '2024-04-01'];
		expect(brushSnapGrain(quarters, 'month', false)).toBe('quarter');
		expect(axisSpanOf(quarters.slice(1), 'quarter')?.to).toBe('2024-07-01');
	});

	it('keeps day, month, year and hour buckets', () => {
		expect(brushSnapGrain(['2024-01-01', '2024-01-02', '2024-01-05'], 'day', false)).toBe('day');
		expect(brushSnapGrain(['2024-01-01', '2024-02-01', '2024-03-01'], 'month', false)).toBe(
			'month'
		);
		expect(brushSnapGrain(['2022-01-01', '2023-01-01'], 'year', false)).toBe('year');
		expect(brushSnapGrain(['2024-01-01 10:00:00', '2024-01-01 11:00:00'], 'hour', false)).toBe(
			'hour'
		);
	});

	it('does not snap raw timestamps or values off bucket starts, so the range ends at the last mark', () => {
		const raw = ['2024-03-01 09:12:44', '2024-03-01 09:40:02', '2024-03-02 17:00:00'];
		expect(brushSnapGrain(raw, 'hour', false)).toBeUndefined();
		expect(axisSpanOf(raw.slice(0, 2), brushSnapGrain(raw, 'hour', false))).toEqual({
			from: '2024-03-01 09:12:44',
			to: '2024-03-01 09:40:02'
		});
		expect(brushSnapGrain(['2024-01-15', '2024-02-15', '2024-03-15'], 'month', false)).toBe('day');
	});

	it('does not guess a cadence from a single value or from non-dates', () => {
		expect(brushSnapGrain(['2024-03-01', '2024-03-01'], 'hour', false)).toBeUndefined();
		expect(brushSnapGrain([3, 4], undefined, false)).toBeUndefined();
	});
});
