import { describe, expect, it } from 'vitest';
import type { SeriesOption } from 'echarts';
import type { DataPoint } from '../../types';
import {
	CROSS_FILTER_DIM_OPACITY,
	applyCrossFilterHighlight,
	continuousAxisValue,
	crossFilterLineVisualMaps,
	selectedAxisSpans,
	timeAxisWallClock
} from './cross-filter-highlight';

const day = (d: string) => Date.UTC(2024, 0, Number(d));

describe('selectedAxisSpans', () => {
	const xs = [1, 2, 3, 4, 5, 6].map((d) => day(String(d)));

	it('gives a lone point the half-step on each side', () => {
		expect(selectedAxisSpans(xs, new Set([2]))).toEqual([
			[(day('2') + day('3')) / 2, (day('3') + day('4')) / 2]
		]);
	});

	it('merges adjacent points into one band, and keeps disjoint runs apart', () => {
		expect(selectedAxisSpans(xs, new Set([1, 2, 4]))).toEqual([
			[(day('1') + day('2')) / 2, (day('3') + day('4')) / 2],
			[(day('4') + day('5')) / 2, (day('5') + day('6')) / 2]
		]);
	});

	it('does not extend past the first or last point', () => {
		expect(selectedAxisSpans(xs, new Set([0, 5]))).toEqual([
			[day('1'), (day('1') + day('2')) / 2],
			[(day('5') + day('6')) / 2, day('6')]
		]);
	});

	it('ignores points without an axis position', () => {
		expect(selectedAxisSpans([1, undefined, 3], new Set([1]))).toEqual([]);
	});
});

describe('continuousAxisValue', () => {
	it('places zoneless dates on the local clock, as ECharts does, and numbers as numbers', () => {
		expect(continuousAxisValue('2024-03-01', 'time')).toBe(new Date(2024, 2, 1).getTime());
		expect(continuousAxisValue('2024-03-01 13:45:10', 'time')).toBe(
			new Date(2024, 2, 1, 13, 45, 10).getTime()
		);
		expect(continuousAxisValue('12.5', 'value')).toBe(12.5);
		expect(continuousAxisValue(null, 'time')).toBeUndefined();
		expect(continuousAxisValue('nope', 'value')).toBeUndefined();
	});
});

describe('timeAxisWallClock', () => {
	it('turns an axis position back into the wall-clock value plotted there, in any timezone', () => {
		for (const value of ['2024-03-01', '2024-11-03 13:45:10', '2023-12-31 23:59:59']) {
			expect(timeAxisWallClock(continuousAxisValue(value, 'time')!)).toBe(value);
		}
		expect(timeAxisWallClock(Number.NaN)).toBeUndefined();
	});
});

function lineSeries(rows: DataPoint[]): {
	series: SeriesOption[];
	rowsFor: (s: object) => DataPoint[];
} {
	const series: SeriesOption = {
		type: 'line',
		data: rows.map((r) => [r.d, r.v]),
		areaStyle: { opacity: 0.5 }
	};
	return { series: [series], rowsFor: (s) => (s === series ? rows : []) as DataPoint[] };
}

describe('crossFilterLineVisualMaps', () => {
	const rows: DataPoint[] = ['01', '02', '03', '04'].map((d) => ({ d: `2024-01-${d}`, v: 1 }));

	it('shades the selected stretch of a line and fades the rest', () => {
		const { series, rowsFor } = lineSeries(rows);
		const maps = crossFilterLineVisualMaps(
			series,
			rowsFor,
			(r) => r.d !== '2024-01-01' && r.d !== '2024-01-04',
			'time'
		);
		expect(maps).toHaveLength(1);
		const map = maps[0] as {
			seriesIndex: number;
			show: boolean;
			pieces: { gte: number; lte: number }[];
			outOfRange: { colorAlpha: number };
		};
		expect(map.seriesIndex).toBe(0);
		expect(map.show).toBe(false);
		expect(map.pieces).toEqual([
			{
				gte:
					(continuousAxisValue('2024-01-01', 'time')! +
						continuousAxisValue('2024-01-02', 'time')!) /
					2,
				lte:
					(continuousAxisValue('2024-01-03', 'time')! +
						continuousAxisValue('2024-01-04', 'time')!) /
					2
			}
		]);
		expect(map.outOfRange.colorAlpha).toBe(CROSS_FILTER_DIM_OPACITY);
		// The line's own data is left alone — no marker restyling.
		expect(series[0].data).toEqual(rows.map((r) => [r.d, r.v]));
	});

	it('fades a line with no selected point as a whole instead', () => {
		const { series, rowsFor } = lineSeries(rows);
		const maps = crossFilterLineVisualMaps(series, rowsFor, () => false, 'time');
		expect(maps).toEqual([]);
		const line = series[0] as {
			lineStyle?: { opacity?: number };
			areaStyle?: { opacity?: number };
		};
		expect(line.lineStyle?.opacity).toBe(CROSS_FILTER_DIM_OPACITY);
		expect(line.areaStyle?.opacity).toBeCloseTo(0.5 * CROSS_FILTER_DIM_OPACITY);
	});

	it('leaves non-line series to applyCrossFilterHighlight', () => {
		const bar: SeriesOption = {
			type: 'bar',
			data: [
				['a', 1],
				['b', 2]
			]
		};
		const barRows: DataPoint[] = [{ c: 'a' }, { c: 'b' }];
		const rowsFor = (s: object) => (s === bar ? barRows : undefined);
		expect(crossFilterLineVisualMaps([bar], rowsFor, () => true, 'value')).toEqual([]);
		applyCrossFilterHighlight([bar], rowsFor, (r) => r.c === 'a');
		expect(bar.data).toEqual([
			{ value: ['a', 1], itemStyle: { opacity: 1 } },
			{ value: ['b', 2], itemStyle: { opacity: CROSS_FILTER_DIM_OPACITY } }
		]);
	});

	it('applyCrossFilterHighlight skips lines when told the caller shades them', () => {
		const { series, rowsFor } = lineSeries(rows);
		applyCrossFilterHighlight(series, rowsFor, () => false, { skipLines: true });
		expect((series[0] as { lineStyle?: unknown }).lineStyle).toBeUndefined();
		expect(series[0].data).toEqual(rows.map((r) => [r.d, r.v]));
	});
});
