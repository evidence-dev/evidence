// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { flushSync, untrack } from 'svelte';
import { ColumnWindow } from './column-window.svelte';

const WIDTH = 100;
const VIEW = 1000;
let observers = 0;

beforeAll(() => {
	vi.stubGlobal(
		'ResizeObserver',
		class {
			readonly #callback: () => void;
			constructor(callback: () => void) {
				this.#callback = callback;
				observers++;
			}
			observe() {
				// Browsers call back later, outside the effect that attaches
				untrack(this.#callback);
			}
			disconnect() {}
		}
	);
});

let cleanup: (() => void) | undefined;
afterEach(() => {
	cleanup?.();
	cleanup = undefined;
	document.body.innerHTML = '';
});

type Options = { headers?: number; keep?: number[]; enabled?: boolean };

function setup(count: number, { headers = count, keep = [0], enabled = true }: Options = {}) {
	document.body.innerHTML = `<div><table><thead><tr>${'<th></th>'.repeat(headers)}</tr></thead></table></div>`;
	const scroller = document.body.firstElementChild as HTMLElement;
	Object.defineProperty(scroller, 'clientWidth', { value: VIEW });
	for (const header of scroller.querySelectorAll('th')) {
		header.getBoundingClientRect = () => ({ width: WIDTH }) as DOMRect;
	}
	const columns = Array.from({ length: count }, (_, tableColumnIndex) => ({ tableColumnIndex }));

	let columnWindow!: ColumnWindow<{ tableColumnIndex: number }>;
	cleanup = $effect.root(() => {
		columnWindow = new ColumnWindow({
			columns: () => columns,
			canSkip: ({ tableColumnIndex }) => !keep.includes(tableColumnIndex),
			enabled: () => enabled
		});
		$effect(() => columnWindow.attach(scroller));
	});
	flushSync();

	const scrollTo = (scrollLeft: number) => {
		scroller.scrollLeft = scrollLeft;
		scroller.dispatchEvent(new Event('scroll'));
		flushSync();
	};
	/** Columns by index, and gaps as how many columns they span. */
	const drawn = () =>
		columnWindow.drawn.map((cell) => ('gap' in cell ? `(${cell.gap})` : cell.tableColumnIndex));
	return { columnWindow, scrollTo, drawn };
}

const range = (first: number, last: number) =>
	Array.from({ length: last - first + 1 }, (_, i) => first + i);

describe('ColumnWindow', () => {
	it('leaves out the columns to the right of the view', () => {
		const { drawn } = setup(50);
		expect(drawn()).toEqual([...range(0, 11), '(38)']);
	});

	it('keeps columns that must be drawn while scrolling sideways', () => {
		const { drawn, scrollTo } = setup(50, { keep: [0, 5] });
		scrollTo(2000);
		expect(drawn()).toEqual([0, '(4)', 5, '(11)', ...range(17, 33), '(16)']);
	});

	it('draws the last columns at the end', () => {
		const { drawn, scrollTo } = setup(50);
		scrollTo(4000);
		expect(drawn().at(-1)).toBe(49);
	});

	it('covers every column at every position', () => {
		const { columnWindow, scrollTo } = setup(50, { keep: [0, 20] });
		for (let left = 0; left <= 4000; left += 70) {
			scrollTo(left);
			const { drawn } = columnWindow;
			const covered = drawn.reduce((sum, cell) => sum + ('gap' in cell ? cell.gap : 1), 0);
			expect(covered).toBe(50);
			const keys = drawn.map((cell) => cell.tableColumnIndex);
			expect(new Set(keys).size).toBe(keys.length);
			for (let i = Math.floor(left / WIDTH); i < Math.min(50, (left + VIEW) / WIDTH); i++) {
				expect(keys).toContain(i);
			}
		}
	});

	it('does not redraw rows for small movements', () => {
		const { columnWindow, scrollTo } = setup(50);
		scrollTo(2000);
		const before = columnWindow.drawn;
		scrollTo(2040);
		expect(columnWindow.drawn).toBe(before);
	});

	it('stays attached while scrolling', () => {
		const { scrollTo } = setup(50);
		const before = observers;
		for (let left = 100; left <= 1000; left += 100) scrollTo(left);
		expect(observers).toBe(before);
	});

	it.each([
		['the table fits', 10, {}],
		['only a few would be left out', 14, {}],
		['the table has few rows', 50, { enabled: false }],
		['the header still shows other columns', 50, { headers: 12 }]
	])('draws every column if %s', (_label, count, options) => {
		expect(setup(count, options).drawn()).toEqual(range(0, count - 1));
	});
});
