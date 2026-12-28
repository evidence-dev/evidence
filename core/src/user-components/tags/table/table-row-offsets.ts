/**
 * Where each row of a scrolling table sits, in pixels from the first row.
 *
 * Almost every table has one row height, so only rows that differ from it are stored; without any,
 * both lookups are plain arithmetic and a 100,000 row table costs nothing to position.
 */
export class RowOffsets {
	readonly count: number;
	readonly rowHeight: number;
	/** Top of each row, plus the total height at the end. Only built when some row has its own height. */
	readonly #tops: Float64Array | undefined;

	constructor(count: number, rowHeight: number, ownHeight?: (index: number) => number | undefined) {
		this.count = count;
		this.rowHeight = rowHeight;
		if (!ownHeight) return;
		const tops = new Float64Array(count + 1);
		for (let i = 0; i < count; i++) tops[i + 1] = tops[i] + (ownHeight(i) ?? rowHeight);
		this.#tops = tops;
	}

	get total(): number {
		return this.top(this.count);
	}

	top(index: number): number {
		return this.#tops ? this.#tops[index] : index * this.rowHeight;
	}

	height(index: number): number {
		return this.top(index + 1) - this.top(index);
	}

	/** The row at `y`, clamped to the first and last row. */
	indexAt(y: number): number {
		const last = Math.max(0, this.count - 1);
		if (y <= 0) return 0;
		if (!this.#tops) return Math.min(last, Math.floor(y / this.rowHeight));
		let low = 0;
		let high = last;
		while (low < high) {
			const middle = (low + high + 1) >> 1;
			if (this.#tops[middle] <= y) low = middle;
			else high = middle - 1;
		}
		return low;
	}
}
