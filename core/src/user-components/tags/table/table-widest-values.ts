/**
 * The values that decide how wide each column gets.
 *
 * A scrolling table only draws the cells in view, and a column is as wide as its widest drawn cell,
 * so columns would keep changing width as cells come and go. Putting each column's widest values in
 * its header, invisibly, gives it its final width from the start.
 */

/** Letters differ in width, so the longest text isn't always the widest: keep the runners-up. */
const CANDIDATES = 3;
/** Commas and points are narrower than digits, so a slightly shorter number can be wider. */
const PUNCTUATION = 2;

type Row = Record<string, unknown>;

export type WideValue = { text: string; bold: boolean };

/** A column's longest texts and numbers, or a date in every month, as `format` shows them. */
export function findWidestValues<R extends Row>(
	rows: readonly R[],
	column: string,
	format: (row: R) => string
): WideValue[] {
	// Totals are bold and usually the largest numbers, so they are measured on their own.
	const plain = new Candidates<R>(column);
	const bold = new Candidates<R>(column);
	for (const row of rows) {
		const isTotal = row.render_type === 'row_total' || row.render_type === 'row_subtotal';
		(isTotal ? bold : plain).add(row);
	}
	return [
		...plain.texts(format).map((text) => ({ text, bold: false })),
		...bold.texts(format).map((text) => ({ text, bold: true }))
	];
}

class Candidates<R extends Row> {
	readonly #column: string;
	readonly #longest: { row: R; text: string }[] = [];
	/**
	 * The smallest and largest number of every length. Formats can write 3,723 out but shorten 9,971
	 * to 10k and 108,000 to 108k, so the largest number isn't always the widest.
	 */
	readonly #byDigits = new Map<number, { smallest: R; largest: R; min: number; max: number }>();
	/** Dates are all equally long until they are formatted, when the month's name sets the width. */
	readonly #byMonth = new Map<number, { row: R; day: number }>();

	constructor(column: string) {
		this.#column = column;
	}

	add(row: R): void {
		const value = row[this.#column];
		if (value === null || value === undefined) return;
		if (typeof value === 'number') {
			const size = Math.abs(value);
			const digits = size < 1 ? 1 : Math.floor(Math.log10(size)) + 1;
			const key = value < 0 ? -digits : digits;
			const current = this.#byDigits.get(key);
			if (!current) this.#byDigits.set(key, { smallest: row, largest: row, min: size, max: size });
			else if (size < current.min) Object.assign(current, { smallest: row, min: size });
			else if (size > current.max) Object.assign(current, { largest: row, max: size });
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

	texts(textOf: (row: R) => string): string[] {
		const texts = this.#longest.map(({ row }) => textOf(row));
		const dates = [...this.#byMonth.values()].map(({ row }) => textOf(row));
		return [...new Set([...texts, ...dates, ...this.#numbers(textOf)])];
	}

	/** Digits are all equally wide, so one number of every shape will do. */
	#numbers(textOf: (row: R) => string): string[] {
		const byShape = new Map<string, string>();
		for (const { smallest, largest } of this.#byDigits.values()) {
			for (const text of [textOf(smallest), textOf(largest)]) {
				byShape.set(text.replace(/\d/g, '0'), text);
			}
		}
		const longest = Math.max(0, ...[...byShape.keys()].map((shape) => shape.length));
		return [...byShape.values()].filter((text) => text.length >= longest - PUNCTUATION);
	}
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:$|[T ])/;

function toDate(value: unknown): Date | undefined {
	if (typeof value === 'string' && !ISO_DATE.test(value)) return undefined;
	if (typeof value !== 'string' && !(value instanceof Date)) return undefined;
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? undefined : date;
}
