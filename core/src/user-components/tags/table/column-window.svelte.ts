import { keepUnlessChanged } from './keep-unless-changed';

/** Drawn beyond each side of the view, so ordinary scrolling never catches up with drawing. */
const EXTRA_WIDTH = 300;
/** Enough for the first move, while nobody has scrolled sideways yet. */
const INITIAL_EXTRA_WIDTH = 100;
/** The drawn range moves in steps, so most scroll events change nothing. */
const STEP = 100;
/** Leaving out fewer columns than this saves too little to be worth redrawing rows for. */
const MIN_GAP = 3;

type Column = { tableColumnIndex: number };

/** Stands in for neighboring columns that aren't drawn, as one cell that spans them. */
export type ColumnGap<C extends Column = Column> = {
	/** How many columns it spans. */
	gap: number;
	/** The first of them, for the look of the cell. */
	column: C;
	/** Negative, so it never equals that of a column. */
	tableColumnIndex: number;
};

type ColumnWindowSource<C> = {
	columns: () => readonly C[];
	/** Whether a column can be left out: its header alone must keep it at its width. */
	canSkip: (column: C) => boolean;
	enabled: () => boolean;
};

/**
 * Draws only the columns in view of a scrolling table that is wider than its area.
 *
 * The header always has every column, and holds each at the width of its widest value
 * (table-widest-values.ts), so columns stay where they are when their cells come and go.
 */
export class ColumnWindow<C extends Column> {
	readonly #source: ColumnWindowSource<C>;

	#scrollLeft = $state(0);
	#viewWidth = $state(0);
	#extraWidth = $state(INITIAL_EXTRA_WIDTH);
	/** Width of each header cell. */
	#widths = $state.raw<number[]>([]);

	constructor(source: ColumnWindowSource<C>) {
		this.#source = source;
	}

	/** The first and last column in or near the view. */
	readonly #range: { first: number; last: number } = $derived.by(
		keepUnlessChanged(() => {
			const all = { first: 0, last: Infinity };
			const known = this.#widths.length >= this.#source.columns().length && this.#viewWidth > 0;
			if (!known || !this.#source.enabled()) return all;

			const left = Math.floor(this.#scrollLeft / STEP) * STEP - this.#extraWidth;
			const right = left + STEP + this.#viewWidth + 2 * this.#extraWidth;
			let first = 0;
			let last = 0;
			let edge = 0;
			for (const [index, width] of this.#widths.entries()) {
				if (edge + width <= left) first = index + 1;
				if (edge < right) last = index;
				edge += width;
			}
			return { first, last };
		})
	);

	/** Columns to draw cells for, with a gap where columns are left out. */
	readonly drawn: readonly (C | ColumnGap<C>)[] = $derived.by(() => {
		const { first, last } = this.#range;
		const drawn: (C | ColumnGap<C>)[] = [];
		let skipped: C[] = [];
		const closeGap = () => {
			if (skipped.length < MIN_GAP) drawn.push(...skipped);
			else {
				// Named after its fixed end: the other end moves while scrolling
				const isBefore = skipped[0].tableColumnIndex < first;
				const named = isBefore ? skipped[0] : skipped[skipped.length - 1];
				drawn.push({
					gap: skipped.length,
					column: skipped[0],
					tableColumnIndex: -1 - named.tableColumnIndex
				});
			}
			skipped = [];
		};
		for (const column of this.#source.columns()) {
			const { tableColumnIndex: index } = column;
			const inView = index >= first && index <= last;
			if (!inView && this.#source.canSkip(column)) {
				skipped.push(column);
				continue;
			}
			closeGap();
			drawn.push(column);
		}
		closeGap();
		return drawn;
	});

	/** For `{@attach}` on the scrolling element. */
	readonly attach = (scroller: HTMLElement) => {
		// Reads no state: this runs in an effect, which would start over with every scroll event
		const onScroll = () => {
			const scrollLeft = Math.max(0, scroller.scrollLeft);
			this.#scrollLeft = scrollLeft;
			if (scrollLeft > 0) this.#extraWidth = EXTRA_WIDTH;
		};
		const onResize = () => {
			this.#viewWidth = scroller.clientWidth;
			this.#widths = Array.from(
				scroller.querySelectorAll('thead tr:last-child > th'),
				(header) => header.getBoundingClientRect().width
			);
		};
		onScroll();
		scroller.addEventListener('scroll', onScroll, { passive: true });
		const observer = new ResizeObserver(onResize);
		observer.observe(scroller);
		const table = scroller.querySelector('table');
		if (table) observer.observe(table);
		return () => {
			scroller.removeEventListener('scroll', onScroll);
			observer.disconnect();
		};
	};
}
