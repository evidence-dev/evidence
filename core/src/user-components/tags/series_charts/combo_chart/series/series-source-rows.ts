import type { DataPoint } from '../../../../types';

// Keyed off the option object so `lodash.merge` copies never deep-clone the rows; index-aligned with `data`.
const rowsBySeries = new WeakMap<object, readonly DataPoint[]>();

export function setSeriesSourceRows(series: object, rows: readonly DataPoint[]): void {
	rowsBySeries.set(series, rows);
}

export function getSeriesSourceRows(series: object | undefined): readonly DataPoint[] | undefined {
	return series ? rowsBySeries.get(series) : undefined;
}

// Gap-filled rows have no data behind them; expanding a range into marks must skip them or chips list empty combinations.
const placeholderRows = new WeakSet<object>();

export function markPlaceholderRows(all: readonly DataPoint[], real: ReadonlySet<DataPoint>): void {
	for (const row of all) if (!real.has(row)) placeholderRows.add(row);
}

export function isPlaceholderRow(row: object): boolean {
	return placeholderRows.has(row);
}
