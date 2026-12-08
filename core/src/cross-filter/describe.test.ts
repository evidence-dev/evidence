import { describe, expect, it } from 'vitest';
import { crossFilterGroupOf } from './CrossFilter.svelte';
import { describeRange, describeSelection, withGroupLabel } from './describe';
import type { CrossFilterRange } from './cross-filter-values';

const bucketed = (from: string, to: string): CrossFilterRange => ({ from, to, exclusiveEnd: true });

describe('describeRange at a date grain', () => {
	it('states the year once when both ends share it', () => {
		expect(describeRange(bucketed('2024-03-10', '2024-05-12'), 'week')).toBe(
			'Mar 10 – May 11, 2024'
		);
		expect(describeRange(bucketed('2024-03-01', '2024-06-01'), 'month')).toBe('Mar – May 2024');
		expect(describeRange(bucketed('2024-01-01', '2024-10-01'), 'quarter')).toBe('Q1 – Q3 2024');
		expect(describeRange(bucketed('2024-03-10', '2024-04-03'), 'day')).toBe('Mar 10 – Apr 2, 2024');
		expect(describeRange(bucketed('2024-03-10', '2024-03-17'), 'day')).toBe('Mar 10–16, 2024');
	});

	it('names both years when the range crosses one', () => {
		expect(describeRange(bucketed('2023-12-24', '2024-01-14'), 'week')).toBe(
			'Dec 24, 2023 – Jan 13, 2024'
		);
		expect(describeRange(bucketed('2023-11-01', '2024-03-01'), 'month')).toBe(
			'Nov 2023 – Feb 2024'
		);
		expect(describeRange(bucketed('2023-10-01', '2024-04-01'), 'quarter')).toBe(
			'Q4 2023 – Q1 2024'
		);
		expect(describeRange(bucketed('2021-01-01', '2024-01-01'), 'year')).toBe('2021 – 2023');
	});

	it('collapses a single bucket to that bucket', () => {
		expect(describeRange(bucketed('2024-03-10', '2024-03-17'), 'week')).toBe('Mar 10–16, 2024');
		expect(describeRange(bucketed('2024-03-01', '2024-04-01'), 'month')).toBe('Mar 2024');
		expect(describeRange(bucketed('2024-01-01', '2025-01-01'), 'year')).toBe('2024');
	});

	it('keeps the time of day on hourly and raw timestamp ranges', () => {
		expect(describeRange(bucketed('2024-03-01 13:00:00', '2024-03-01 17:00:00'), 'hour')).toBe(
			'Mar 1, 2024 1 pm – 4 pm'
		);
		expect(describeRange({ from: '2024-03-01 13:27:41', to: '2024-03-02 09:05:00' })).toBe(
			'Mar 1, 2024 1:27 pm – Mar 2, 2024 9:05 am'
		);
	});
});

describe('describeRange on a numeric axis', () => {
	it('rounds brushed endpoints to the precision of the span', () => {
		expect(describeRange({ from: 12.3456789, to: 98.7654321 })).toBe('12 – 99');
		expect(describeRange({ from: 0.123456, to: 0.876543 })).toBe('0.12 – 0.88');
		expect(describeRange({ from: 1234.567, to: 98765.4321 })).toBe('1235 – 98765');
		expect(describeRange({ from: -3.14159, to: 2.71828 })).toBe('-3.1 – 2.7');
		expect(describeRange({ from: 0, to: 30.125 })).toBe('0 – 30');
		expect(describeRange({ from: 3, to: 8 })).toBe('3 – 8');
		expect(describeRange({ from: 2019, to: 2023 })).toBe('2019 – 2023');
	});

	it('keeps close but distinct endpoints distinct', () => {
		expect(describeRange({ from: 1000.04, to: 1000.06 })).toBe('1000.04 – 1000.06');
		expect(describeRange({ from: 0.1, to: 0.10004 })).toBe('0.1 – 0.10004');
	});
});

describe('describeSelection counts', () => {
	const category = (...values: string[]) => ({
		columns: [{ name: 'category' }],
		tuples: values.map((v) => [v])
	});
	const compact = { maxValues: 2, overflow: 'count' } as const;

	it('lists a short selection and counts a long one', () => {
		expect(describeSelection(category('Feminine'), compact)).toBe('Category: Feminine');
		expect(describeSelection(category('Feminine', 'Masculine'), compact)).toBe(
			'Category: Feminine, Masculine'
		);
		expect(describeSelection(category('Feminine', 'Masculine', 'Unisex'), compact)).toBe(
			'Category: 3 values'
		);
	});

	it('names a blank value instead of trailing off after the colon', () => {
		expect(describeSelection(category(''), compact)).toBe('Category: (empty)');
		expect(describeSelection(category(' ', 'Unisex'), compact)).toBe('Category: (empty), Unisex');
	});

	it('marks a null value so it cannot be read as the word in the data', () => {
		expect(
			describeSelection({ columns: [{ name: 'category' }], tuples: [[null], ['Unisex']] }, compact)
		).toBe('Category: (null), Unisex');
	});

	it('names a date-grain alias after its column and reads the bucket at the grain', () => {
		expect(
			describeSelection({
				columns: [{ name: 'order_date__year' }],
				tuples: [['2021-01-01']],
				grain: 'year'
			})
		).toBe('Order Date: 2021');
		expect(
			describeSelection({
				columns: [{ name: 'order_date__month' }],
				tuples: [['2021-03-01']],
				grain: 'month'
			})
		).toBe('Order Date: Mar 2021');
		// Seasonality grains are not a bucket of the column, so their alias is spelled out.
		expect(
			describeSelection({ columns: [{ name: 'order_date__day_of_week' }], tuples: [['Monday']] })
		).toBe('Order Date Day of Week: Monday');
	});

	it('counts table rows as selected rows', () => {
		const rows = {
			columns: [{ name: 'state' }, { name: 'product' }, { name: 'channel' }],
			tuples: [
				['NY', 'Widget', 'Online'],
				['MA', 'Gizmo', 'Retail'],
				['CA', 'Widget', 'Retail']
			]
		};
		expect(describeSelection(rows, compact)).toBe('Rows: 3 selected');
	});
});

describe('group labels', () => {
	it('labels a named group and leaves the default group bare', () => {
		const text = 'Category: Feminine';
		expect(withGroupLabel(text, crossFilterGroupOf('cross_filter:sales_team'))).toBe(
			'Sales Team › Category: Feminine'
		);
		expect(withGroupLabel(text, crossFilterGroupOf('cross_filter'))).toBe(text);
	});
});
