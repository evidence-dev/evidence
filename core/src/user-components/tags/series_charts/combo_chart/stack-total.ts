import type { BarSeriesOption } from 'echarts';
import { escapeHtml } from '../../../common/tooltip-fields';

/**
 * Stack totals (`data_labels={ show_stacked_total=true }`).
 *
 * Each stack that wants a total gets one extra, zero-height bar series in the
 * same stack. ECharts stacks only the series the legend leaves visible, so
 * that bar always sits on top of what is drawn, and its label marks the spot
 * for the total. The label text is the sum of the visible members, so hiding
 * a series in the legend lowers the label and updates the number.
 */

/** Prefix of the `id` (and `name`) of every total-carrying series. */
export const STACK_TOTAL_SERIES_ID_PREFIX = '__stack_total__:';

/** Extra space above the plot (vertical) so a total on the tallest bar is not clipped. */
export const STACK_TOTAL_HEADROOM_PX = 16;

const LABEL_DISTANCE_PX = 6;
/** Totals render this much larger than the segment labels. */
const LABEL_SIZE_BUMP_PX = 2;
const DEFAULT_SEGMENT_LABEL_SIZE_PX = 11;
/** Matches the halo on axis titles (echarts-themes.ts). */
const HALO_WIDTH_PX = 3;

/** True for the helper series that carries a stack total (legend and tooltip skip it). */
export function isStackTotalSeries(series: unknown): boolean {
	if (typeof series !== 'object' || series === null || !('id' in series)) return false;
	return typeof series.id === 'string' && series.id.startsWith(STACK_TOTAL_SERIES_ID_PREFIX);
}

/** One stacked series, as the total needs it: its legend name and value per position. */
export type StackMember = {
	name: string;
	values: ReadonlyMap<string, number>;
};

/**
 * Reads x and y from one combo-chart data item: a bare `[x, y, ...]` tuple, or
 * `{ value: [x, y, ...] }` (tooltip_fields and gap-filled points). Null for
 * anything without a finite y.
 */
export function readComboPoint(item: unknown): { x: unknown; y: number } | null {
	let tuple: unknown[] | null = null;
	if (Array.isArray(item)) tuple = item;
	else if (
		typeof item === 'object' &&
		item !== null &&
		'value' in item &&
		Array.isArray(item.value)
	)
		tuple = item.value;
	if (!tuple) return null;
	const y = Number(tuple[1]);
	if (tuple[1] === null || tuple[1] === undefined || !Number.isFinite(y)) return null;
	return { x: tuple[0], y };
}

/** Sum of the members at `key`, skipping series hidden in the legend. */
export function sumVisibleMembers(
	members: readonly StackMember[],
	key: string,
	hidden: ReadonlySet<string>
): number {
	let total = 0;
	for (const member of members) {
		if (hidden.has(member.name)) continue;
		total += member.values.get(key) ?? 0;
	}
	return total;
}

/**
 * The zero-height bar series that carries one stack's total label. `data`
 * must line up with the stack's own data (same x values or same category
 * order); `formatTotal` returns the label text for one data point.
 * `haloColor` is the chart background: the total gets an outline in it (as
 * legacy Evidence did), so gridlines, lines and bar edges under the text are
 * cut away instead of running through it.
 */
export function createStackTotalSeries(options: {
	stack: string;
	data: BarSeriesOption['data'];
	orientation: 'vertical' | 'horizontal';
	segmentLabelSize?: number;
	haloColor: string;
	formatTotal: (params: { value?: unknown; dataIndex: number }) => string;
}): BarSeriesOption {
	const id = `${STACK_TOTAL_SERIES_ID_PREFIX}${options.stack}`;
	return {
		id,
		name: id,
		type: 'bar',
		stack: options.stack,
		data: options.data,
		silent: true,
		// Above the bars and their segment labels.
		z: 10,
		itemStyle: { color: 'transparent' },
		emphasis: { disabled: true },
		tooltip: { show: false },
		label: {
			show: true,
			position: options.orientation === 'vertical' ? 'top' : 'right',
			distance: LABEL_DISTANCE_PX,
			fontSize: (options.segmentLabelSize ?? DEFAULT_SEGMENT_LABEL_SIZE_PX) + LABEL_SIZE_BUMP_PX,
			fontWeight: 800,
			textBorderColor: options.haloColor,
			textBorderWidth: HALO_WIDTH_PX,
			// ECharts' callback params are a wide union; we only read value + dataIndex.
			formatter: (params) => options.formatTotal(params)
		},
		// Totals always show; segment labels give way to them, not the reverse.
		labelLayout: { hideOverlap: false }
	};
}

/**
 * Pixels a horizontal chart needs on its right edge so the longest total
 * label fits past the longest bar.
 */
export function stackTotalRightGutterPx(labels: readonly string[], segmentLabelSize?: number) {
	const longest = labels.reduce((max, label) => Math.max(max, label.length), 0);
	if (longest === 0) return 0;
	const fontSize = (segmentLabelSize ?? DEFAULT_SEGMENT_LABEL_SIZE_PX) + LABEL_SIZE_BUMP_PX;
	// ~0.65em per bold digit, plus the label's gap from the bar.
	return Math.ceil(longest * fontSize * 0.65) + LABEL_DISTANCE_PX + 4;
}

/** Tooltip markup: a divider spanning the 2-column tooltip grid. */
export const TOOLTIP_DIVIDER = '<div class="border-border col-span-2 my-1 border-t"></div>';

/** Tooltip markup: the bold Total row that closes a stack's group. */
export function tooltipTotalRow(label: string, formattedTotal: string): string {
	return `
		<span class="font-bold">${escapeHtml(label)}</span>
		<span class="text-right font-bold">${escapeHtml(formattedTotal)}</span>
	`;
}
