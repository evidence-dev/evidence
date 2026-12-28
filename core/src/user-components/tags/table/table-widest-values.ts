/**
 * The values that decide how wide each column gets.
 *
 * A scrolling table only draws the rows in view, and a column is as wide as its widest drawn cell,
 * so columns would keep changing width as rows come and go. Putting each column's widest values in
 * its header, invisibly, gives it its final width from the start.
 */

/** Letters differ in width, so the longest text isn't always the widest: keep the runners-up. */
const CANDIDATES = 3;

type Row = Record<string, unknown>;

export type WideValue<R extends Row = Row> = { row: R; bold: boolean };

/** Rows holding each column's longest text, lowest and highest number, or a date in every month. */
export function findWidestValues<R extends Row>(
	rows: readonly R[],
	columns: readonly string[]
): Map<string, WideValue<R>[]> {
	const widest = new Map<string, WideValue<R>[]>();
	for (const column of columns) {
		// Totals are bold and usually the largest numbers, so they are measured on their own.
		const plain = new Candidates<R>(column);
		const bold = new Candidates<R>(column);
		for (const row of rows) {
			const isTotal = row.render_type === 'row_total' || row.render_type === 'row_subtotal';
			(isTotal ? bold : plain).add(row);
		}
		widest.set(column, [
			...plain.rows().map((row) => ({ row, bold: false })),
			...bold.rows().map((row) => ({ row, bold: true }))
		]);
	}
	return widest;
}

class Candidates<R extends Row> {
	readonly #column: string;
	readonly #longest: { row: R; text: string }[] = [];
	#lowest: R | undefined;
	#highest: R | undefined;
	/** Dates are all equally long until they are formatted, when the month's name sets the width. */
	readonly #byMonth = new Map<number, { row: R; day: number }>();

	constructor(column: string) {
		this.#column = column;
	}

	add(row: R): void {
		const value = row[this.#column];
		if (value === null || value === undefined) return;
		if (typeof value === 'number') {
			if (!this.#lowest || value < Number(this.#lowest[this.#column])) this.#lowest = row;
			if (!this.#highest || value > Number(this.#highest[this.#column])) this.#highest = row;
			return;
		}
		const date = toDate(value);
		if (date) {
			const month = date.getUTCMonth();
			const day = date.getUTCDate();
			const current = this.#byMonth.get(month);
			if (!current || (current.day < 10 && day >= 10)) this.#byMonth.set(month, { row, day });
			return;
		}
		const text = String(value);
		const shortest = this.#longest[CANDIDATES - 1];
		if (shortest && text.length <= shortest.text.length) return;
		if (this.#longest.some((candidate) => candidate.text === text)) return;
		this.#longest.push({ row, text });
		this.#longest.sort((a, b) => b.text.length - a.text.length);
		this.#longest.length = Math.min(this.#longest.length, CANDIDATES);
	}

	rows(): R[] {
		const rows = new Set(this.#longest.map(({ row }) => row));
		for (const { row } of this.#byMonth.values()) rows.add(row);
		if (this.#lowest) rows.add(this.#lowest);
		if (this.#highest) rows.add(this.#highest);
		return [...rows];
	}
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:$|[T ])/;

function toDate(value: unknown): Date | undefined {
	if (typeof value === 'string' && !ISO_DATE.test(value)) return undefined;
	if (typeof value !== 'string' && !(value instanceof Date)) return undefined;
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? undefined : date;
}
