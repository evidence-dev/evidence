// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as echarts from 'echarts';
import {
	activateCrossFilterBrush,
	crossFilterBrushOptions,
	holdTouchesUntilBrushIntent
} from './cross-filter-brush';

const cleanups: (() => void)[] = [];

// jsdom has no canvas to measure the axis-pointer label with.
echarts.setPlatformAPI({ measureText: (text = '') => ({ width: text.length * 7 }) });

function brushChart() {
	const root = document.createElement('div');
	document.body.appendChild(root);
	const chart = echarts.init(root, null, { renderer: 'svg', width: 400, height: 300 });
	chart.setOption({
		animation: false,
		tooltip: { trigger: 'axis' },
		grid: { left: 0, right: 0, top: 0, bottom: 0 },
		xAxis: { type: 'value', min: 0, max: 400, show: false },
		yAxis: { type: 'value', show: false },
		series: [
			{
				type: 'line',
				name: 'Sales',
				data: [
					[0, 1],
					[100, 11],
					[200, 22],
					[400, 2]
				]
			}
		],
		...crossFilterBrushOptions('x')
	});
	activateCrossFilterBrush(chart, 'x');
	const brushed: unknown[] = [];
	chart.on('brushEnd', (params) => {
		brushed.push((params as { areas: { range: unknown }[] }).areas[0]?.range);
	});
	const clicks: [number, number][] = [];
	chart.getZr().on('click', (e) => {
		clicks.push([e.offsetX, e.offsetY]);
	});
	const release = holdTouchesUntilBrushIntent(chart);
	cleanups.push(() => {
		release();
		chart.dispose();
		root.remove();
	});

	const surface = root.firstElementChild as HTMLElement;
	/** Whether the page's default action (scrolling, or a synthesized click on lift) was cancelled. */
	const fire = (type: string, x: number, y: number): boolean => {
		const event = new Event(type, { bubbles: true, cancelable: true });
		// jsdom has no layout, so hand zrender the chart-local position directly.
		const point = [{ clientX: x, clientY: y, offsetX: x, offsetY: y }];
		const down = type === 'touchend' ? [] : point;
		Object.assign(event, { touches: down, targetTouches: down, changedTouches: point });
		surface.dispatchEvent(event);
		return event.defaultPrevented;
	};
	let at: [number, number] = [0, 0];
	/** Points are touch positions; a number holds the finger still for that many ms. */
	const press = (steps: ([number, number] | number)[]) => {
		const [first, ...rest] = steps as [[number, number], ...([number, number] | number)[]];
		at = first;
		const cancelled = [fire('touchstart', ...first)];
		for (const step of rest) {
			if (typeof step === 'number') {
				vi.advanceTimersByTime(step);
				continue;
			}
			at = step;
			cancelled.push(fire('touchmove', ...step));
		}
		return cancelled;
	};
	const move = (x: number, y: number) => {
		at = [x, y];
		return fire('touchmove', x, y);
	};
	/** Whether the lift was cancelled, which stops the browser synthesizing a click. */
	const lift = () => fire('touchend', ...at);
	const gesture = (steps: ([number, number] | number)[]) => {
		const cancelled = press(steps);
		lift();
		return cancelled;
	};
	const tooltip = () => {
		const el = [...root.querySelectorAll<HTMLElement>('div')].find(
			(d) => d.style.zIndex === '9999999'
		);
		const visible = el && el.style.display !== 'none' && el.style.visibility !== 'hidden';
		return visible ? el.textContent : undefined;
	};
	return { brushed, clicks, press, move, lift, gesture, tooltip };
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	vi.useRealTimers();
});

describe('holdTouchesUntilBrushIntent', () => {
	it('leaves a vertical or diagonal swipe to scroll the page and draws no brush', () => {
		const { brushed, gesture, tooltip } = brushChart();
		const cancelled = gesture([[100, 200], [103, 190], [110, 160], [125, 100], 500]);
		expect(cancelled).toEqual([false, false, false, false]);
		expect(brushed).toEqual([]);
		expect(tooltip()).toBeUndefined();
	});

	it('brushes a horizontal drag from where the finger landed and keeps the page still', () => {
		const { brushed, gesture } = brushChart();
		const cancelled = gesture([[100, 150], [104, 151], [130, 155], 500, [180, 156]]);
		expect(cancelled).toEqual([false, false, true, true]);
		expect(brushed).toEqual([[100, 180]]);
	});

	it('still hands a quick tap to the chart as a click', () => {
		const { brushed, clicks, gesture } = brushChart();
		gesture([[100, 150], 300, [102, 151]]);
		expect(clicks).toEqual([[102, 151]]);
		expect(brushed).toEqual([]);
	});
});

describe('holdTouchesUntilBrushIntent: press and hold to peek', () => {
	it('shows the tooltip under a finger held still, and lifting hides it without selecting', () => {
		const { brushed, clicks, press, lift, tooltip } = brushChart();
		press([[100, 150], 399]);
		expect(tooltip()).toBeUndefined();
		vi.advanceTimersByTime(1);
		expect(tooltip()).toContain('Sales11');

		expect(lift()).toBe(true);
		vi.runAllTimers();
		expect(tooltip()).toBeUndefined();
		expect(clicks).toEqual([]);
		expect(brushed).toEqual([]);
	});

	it('scrubs the tooltip with the finger, in any direction, without brushing or scrolling', () => {
		const { brushed, clicks, press, move, lift, tooltip } = brushChart();
		const cancelled = press([[100, 150], 400, [200, 150]]);
		expect(tooltip()).toContain('Sales22');
		cancelled.push(move(200, 40));
		expect(cancelled).toEqual([false, true, true]);
		expect(tooltip()).toContain('Sales22');
		lift();
		expect(brushed).toEqual([]);
		expect(clicks).toEqual([]);
	});

	it('a tap after a peek still selects', () => {
		const { clicks, gesture } = brushChart();
		gesture([[100, 150], 500]);
		gesture([[200, 150]]);
		expect(clicks).toEqual([[200, 150]]);
	});
});
