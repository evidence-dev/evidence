import { describe, expect, it } from 'vitest';
import {
	createStackTotalSeries,
	isStackTotalSeries,
	readComboPoint,
	stackTotalRightGutterPx,
	sumVisibleMembers,
	type StackMember
} from './stack-total';

describe('readComboPoint', () => {
	it('reads bare tuples and { value } items', () => {
		expect(readComboPoint(['Jan', 10])).toEqual({ x: 'Jan', y: 10 });
		expect(readComboPoint({ value: ['Feb', '20', 'extra'] })).toEqual({
			x: 'Feb',
			y: 20
		});
	});

	it('skips points without a finite y', () => {
		expect(readComboPoint(['Jan', null])).toBeNull();
		expect(readComboPoint(['Jan', undefined])).toBeNull();
		expect(readComboPoint(['Jan', 'n/a'])).toBeNull();
		expect(readComboPoint(42)).toBeNull();
	});
});

describe('sumVisibleMembers', () => {
	const members: StackMember[] = [
		{ name: 'North', values: new Map([['Jan', 120]]) },
		{ name: 'South', values: new Map([['Jan', 90]]) },
		{ name: 'West', values: new Map([['Feb', 70]]) }
	];

	it('sums every member at the key, treating missing values as 0', () => {
		expect(sumVisibleMembers(members, 'Jan', new Set())).toBe(210);
	});

	it('leaves out series hidden in the legend', () => {
		expect(sumVisibleMembers(members, 'Jan', new Set(['North']))).toBe(90);
	});
});

describe('createStackTotalSeries', () => {
	const series = createStackTotalSeries({
		stack: 'stack1',
		data: [
			['Jan', 0],
			['Feb', 0]
		],
		orientation: 'horizontal',
		segmentLabelSize: 12,
		haloColor: '#09090b',
		formatTotal: ({ dataIndex }) => `total ${dataIndex}`
	});

	it('joins the stack as a helper series that the legend and tooltip skip', () => {
		expect(series.stack).toBe('stack1');
		expect(isStackTotalSeries(series)).toBe(true);
		expect(isStackTotalSeries({ id: 'North' })).toBe(false);
		expect(isStackTotalSeries(undefined)).toBe(false);
	});

	it('labels past the end of the bar, at the same size as the segment labels', () => {
		expect(series.label?.position).toBe('right');
		expect(series.label?.fontSize).toBe(12);
	});

	it('outlines the total in the chart background so gridlines do not cross it', () => {
		expect(series.label?.textBorderColor).toBe('#09090b');
	});
});

describe('stackTotalRightGutterPx', () => {
	it('grows with the longest label and is 0 without labels', () => {
		expect(stackTotalRightGutterPx([])).toBe(0);
		expect(stackTotalRightGutterPx(['1,000'])).toBeGreaterThan(stackTotalRightGutterPx(['10']));
	});
});
