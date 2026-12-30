// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { flushSync, tick, untrack } from 'svelte';
import { GAP_ABOVE, GAP_BELOW, RowWindow } from './row-window.svelte';
import { planFrozenRows } from './table-frozen-rows';

/** Until rows are measured, which jsdom can't do. */
const ROW = 25;
const HEADER = 30;
const VIEW = 400;

beforeAll(() => {
	vi.stubGlobal(
		'ResizeObserver',
		class {
			readonly #callback: () => void;
			constructor(callback: () => void) {
				this.#callback = callback;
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

function setup(count: number, { total = false }: { total?: boolean } = {}) {
	const rows = Array.from({ length: count }, (_, i) => ({
		render_type: total && i === count - 1 ? 'row_total' : 'cell_data',
		__dimKey: String(i)
	}));
	const plan = planFrozenRows(rows, { totals: true, subtotals: true, subtotalEdge: 'top' });

	document.body.innerHTML = '<div><table><thead></thead><tbody></tbody></table></div>';
	const scroller = document.body.firstElementChild as HTMLElement;
	Object.defineProperty(scroller, 'clientHeight', { value: VIEW + HEADER });
	scroller.querySelector('thead')!.getBoundingClientRect = () => ({ height: HEADER }) as DOMRect;

	let rowWindow!: RowWindow;
	cleanup = $effect.root(() => {
		rowWindow = new RowWindow({ count: () => count, keyAt: (index) => index, plan: () => plan });
		$effect(() => rowWindow.attach(scroller));
	});
	flushSync();

	const scrollTo = (scrollTop: number) => {
		scroller.scrollTop = scrollTop;
		scroller.dispatchEvent(new Event('scroll'));
		flushSync();
	};
	/** Give drawn rows a height, as if the browser had laid them out. */
	const layOut = (heightOf: (index: number) => number) => {
		scroller.querySelector('tbody')!.innerHTML = rowWindow.drawn
			.filter((index) => index >= 0)
			.map((index) => `<tr data-row="${index}"></tr>`)
			.join('');
		for (const row of scroller.querySelectorAll<HTMLElement>('tr[data-row]')) {
			row.getBoundingClientRect = () => ({ height: heightOf(Number(row.dataset.row)) }) as DOMRect;
		}
	};
	return { rowWindow, scroller, scrollTo, layOut };
}

const heightOfDrawn = (rowWindow: RowWindow) =>
	rowWindow.drawn.reduce(
		(sum, index) => sum + (index < 0 ? rowWindow.gapHeight(index) : rowWindow.rowHeight),
		0
	);

describe('RowWindow', () => {
	it('draws every row of a short table', () => {
		const { rowWindow } = setup(100);
		expect(rowWindow.drawn).toHaveLength(100);
		expect(rowWindow.partial).toBe(false);
	});

	it('starts at the top when its scroll area is opened again', () => {
		const { rowWindow, scroller, scrollTo } = setup(5000);
		scrollTo(2000 * ROW);
		expect(rowWindow.drawn).not.toContain(0);
		const reopened = scroller.cloneNode(true) as HTMLElement;
		const stop = $effect.root(() => {
			$effect(() => rowWindow.attach(reopened));
		});
		flushSync();
		expect(rowWindow.drawn).toContain(0);
		stop();
	});

	it('draws the rows in view and a few more, wherever the table is scrolled', () => {
		const { rowWindow, scrollTo } = setup(100_000);
		for (const first of [0, 5000, 99_984]) {
			scrollTo(first * ROW);
			const last = Math.min(first + VIEW / ROW - 1, 99_999);
			expect(rowWindow.drawn).toEqual(expect.arrayContaining([first, last]));
			expect(rowWindow.drawn.length).toBeLessThan(60);
			expect(heightOfDrawn(rowWindow)).toBe(100_000 * ROW);
			expect([rowWindow.firstVisible, rowWindow.lastVisible]).toEqual([first, last]);
		}
	});

	it('puts a gap where rows are left out, and only there', () => {
		const { rowWindow, scrollTo } = setup(1000);
		expect([rowWindow.drawn[0], rowWindow.drawn.at(-1)]).toEqual([0, GAP_BELOW]);
		scrollTo(500 * ROW);
		expect([rowWindow.drawn[0], rowWindow.drawn.at(-1)]).toEqual([GAP_ABOVE, GAP_BELOW]);
		scrollTo(1e9);
		expect([rowWindow.drawn[0], rowWindow.drawn.at(-1)]).toEqual([GAP_ABOVE, 999]);
	});

	it('changes nothing while scrolling within the drawn rows', () => {
		const { rowWindow, scrollTo } = setup(1000);
		scrollTo(500 * ROW);
		const { drawn } = rowWindow;
		scrollTo(500 * ROW + 10);
		expect(rowWindow.drawn).toBe(drawn);
	});

	it('keeps a frozen total drawn, without counting it as a row in view', () => {
		const { rowWindow, scrollTo } = setup(1001, { total: true });
		scrollTo(500 * ROW);
		expect(rowWindow.drawn.slice(-2)).toEqual([GAP_BELOW, 1000]);
		expect(rowWindow.isHeldAway(1000)).toBe(true);
		expect(rowWindow.stickyStyle(1000)).toMatch(/^bottom: 0px;/);
		expect(rowWindow.lastVisible).toBe(514);
		expect(rowWindow.scrollPadding).toBe(`${HEADER}px 0 ${ROW}px`);
		expect(heightOfDrawn(rowWindow)).toBe(1001 * ROW);
	});

	it('adopts the measured row height, keeping the same row in view', async () => {
		const { rowWindow, scroller, scrollTo, layOut } = setup(1000);
		layOut(() => 40);
		scrollTo(32 * ROW);
		expect(rowWindow.rowHeight).toBe(40);
		expect(rowWindow.firstVisible).toBe(32);
		await tick();
		expect(scroller.scrollTop).toBe(32 * 40);
	});

	it('keeps its place when taller rows make the table grow', async () => {
		const { rowWindow, scroller, scrollTo, layOut } = setup(10_000);
		// Like a browser: no scrolling past the end of what is drawn so far
		let drawnHeight = 10_000 * ROW;
		let position = 0;
		Object.defineProperty(scroller, 'scrollTop', {
			get: () => position,
			set: (value: number) => (position = Math.min(value, drawnHeight - VIEW))
		});
		$effect.root(() => {
			$effect(() => void (drawnHeight = heightOfDrawn(rowWindow)));
		});
		scrollTo(9000 * ROW);
		layOut(() => 41);
		scrollTo(9010 * ROW);
		await tick();
		expect(rowWindow.rowHeight).toBe(41);
		expect(scroller.scrollTop).toBe(9010 * 41);
		scroller.dispatchEvent(new Event('scroll'));
		flushSync();
		expect(rowWindow.firstVisible).toBe(9010);
	});

	it('measures rows again when only their order has changed', () => {
		// Only scrolls because some rows are taller than usual
		const { rowWindow, layOut } = setup(14);
		const heights = (index: number) => (index < 6 ? 75 : ROW);
		expect(rowWindow.scrollable).toBe(false);
		layOut(heights);
		rowWindow.reset();
		flushSync();
		expect(rowWindow.scrollable).toBe(true);
		layOut((index) => heights(13 - index));
		rowWindow.reset();
		flushSync();
		expect(rowWindow.scrollable).toBe(true);
	});

	it('keeps the rows in view still when rows above them turn out taller', async () => {
		const { rowWindow, scroller, scrollTo, layOut } = setup(1000);
		scrollTo(500 * ROW);
		const before = rowWindow.firstVisible;
		// Rows drawn above the view, seen for the first time
		layOut((index) => (index < before && index >= before - 3 ? ROW + 20 : ROW));
		scrollTo(500 * ROW + 1);
		scrollTo(500 * ROW + 5 * ROW);
		await tick();
		expect(scroller.scrollTop).toBe(500 * ROW + 5 * ROW + 3 * 20);
		expect(rowWindow.firstVisible).toBe(before + 5);
	});

	it('starts over at the top for different rows', () => {
		const { rowWindow, scroller, scrollTo } = setup(1000);
		scrollTo(500 * ROW);
		rowWindow.reset();
		flushSync();
		expect(scroller.scrollTop).toBe(0);
		expect(rowWindow.firstVisible).toBe(0);
		expect(rowWindow.scrolled).toBe(false);
	});

	it('stops at the height browsers can scroll, and says how many rows that is', () => {
		const { rowWindow } = setup(2_000_000);
		expect(rowWindow.count).toBe(600_000);
	});

	describe('printing', () => {
		it('prints the rows in view and the frozen ones, without gaps', () => {
			const { rowWindow, scroller, scrollTo } = setup(1001, { total: true });
			scrollTo(500 * ROW);
			rowWindow.setPrinting(true);
			expect(rowWindow.drawn).toEqual([...Array.from({ length: 15 }, (_, i) => 500 + i), 1000]);
			expect(rowWindow.stickyStyle(1000)).toBeUndefined();

			// The browser scrolls back when the table gets shorter
			scrollTo(0);
			rowWindow.setPrinting(false);
			expect(scroller.scrollTop).toBe(500 * ROW);
			expect(rowWindow.firstVisible).toBe(500);
			expect(rowWindow.drawn[0]).toBe(GAP_ABOVE);
		});

		it('prints every row of a short table', () => {
			const { rowWindow } = setup(60);
			rowWindow.setPrinting(true);
			expect(rowWindow.drawn).toHaveLength(60);
		});
	});
});
