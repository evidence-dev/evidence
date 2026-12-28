import { flushSync, tick, untrack } from 'svelte';
import { keepUnlessChanged } from './keep-unless-changed';
import { RowOffsets } from './table-row-offsets';
import { frozenRowsAt, type FrozenRow, type FrozenRowPlan } from './table-frozen-rows';

/** Stand-ins for the undrawn rows above and below the drawn ones. */
export const GAP_ABOVE = -1;
export const GAP_BELOW = -2;

/** Short tables draw every row, so the browser's own find still reaches all of them. */
const DRAW_ALL_ROWS = 100;
/** Rows drawn beyond each edge, so ordinary scrolling never catches up with drawing. */
const EXTRA_ROWS = 12;
/** The drawn range moves in steps, so most scroll events change nothing. */
const RANGE_STEP = 4;
/** Browsers stop laying out elements somewhere past 16 million pixels. */
const MAX_SCROLL_HEIGHT = 15_000_000;

const INITIAL_ROW_HEIGHT = 25;
const INITIAL_VIEW_HEIGHT = 450;
const HEIGHT_TOLERANCE = 0.25;
const CELL_PADDING = 4;

type RowKey = string | number;

type RowWindowSource = {
	count: () => number;
	/** Identifies a row across renders, so its measured height follows it. */
	keyAt: (index: number) => RowKey;
	plan: () => FrozenRowPlan;
};

/**
 * Draws only the rows in view of a table that scrolls inside its own area.
 *
 * Rows stay ordinary `<tr>`s in a native table, so columns still size themselves; the undrawn rows
 * are replaced by one tall gap row on each side. Rows held at an edge (see table-frozen-rows.ts)
 * stay drawn after they scroll out of range, and CSS keeps them in place.
 */
export class RowWindow {
	readonly #source: RowWindowSource;
	#scroller: HTMLElement | undefined;

	#scrollTop = $state(0);
	#viewHeight = $state(INITIAL_VIEW_HEIGHT);
	#headHeight = $state(0);
	#rowHeight = $state(INITIAL_ROW_HEIGHT);
	#printing = $state(false);

	/** Measured heights of rows that differ from `#rowHeight`. */
	readonly #ownHeights = new Map<RowKey, number>();
	#ownHeightsVersion = $state(0);
	#measured = false;
	#resets = $state(0);

	constructor(source: RowWindowSource) {
		this.#source = source;
	}

	/** Rows that fit in the tallest element a browser can scroll. */
	readonly count: number = $derived.by(() =>
		Math.min(this.#source.count(), Math.floor(MAX_SCROLL_HEIGHT / this.#rowHeight))
	);

	readonly #offsets: RowOffsets = $derived.by(() => {
		void this.#ownHeightsVersion;
		if (this.#ownHeights.size === 0) return new RowOffsets(this.count, this.#rowHeight);
		return new RowOffsets(this.count, this.#rowHeight, (index) =>
			this.#ownHeights.get(this.#source.keyAt(index))
		);
	});

	readonly #frozen = $derived.by(() =>
		frozenRowsAt(this.#source.plan(), this.#offsets, this.#scrollTop, this.#viewHeight)
	);

	readonly #range: { start: number; end: number } = $derived.by(
		keepUnlessChanged(() => {
			if (this.count <= DRAW_ALL_ROWS) return { start: 0, end: this.count };
			if (this.#printing) return { start: this.firstVisible, end: this.lastVisible + 1 };
			const first = this.#offsets.indexAt(this.#scrollTop) - EXTRA_ROWS;
			const last = this.#offsets.indexAt(this.#scrollTop + this.#viewHeight) + EXTRA_ROWS;
			return {
				start: Math.max(0, Math.floor(first / RANGE_STEP) * RANGE_STEP),
				end: Math.min(this.count, Math.ceil((last + 1) / RANGE_STEP) * RANGE_STEP)
			};
		})
	);

	/** Row indexes in document order, with a gap where rows are left out. */
	readonly drawn: number[] = $derived.by(
		keepUnlessChanged(() => {
			const { start, end } = this.#range;
			const drawn = this.#frozen.held.filter((index) => index < start);
			if (start > 0 && !this.#printing) drawn.push(GAP_ABOVE);
			for (let index = start; index < end; index++) drawn.push(index);
			if (end < this.count && !this.#printing) drawn.push(GAP_BELOW);
			drawn.push(...this.#frozen.held.filter((index) => index >= end));
			return drawn;
		})
	);

	/** Styles that hold drawn rows at an edge, by row index. */
	readonly #sticky: Record<number, string> = $derived.by(
		keepUnlessChanged(() => {
			const styles: Record<number, string> = {};
			if (this.#printing) return styles;
			for (const index of this.drawn) {
				const frozen = index >= 0 ? this.#frozen.stick(index) : undefined;
				if (frozen) styles[index] = this.#stickyStyle(frozen);
			}
			return styles;
		})
	);

	readonly scrollable: boolean = $derived.by(() => this.#offsets.total > this.#viewHeight + 1);
	readonly scrolled: boolean = $derived(this.#scrollTop > 0);

	/** The first and last row in view, not counting rows that only show because they are frozen. */
	readonly firstVisible: number = $derived.by(() => {
		let first = this.#offsets.indexAt(this.#scrollTop + this.#frozen.topHeight);
		while (this.#isInPlace(first - 1)) first--;
		return first;
	});
	readonly lastVisible: number = $derived.by(() => {
		const bottom = this.#scrollTop + this.#viewHeight - this.#frozen.bottomHeight;
		let last = this.#offsets.indexAt(Math.min(bottom, this.#offsets.total) - 1);
		while (this.#isInPlace(last + 1)) last++;
		return last;
	});

	/** Whether a frozen row is where it would be without freezing. */
	#isInPlace(index: number): boolean {
		if (!this.#frozen.held.includes(index)) return false;
		const top = this.#offsets.top(index);
		return (
			top >= this.#scrollTop - 1 &&
			top + this.#offsets.height(index) <= this.#scrollTop + this.#viewHeight + 1
		);
	}

	/** What covers the rows at each edge, so paging by keyboard and focus don't land under it. */
	readonly scrollPadding: string = $derived.by(
		() => `${this.#headHeight + this.#frozen.topHeight}px 0 ${this.#frozen.bottomHeight}px`
	);

	/** Where the label of a tall merged cell stays readable: below the header and frozen rows. */
	readonly labelTop: string = $derived.by(
		() => `${this.#headHeight + this.#frozen.topHeight + CELL_PADDING}px`
	);

	/** Whether rows are left out, so assistive technology needs to be told how many there are. */
	readonly partial: boolean = $derived(this.count > DRAW_ALL_ROWS);

	get range() {
		return this.#range;
	}

	gapHeight(gap: number): number {
		const { start, end } = this.#range;
		const heights = (indexes: number[]) =>
			indexes.reduce((sum, index) => sum + this.#offsets.height(index), 0);
		const { held } = this.#frozen;
		return gap === GAP_ABOVE
			? this.#offsets.top(start) - heights(held.filter((index) => index < start))
			: this.#offsets.total -
					this.#offsets.top(end) -
					heights(held.filter((index) => index >= end));
	}

	/** Whether a row is only drawn because it is frozen, away from the rows around it. */
	isHeldAway(index: number): boolean {
		return index >= 0 && (index < this.#range.start || index >= this.#range.end);
	}

	stickyStyle(index: number): string | undefined {
		return this.#sticky[index];
	}

	get printing() {
		return this.#printing;
	}

	get rowHeight() {
		return this.#rowHeight;
	}

	#stickyStyle({ edge, offset, order }: FrozenRow): string {
		// Above the frozen columns of ordinary rows (up to 22), below the header (60).
		const zIndex = `z-index: ${30 + order};`;
		return edge === 'top'
			? `top: ${this.#headHeight + offset}px; ${zIndex}`
			: // Rounding can leave a sliver of the rows behind showing below the last frozen row
				`bottom: ${offset}px; ${zIndex}${offset === 0 ? ' box-shadow: 0 1px var(--color-background);' : ''}`;
	}

	/** For `{@attach}` on the scrolling element. */
	readonly attach = (scroller: HTMLElement) => {
		this.#scroller = scroller;
		// A fullscreen view that opens again starts at the top, not where it was closed
		this.#scrollTop = scroller.scrollTop;
		const onScroll = () => {
			if (!this.#printing) this.#scrollTop = Math.max(0, scroller.scrollTop);
		};
		const onResize = () => {
			if (this.#printing) return;
			const headHeight = scroller.querySelector('thead')?.getBoundingClientRect().height ?? 0;
			this.#headHeight = headHeight;
			if (scroller.clientHeight > 0) this.#viewHeight = scroller.clientHeight - headHeight;
			this.#measureRows(scroller);
		};
		scroller.addEventListener('scroll', onScroll, { passive: true });
		const observer = new ResizeObserver(onResize);
		observer.observe(scroller);
		const table = scroller.querySelector('table');
		if (table) observer.observe(table);

		$effect(() => {
			void [this.drawn, this.#resets];
			untrack(() => this.#measureRows(scroller));
		});

		return () => {
			scroller.removeEventListener('scroll', onScroll);
			observer.disconnect();
			this.#scroller = undefined;
		};
	};

	/**
	 * Paper can't scroll, and the gaps would fill hundreds of blank pages: print the rows in view and
	 * the frozen ones, or every row of a short table.
	 */
	setPrinting(printing: boolean): void {
		if (printing === this.#printing) return;
		flushSync(() => (this.#printing = printing));
		if (!printing) this.#scrollTo(this.#scrollTop);
	}

	scrollToTop(): void {
		this.#scrollTo(0);
	}

	/** Rows changed identity (new data or order): start over at the top. */
	reset(): void {
		this.#ownHeights.clear();
		this.#ownHeightsVersion++;
		this.#measured = false;
		this.#resets++;
		this.#scrollTo(0);
	}

	/**
	 * Where to scroll so a held row's group starts right below it, or undefined if the row is
	 * already in its own place. Collapsing a group from its held row would otherwise leave the
	 * reader somewhere in the groups that follow.
	 */
	restingPlace(index: number): (() => void) | undefined {
		const frozen = this.#frozen.stick(index);
		if (frozen?.edge !== 'top') return undefined;
		const scrollTop = this.#offsets.top(index) - frozen.offset;
		return scrollTop < this.#scrollTop ? () => this.#scrollTo(scrollTop) : undefined;
	}

	#scrollTo(scrollTop: number): void {
		if (this.#scroller) this.#scroller.scrollTop = scrollTop;
		this.#scrollTop = scrollTop;
	}

	#measureRows(scroller: HTMLElement): void {
		if (this.#printing) return;
		const heights = new Map<number, number>();
		for (const row of scroller.querySelector('table')?.tBodies[0]?.rows ?? []) {
			if (row.dataset.row === undefined) continue;
			const { height } = row.getBoundingClientRect();
			if (height > 0) heights.set(Number(row.dataset.row), height);
		}
		if (heights.size === 0) return;

		const usual = mostCommon(heights.values());
		const uniform = [...heights.values()].every((h) => Math.abs(h - usual) <= HEIGHT_TOLERANCE);
		const anchor = this.#offsets.indexAt(this.#scrollTop);
		const anchorTop = this.#offsets.top(anchor);
		let changed = false;

		if (Math.abs(usual - this.#rowHeight) > HEIGHT_TOLERANCE && (!this.#measured || uniform)) {
			this.#rowHeight = usual;
			this.#ownHeights.clear();
			changed = true;
		}
		this.#measured = true;

		for (const [index, height] of heights) {
			const key = this.#source.keyAt(index);
			const known = this.#ownHeights.get(key) ?? this.#rowHeight;
			if (Math.abs(height - known) <= HEIGHT_TOLERANCE) continue;
			if (Math.abs(height - this.#rowHeight) <= HEIGHT_TOLERANCE) this.#ownHeights.delete(key);
			else this.#ownHeights.set(key, height);
			changed = true;
		}
		if (!changed) return;
		this.#ownHeightsVersion++;

		// Rows above the view turned out taller or shorter than assumed: keep what's in view still.
		const shift = this.#offsets.top(anchor) - anchorTop;
		if (this.#scrollTop === 0 || Math.abs(shift) < 1) return;
		const scrollTop = this.#scrollTop + shift;
		this.#scrollTop = scrollTop;
		// Browsers don't scroll past the end, so the table has to grow to its new height first
		tick().then(() => {
			if (this.#scroller && this.#scrollTop === scrollTop) this.#scroller.scrollTop = scrollTop;
		});
	}
}

/** Not rounded: over thousands of rows, a hundredth of a pixel would add up. */
function mostCommon(values: Iterable<number>): number {
	const counts = new Map<number, number>();
	let best = 0;
	let bestCount = 0;
	for (const value of values) {
		const rounded = Math.round(value * 100);
		const count = (counts.get(rounded) ?? 0) + 1;
		counts.set(rounded, count);
		if (count > bestCount) [best, bestCount] = [value, count];
	}
	return best;
}
