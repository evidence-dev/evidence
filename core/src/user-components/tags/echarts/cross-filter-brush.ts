import type { ECharts } from 'echarts';
import type { BrushComponentOption, ToolboxComponentOption } from 'echarts/components';
import type { BrushArea } from './echarts.action';

export type BrushAxis = 'x' | 'y';
/** What a drag draws: a span along one axis, or a box over both (scatter plots). */
export type BrushShape = BrushAxis | 'rect';

// ECharts' own out-of-brush fading is off (the highlight dims instead); the toolbox is hidden because the brush preprocessor injects buttons into it.
export function crossFilterBrushOptions(shape: BrushShape): {
	brush: BrushComponentOption;
	toolbox: ToolboxComponentOption;
} {
	return { brush: brushOption(shape), toolbox: { show: false } };
}

function brushType(shape: BrushShape): 'lineX' | 'lineY' | 'rect' {
	return shape === 'x' ? 'lineX' : shape === 'y' ? 'lineY' : 'rect';
}

function brushOption(shape: BrushShape): BrushComponentOption {
	return {
		toolbox: [],
		brushType: brushType(shape),
		brushMode: 'single',
		transformable: true,
		// The window is cleared by our own blank-click / Escape handling, so a
		// click on a mark outside it can still select (or extend to) that mark.
		removeOnClick: false,
		throttleType: 'debounce',
		throttleDelay: 0,
		...(shape === 'y' ? { yAxisIndex: 'all' } : { xAxisIndex: 'all' }),
		brushStyle: {
			borderWidth: 1,
			color: 'rgba(100, 116, 139, 0.1)',
			borderColor: 'rgba(100, 116, 139, 0.55)'
		},
		inBrush: { colorAlpha: 1 },
		outOfBrush: { colorAlpha: 1 }
	};
}

// `connect_group` relays brush actions to linked charts; each chart derives its own window from the selection.
const OWN_CHART_ONLY = { escapeConnect: true };

/** Make a plain drag start a brush. Must be re-issued after every `setOption`, which resets the global cursor. */
export function activateCrossFilterBrush(chart: ECharts, shape: BrushShape) {
	chart.dispatchAction({
		...OWN_CHART_ONLY,
		type: 'takeGlobalCursor',
		key: 'brush',
		brushOption: { brushType: brushType(shape), brushMode: 'single' }
	});
}

type TouchIntent = 'pending' | 'brush' | 'scroll' | 'peek';

const TOUCH_SLOP_PX = 8;
const PEEK_HOLD_MS = 400;

/** What a one-finger touch over a brushable chart means once it has moved `dx`, `dy` px. */
export function touchIntent(dx: number, dy: number): TouchIntent {
	if (Math.hypot(dx, dy) < TOUCH_SLOP_PX) return 'pending';
	return Math.abs(dx) > Math.abs(dy) ? 'brush' : 'scroll';
}

/**
 * The brush cancels every `touchstart` on the chart, which stops the page scrolling under a thumb.
 * Hold each touch back from the chart until it moves: a vertical swipe stays a page scroll the
 * chart never sees, while a horizontal drag or a tap is replayed to it from where it started.
 * A finger held still shows the tooltip instead (Apple Stocks): it scrubs, and lifting selects nothing.
 */
export function holdTouchesUntilBrushIntent(chart: ECharts): () => void {
	const root = chart.getDom();
	let start: TouchEvent | undefined;
	let intent: TouchIntent | undefined;
	let replaying = false;
	let peekTimer: ReturnType<typeof setTimeout> | undefined;

	const cancelPeekTimer = () => {
		clearTimeout(peekTimer);
		peekTimer = undefined;
	};
	const showTipAt = (touch: Touch) => {
		const rect = root.getBoundingClientRect();
		chart.dispatchAction({
			type: 'showTip',
			x: touch.clientX - rect.left,
			y: touch.clientY - rect.top
		});
	};
	const hideTip = () => chart.dispatchAction({ type: 'hideTip' });

	const replayStart = () => {
		const event = start;
		start = undefined;
		if (!event?.target) return;
		replaying = true;
		try {
			event.target.dispatchEvent(event);
		} finally {
			replaying = false;
		}
	};
	const onStart = (e: TouchEvent) => {
		if (replaying) return;
		cancelPeekTimer();
		if (e.touches.length === 1) {
			start = e;
			intent = 'pending';
			peekTimer = setTimeout(() => {
				peekTimer = undefined;
				if (intent !== 'pending' || !start) return;
				intent = 'peek';
				showTipAt(start.touches[0]);
			}, PEEK_HOLD_MS);
		} else if (intent !== 'brush') {
			// A second finger (pinch) belongs to the page.
			if (intent === 'peek') hideTip();
			start = undefined;
			intent = 'scroll';
		}
		if (intent !== 'brush') e.stopPropagation();
	};
	const onMove = (e: TouchEvent) => {
		if (intent === 'peek') {
			e.stopPropagation();
			if (e.cancelable) {
				e.preventDefault();
				showTipAt(e.touches[0]);
			} else {
				intent = 'scroll';
				hideTip();
			}
			return;
		}
		if (intent === 'pending' && start) {
			const [from, to] = [start.touches[0], e.touches[0]];
			intent = e.cancelable
				? touchIntent(to.clientX - from.clientX, to.clientY - from.clientY)
				: 'scroll';
			if (intent !== 'pending') cancelPeekTimer();
			if (intent === 'brush') replayStart();
			if (intent === 'scroll') hideTip();
		}
		if (intent === 'brush') {
			if (e.cancelable) e.preventDefault();
		} else if (intent) e.stopPropagation();
	};
	const onEnd = (e: TouchEvent) => {
		cancelPeekTimer();
		if (intent === 'peek') {
			// Cancelled so the browser synthesizes no click, which would select.
			if (e.cancelable) e.preventDefault();
			e.stopPropagation();
			hideTip();
		} else if (intent === 'pending' && e.type === 'touchend') replayStart();
		else if (intent && intent !== 'brush') e.stopPropagation();
		if (e.touches.length === 0) {
			start = undefined;
			intent = undefined;
		}
	};

	const capture = { capture: true };
	root.addEventListener('touchstart', onStart, capture);
	root.addEventListener('touchmove', onMove, { capture: true, passive: false });
	root.addEventListener('touchend', onEnd, capture);
	root.addEventListener('touchcancel', onEnd, capture);
	return () => {
		cancelPeekTimer();
		root.removeEventListener('touchstart', onStart, capture);
		root.removeEventListener('touchmove', onMove, capture);
		root.removeEventListener('touchend', onEnd, capture);
		root.removeEventListener('touchcancel', onEnd, capture);
	};
}

export function clearBrushAreas(chart: ECharts) {
	chart.dispatchAction({ ...OWN_CHART_ONLY, type: 'brush', areas: [] });
}

export type BrushWindow = {
	/** Axis-value bounds; both axes for a box, x only for a span. */
	x?: [number, number];
	y?: [number, number];
};

/** Re-issue after every `setOption`: it rebuilds the brush component and drops its areas. */
export function showBrushWindow(chart: ECharts, window: BrushWindow | undefined) {
	if (!window?.x && !window?.y) {
		clearBrushAreas(chart);
		return;
	}
	const area =
		window.x && window.y
			? { brushType: 'rect', coordRange: [window.x, window.y], xAxisIndex: 0, yAxisIndex: 0 }
			: window.x
				? { brushType: 'lineX', coordRange: window.x, xAxisIndex: 0 }
				: { brushType: 'lineY', coordRange: window.y, yAxisIndex: 0 };
	chart.dispatchAction({ ...OWN_CHART_ONLY, type: 'brush', areas: [area] });
}

/** The x/y value of a `[x, y, ...]` or `{ value: [x, y, ...] }` data item as ECharts placed it. */
export function tupleItemAxisValue(item: unknown, axis: BrushAxis): unknown {
	const value =
		item !== null && typeof item === 'object' && !Array.isArray(item)
			? (item as { value?: unknown }).value
			: item;
	return Array.isArray(value) ? value[axis === 'x' ? 0 : 1] : undefined;
}

type PixelBox = { x?: [number, number]; y?: [number, number] };

/** Sorted pixel extents of a brush area: one axis for a line brush, both for a box. */
function pixelBox(area: BrushArea): PixelBox | undefined {
	const sorted = (pair: unknown): [number, number] | undefined => {
		if (!Array.isArray(pair) || pair.length < 2) return undefined;
		const [a, b] = pair as unknown[];
		if (typeof a !== 'number' || typeof b !== 'number') return undefined;
		return a <= b ? [a, b] : [b, a];
	};
	if (area.brushType === 'rect') {
		const [xs, ys] = area.range as unknown[];
		const x = sorted(xs);
		const y = sorted(ys);
		return x && y ? { x, y } : undefined;
	}
	const span = sorted(area.range);
	if (!span) return undefined;
	return area.brushType === 'lineY' ? { y: span } : { x: span };
}

// Marks are located by converting axis values back to pixels, which works alike for category, time and value axes.
export function rowsInBrush<Row extends object>(
	chart: ECharts,
	series: readonly object[],
	rowsFor: (series: object) => readonly Row[] | undefined,
	area: BrushArea,
	axisValueOf: (item: unknown, row: Row, axis: BrushAxis) => unknown
): Row[] {
	const box = pixelBox(area);
	if (!box) return [];
	const inside = (axis: BrushAxis, item: unknown, row: Row): boolean => {
		const span = box[axis];
		if (!span) return true;
		const value = axisValueOf(item, row, axis);
		if (value === undefined || value === null) return false;
		const finder =
			axis === 'x' ? { xAxisIndex: area.xAxisIndex ?? 0 } : { yAxisIndex: area.yAxisIndex ?? 0 };
		const px = chart.convertToPixel(finder, value as number | string);
		return typeof px === 'number' && Number.isFinite(px) && px >= span[0] && px <= span[1];
	};

	const seen = new Set<Row>();
	const covered: Row[] = [];
	for (const option of series) {
		const rows = rowsFor(option);
		const data = (option as { data?: unknown[] }).data;
		if (!rows || !Array.isArray(data)) continue;
		data.forEach((item, i) => {
			const row = rows[i];
			if (!row || seen.has(row)) return;
			if (!inside('x', item, row) || !inside('y', item, row)) return;
			seen.add(row);
			covered.push(row);
		});
	}
	return covered;
}
