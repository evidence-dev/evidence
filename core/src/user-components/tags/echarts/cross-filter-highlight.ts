import { time, type ECharts, type SeriesOption } from 'echarts';
import type { VisualMapComponentOption } from 'echarts/components';
import { mode } from 'mode-watcher';
import type { DataPoint } from '../../types';

export const CROSS_FILTER_DIM_OPACITY = 0.25;
// On a dark background the light-mode fade leaves dark palette colours nearly invisible.
export const CROSS_FILTER_DIM_OPACITY_DARK = 0.5;

/** Opacity of marks outside the selection, for the current colour mode. Reactive to mode changes. */
export function crossFilterDimOpacity(): number {
	return mode.current === 'dark' ? CROSS_FILTER_DIM_OPACITY_DARK : CROSS_FILTER_DIM_OPACITY;
}

type StyledItem = {
	value?: unknown;
	itemStyle?: Record<string, unknown>;
	[key: string]: unknown;
};

type HighlightableSeries = {
	type?: string;
	data?: unknown[];
	large?: boolean;
	largeThreshold?: number;
	itemStyle?: Record<string, unknown>;
	lineStyle?: Record<string, unknown>;
	areaStyle?: Record<string, unknown>;
	emphasis?: Record<string, unknown>;
};

function toObjectItem(item: unknown): StyledItem {
	return item !== null && typeof item === 'object' && !Array.isArray(item)
		? { ...(item as StyledItem) }
		: { value: item };
}

function selectedIndexes(
	rows: readonly DataPoint[],
	isSelected: (row: DataPoint) => boolean
): Set<number> {
	const selected = new Set<number>();
	rows.forEach((row, i) => {
		if (isSelected(row)) selected.add(i);
	});
	return selected;
}

function dimWholeLine(option: HighlightableSeries): void {
	const dim = crossFilterDimOpacity();
	option.lineStyle = { ...option.lineStyle, opacity: dim };
	if (option.areaStyle) {
		const base = typeof option.areaStyle.opacity === 'number' ? option.areaStyle.opacity : 1;
		option.areaStyle = { ...option.areaStyle, opacity: base * dim };
	}
}

/** Fade unselected marks in place; `skipLines` leaves lines to `crossFilterLineVisualMaps`. */
export function applyCrossFilterHighlight(
	series: SeriesOption[],
	rowsFor: (series: object) => readonly DataPoint[] | undefined,
	isSelected: (row: DataPoint) => boolean,
	{ skipLines = false }: { skipLines?: boolean } = {}
): void {
	const dim = crossFilterDimOpacity();
	for (const option of series as unknown as HighlightableSeries[]) {
		const rows = rowsFor(option);
		if (!rows || !Array.isArray(option.data)) continue;
		// While a selection is shown, hover must not blur the other series on top of it.
		option.emphasis = { ...option.emphasis, focus: 'none' };
		if (option.type === 'line' && skipLines) continue;

		const selected = selectedIndexes(rows, isSelected);
		if (option.type === 'line' && selected.size === 0) {
			dimWholeLine(option);
			continue;
		}

		// Large mode ignores per-item styles, but toggling it rebuilds the view (snaps), so only flip when it would apply.
		if (option.large && option.data.length >= (option.largeThreshold ?? 2000)) option.large = false;
		// Selected items take the object form too: ECharts only transitions style when every item has the same shape.
		option.data = option.data.map((item, i) => {
			const styled = toObjectItem(item);
			styled.itemStyle = {
				...styled.itemStyle,
				opacity: selected.has(i) ? 1 : dim
			};
			return styled;
		});
	}
}

function itemX(item: unknown): unknown {
	if (Array.isArray(item)) return item[0];
	if (item !== null && typeof item === 'object') {
		const value = (item as StyledItem).value;
		return Array.isArray(value) ? value[0] : value;
	}
	return undefined;
}

// Uses ECharts' own time parser so the two never disagree.
export function continuousAxisValue(x: unknown, axisType: 'time' | 'value'): number | undefined {
	if (x === null || x === undefined) return undefined;
	const n = axisType === 'time' ? time.parse(x as string | number | Date).getTime() : Number(x);
	return Number.isFinite(n) ? n : undefined;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Inverse of `continuousAxisValue` on a time axis: ECharts places zoneless wall-clock values on the local clock. */
export function timeAxisWallClock(ms: number): string | undefined {
	const d = new Date(ms);
	if (Number.isNaN(d.getTime())) return undefined;
	const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
	const time = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
	return time === '00:00:00' ? date : `${date} ${time}`;
}

type Interval = [number, number];

// Each point owns the axis halfway to its neighbours; adjacent points merge so a brush shades as one band.
export function selectedAxisSpans(
	xs: readonly (number | undefined)[],
	selected: ReadonlySet<number>
): Interval[] {
	const sorted = [...new Set(xs.filter((x): x is number => x !== undefined))].sort((a, b) => a - b);
	const spans: Interval[] = [];
	for (const i of selected) {
		const x = xs[i];
		if (x === undefined) continue;
		const pos = sorted.indexOf(x);
		const lo = pos > 0 ? (sorted[pos - 1] + x) / 2 : x;
		const hi = pos < sorted.length - 1 ? (x + sorted[pos + 1]) / 2 : x;
		spans.push([lo, hi]);
	}
	spans.sort((a, b) => a[0] - b[0]);
	const merged: Interval[] = [];
	for (const span of spans) {
		const last = merged[merged.length - 1];
		if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
		else merged.push([span[0], span[1]]);
	}
	return merged;
}

/** One hidden piecewise visualMap per line, shading the line by axis range; `series` must be in final ECharts order. */
export function crossFilterLineVisualMaps(
	series: SeriesOption[],
	rowsFor: (series: object) => readonly DataPoint[] | undefined,
	isSelected: (row: DataPoint) => boolean,
	axisType: 'time' | 'value',
	/** Shade exactly this span instead of the selected points' neighbourhoods — the brushed window. */
	span?: [number, number]
): VisualMapComponentOption[] {
	const visualMaps: VisualMapComponentOption[] = [];
	(series as unknown as HighlightableSeries[]).forEach((option, seriesIndex) => {
		if (option.type !== 'line') return;
		const rows = rowsFor(option);
		if (!rows || !Array.isArray(option.data)) return;

		const selected = selectedIndexes(rows, isSelected);
		if (selected.size === 0) {
			dimWholeLine(option);
			return;
		}

		const xs = option.data.map((item) => continuousAxisValue(itemX(item), axisType));
		const spans = span ? [span] : selectedAxisSpans(xs, selected);
		if (spans.length === 0) return;

		visualMaps.push({
			type: 'piecewise',
			show: false,
			dimension: 0,
			seriesIndex,
			pieces: spans.map(([gte, lte]) => ({ gte, lte })),
			inRange: { colorAlpha: 1 },
			outOfRange: { colorAlpha: crossFilterDimOpacity() }
		});
	});
	return visualMaps;
}

type FadingElement = {
	style?: { opacity?: number };
	animateTo?: (
		target: { style: { opacity: number } },
		cfg: { duration: number; easing: string }
	) => void;
	dirty?: () => void;
	__xfOpacity?: number;
};

type ChartModel = {
	eachSeries: (
		cb: (series: {
			subType: string;
			getData: () => { count: () => number; getItemGraphicEl: (i: number) => unknown };
		}) => void
	) => void;
};

export const CROSS_FILTER_FADE_MS = 180;

// ECharts applies a changed `itemStyle.opacity` instantly, so animate each mark from what it last showed.
export function fadeCrossFilterHighlight(chart: ECharts, durationMs = CROSS_FILTER_FADE_MS): void {
	const model = (chart as unknown as { getModel?: () => ChartModel }).getModel?.();
	if (!model) return;
	model.eachSeries((series) => {
		if (series.subType === 'line') return;
		const data = series.getData();
		const count = data.count();
		for (let i = 0; i < count; i++) {
			const el = data.getItemGraphicEl(i) as FadingElement | undefined;
			if (!el?.style || typeof el.animateTo !== 'function') continue;
			const target = typeof el.style.opacity === 'number' ? el.style.opacity : 1;
			const previous = el.__xfOpacity;
			el.__xfOpacity = target;
			if (previous === undefined || previous === target) continue;
			el.style.opacity = previous;
			el.dirty?.();
			el.animateTo({ style: { opacity: target } }, { duration: durationMs, easing: 'cubicOut' });
		}
	});
}
