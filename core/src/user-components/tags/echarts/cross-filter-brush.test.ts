import { afterEach, describe, expect, it } from 'vitest';
import * as echarts from 'echarts';
import {
	crossFilterBrushOptions,
	rowsInBrush,
	showBrushWindow,
	touchIntent,
	tupleItemAxisValue
} from './cross-filter-brush';
import type { BrushArea } from './echarts.action';

const charts: echarts.ECharts[] = [];

function brushChart(group: string): echarts.ECharts {
	const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 400, height: 300 });
	chart.setOption({
		xAxis: { type: 'value' },
		yAxis: { type: 'value' },
		series: [
			{
				type: 'line',
				data: [
					[0, 1],
					[10, 2]
				]
			}
		],
		...crossFilterBrushOptions('x')
	});
	chart.group = group;
	charts.push(chart);
	return chart;
}

function brushAreas(chart: echarts.ECharts): unknown[] {
	const model = (
		chart as unknown as {
			getModel: () => { getComponent: (t: string) => { areas: unknown[] } };
		}
	).getModel();
	return model.getComponent('brush').areas;
}

afterEach(() => {
	for (const chart of charts.splice(0)) chart.dispose();
});

describe('showBrushWindow', () => {
	it('draws only on its own chart, not on charts linked by connect_group', () => {
		const a = brushChart('linked');
		const b = brushChart('linked');
		echarts.connect('linked');

		showBrushWindow(b, { x: [6, 8] });
		showBrushWindow(a, { x: [2, 4] });
		expect(brushAreas(a)).toHaveLength(1);
		expect(brushAreas(b)).toMatchObject([{ coordRange: [6, 8] }]);

		showBrushWindow(a, undefined);
		expect(brushAreas(a)).toHaveLength(0);
		expect(brushAreas(b)).toHaveLength(1);
	});
});

describe('rowsInBrush', () => {
	type Row = { x: number; y: number };
	const points: Row[] = [
		{ x: 1, y: 1 },
		{ x: 5, y: 5 },
		{ x: 9, y: 9 }
	];

	function scatter(): { chart: echarts.ECharts; series: object[] } {
		const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 400, height: 300 });
		const series = [{ type: 'scatter', data: points.map((p) => [p.x, p.y]) }];
		chart.setOption({
			grid: { left: 0, right: 0, top: 0, bottom: 0 },
			xAxis: { type: 'value', min: 0, max: 10 },
			yAxis: { type: 'value', min: 0, max: 10 },
			series
		});
		charts.push(chart);
		return { chart, series };
	}

	const covered = (chart: echarts.ECharts, series: object[], area: BrushArea) =>
		rowsInBrush(
			chart,
			series,
			() => points,
			area,
			(item, _row, axis) => tupleItemAxisValue(item, axis)
		).map((r) => r.x);

	// Pixel extents of the plot: x grows to the right, y grows downward.
	const px = (chart: echarts.ECharts, x: number) => chart.convertToPixel({ xAxisIndex: 0 }, x);
	const py = (chart: echarts.ECharts, y: number) => chart.convertToPixel({ yAxisIndex: 0 }, y);

	it('keeps the rows whose marks fall inside a box, whichever way it was dragged', () => {
		const { chart, series } = scatter();
		const box: BrushArea = {
			brushType: 'rect',
			range: [
				[px(chart, 4), px(chart, 10)],
				[py(chart, 10), py(chart, 4)]
			]
		};
		expect(covered(chart, series, box)).toEqual([5, 9]);
		const dragged: BrushArea = {
			brushType: 'rect',
			range: [
				[px(chart, 10), px(chart, 4)],
				[py(chart, 4), py(chart, 10)]
			]
		};
		expect(covered(chart, series, dragged)).toEqual([5, 9]);
	});

	it('a line brush constrains one axis only', () => {
		const { chart, series } = scatter();
		expect(
			covered(chart, series, { brushType: 'lineX', range: [px(chart, 0), px(chart, 6)] })
		).toEqual([1, 5]);
		expect(
			covered(chart, series, { brushType: 'lineY', range: [py(chart, 6), py(chart, 0)] })
		).toEqual([1, 5]);
	});

	it('selects nothing for a malformed area and skips rows without an axis value', () => {
		const { chart, series } = scatter();
		expect(covered(chart, series, { brushType: 'lineX', range: [Number.NaN] })).toEqual([]);
		const withHole = [{ type: 'scatter', data: [[1, 1], { value: [5, 5] }, null] }];
		expect(
			covered(chart, withHole, { brushType: 'lineX', range: [px(chart, 0), px(chart, 10)] })
		).toEqual([1, 5]);
	});
});

describe('tupleItemAxisValue', () => {
	it('reads x or y from array items and from { value } items', () => {
		expect(tupleItemAxisValue([3, 4], 'x')).toBe(3);
		expect(tupleItemAxisValue({ value: [3, 4] }, 'y')).toBe(4);
		expect(tupleItemAxisValue(7, 'x')).toBeUndefined();
		expect(tupleItemAxisValue(null, 'y')).toBeUndefined();
	});
});

describe('touchIntent', () => {
	it('waits past the slop, then brushes on horizontal and scrolls on vertical movement', () => {
		expect(touchIntent(3, 3)).toBe('pending');
		expect(touchIntent(20, 5)).toBe('brush');
		expect(touchIntent(5, 20)).toBe('scroll');
	});
});
