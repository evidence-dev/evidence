/**
 * Which total and subtotal rows stay in view while a table scrolls.
 *
 * - Grand totals are always in view, at the edge `total_position` puts them.
 * - The subtotals of the group being scrolled through stay in view at the edge they belong to:
 *   above their rows when subtotals come first, below them when they come last. Outer groups
 *   sit at the outside, so nested groups stack in the order they are read.
 */

import type { RowOffsets } from './table-row-offsets';

const KEY_SEPARATOR = '|~|';
const GROUPED = '[[GROUPED]]';

/** Frozen subtotals may cover this much of the visible rows; deeper levels scroll as usual. */
const MAX_FROZEN_SHARE = 0.4;

type FreezableRow = {
	render_type?: string;
	__dimKey?: string;
};

export type FrozenRowPlan = {
	leadingTotals: number;
	trailingTotals: number;
	subtotalEdge: 'top' | 'bottom';
	/**
	 * Per subtotal level, outermost first: the subtotal row of the group each row is in, or -1.
	 * A subtotal without visible rows (a collapsed group) has nothing to stay in view for.
	 */
	levels: Int32Array[];
};

export type FrozenRow = {
	edge: 'top' | 'bottom';
	/** Distance from the edge of the visible rows. */
	offset: number;
	/** Stacking order: outer levels cover inner ones, and a group covers the one it replaces. */
	order: number;
};

export type FrozenRows = {
	/** Rows in view at an edge, whether or not they have been scrolled past. */
	held: number[];
	topHeight: number;
	bottomHeight: number;
	/** How a row in the drawn range sticks, or undefined when it scrolls as usual. */
	stick(index: number): FrozenRow | undefined;
};

export function planFrozenRows(
	rows: readonly FreezableRow[],
	options: {
		totals: boolean;
		subtotals: boolean;
		subtotalEdge: 'top' | 'bottom';
	}
): FrozenRowPlan {
	const { totals, subtotals, subtotalEdge } = options;
	let leadingTotals = 0;
	let trailingTotals = 0;
	if (totals) {
		while (rows[leadingTotals]?.render_type === 'row_total') leadingTotals++;
		while (
			rows.length - trailingTotals > leadingTotals &&
			rows[rows.length - 1 - trailingTotals].render_type === 'row_total'
		) {
			trailingTotals++;
		}
	}

	const levels: Int32Array[] = [];
	if (subtotals) {
		const step = subtotalEdge === 'top' ? 1 : -1;
		rows.forEach((row, index) => {
			if (row.render_type !== 'row_subtotal' || !row.__dimKey) return;
			const level = row.__dimKey.split(KEY_SEPARATOR).indexOf(GROUPED);
			if (level <= 0) return;
			const groupPrefix = row.__dimKey.slice(0, row.__dimKey.indexOf(KEY_SEPARATOR + GROUPED));
			const inGroup = (i: number) => rows[i]?.__dimKey?.startsWith(groupPrefix + KEY_SEPARATOR);
			if (!inGroup(index + step)) return;
			while (levels.length < level) levels.push(new Int32Array(rows.length).fill(-1));
			for (let i = index; inGroup(i); i += step) levels[level - 1][i] = index;
		});
	}
	return { leadingTotals, trailingTotals, subtotalEdge, levels };
}

/** `scrollTop` and `viewHeight` cover the area below the table's header. */
export function frozenRowsAt(
	plan: FrozenRowPlan,
	offsets: RowOffsets,
	scrollTop: number,
	viewHeight: number
): FrozenRows {
	const { count, rowHeight } = offsets;
	const { leadingTotals, trailingTotals, subtotalEdge } = plan;
	const levels = plan.levels.slice(0, Math.floor((viewHeight * MAX_FROZEN_SHARE) / rowHeight));

	const held = new Map<number, FrozenRow>();
	let topHeight = 0;
	let bottomHeight = 0;
	const totalsOrder = 2 * levels.length + 1;
	for (let i = 0; i < Math.min(leadingTotals, count); i++) {
		held.set(i, { edge: 'top', offset: topHeight, order: totalsOrder });
		topHeight += offsets.height(i);
	}
	for (let i = count - 1; i >= Math.max(leadingTotals, count - trailingTotals); i--) {
		held.set(i, { edge: 'bottom', offset: bottomHeight, order: totalsOrder });
		bottomHeight += offsets.height(i);
	}

	const atTop = subtotalEdge === 'top';
	/** Where a subtotal of each level comes to rest, whether or not its group is in view yet. */
	const slots: number[] = [atTop ? topHeight : bottomHeight];
	for (const [depth, groupOf] of levels.entries()) {
		const stacked = atTop ? topHeight : bottomHeight;
		// The row next to what is already frozen decides which group is being scrolled through.
		const y = atTop ? scrollTop + stacked : scrollTop + viewHeight - stacked - 1;
		const index = y < offsets.total ? groupOf[offsets.indexAt(y)] : -1;
		slots.push(slots[depth] + (index >= 0 ? offsets.height(index) : rowHeight));
		if (index < 0) continue;
		held.set(index, {
			edge: subtotalEdge,
			offset: stacked,
			order: 2 * (levels.length - depth) - 1
		});
		if (atTop) topHeight += offsets.height(index);
		else bottomHeight += offsets.height(index);
	}

	// Subtotals still on their way to the edge stick there on arrival, without waiting for a redraw.
	const arriving = atTop
		? offsets.indexAt(scrollTop + topHeight)
		: offsets.indexAt(scrollTop + viewHeight - bottomHeight - 1);
	const stick = (index: number): FrozenRow | undefined => {
		const frozen = held.get(index);
		if (frozen) return frozen;
		if (atTop ? index < arriving : index > arriving) return undefined;
		const depth = levels.findIndex((groupOf) => groupOf[index] === index);
		if (depth < 0) return undefined;
		return {
			edge: subtotalEdge,
			offset: slots[depth],
			order: 2 * (levels.length - depth)
		};
	};

	return {
		held: [...held.keys()].sort((a, b) => a - b),
		topHeight,
		bottomHeight,
		stick
	};
}
