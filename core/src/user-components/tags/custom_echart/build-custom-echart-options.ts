import type { EChartsOption } from 'echarts';

type UnknownRecord = Record<string, unknown>;

/**
 * Default grid (chart-area padding). Tighter than ECharts' built-in defaults
 * because:
 * - Title is rendered OUTSIDE the chart area (via the platform's `title`
 *   attribute → ComponentTitle), so the chart shouldn't reserve space at the
 *   top for an internal title.
 * - A legend is typically absent.
 * - The chart should fill its container, not leave space for chrome that
 *   isn't there.
 *
 * Built-in chart components (combo_chart, etc.) compute their own grid per
 * chart with awareness of axis label sizes and similar; custom_echart goes
 * straight to ECharts which would otherwise fall back to its own defaults
 * (assuming title + legend take space). The author's `grid` keys override
 * these defaults via spread, so `grid: { top: 60 }` keeps our left/right/bottom
 * defaults and just bumps top.
 *
 * containLabel: true keeps axis labels from overflowing the box regardless,
 * which means these padding values can stay small without clipping labels.
 */
const DEFAULT_GRID = {
	left: 8,
	right: 16,
	top: 16,
	bottom: 24,
	containLabel: true
} as const;

/**
 * Combines the user's raw echarts config with query results by injecting the
 * rows as the first dataset's `source`, so series reference columns via `encode`.
 *
 * Extra datasets in the user's config are preserved (after the query dataset)
 * so dataset transforms keep working, and any other key on the first dataset
 * (e.g. `dimensions`) wins over our defaults — but `source` always comes from
 * the query, since `data` is what ties the chart to filters and variables.
 */
export interface BuildCustomEchartOptionsOpts {
	/**
	 * When set, an author-declared `tooltip` object is rendered on <body>
	 * (`appendToBody`) so the host page's overflow-hidden chart wrapper can't
	 * clip it, and this CSS is appended to its `extraCssText` (floating-chat
	 * elevation). Author keys still win. Omit in the sandboxed iframe, where the
	 * iframe body *is* the chart box and there's nothing to escape.
	 */
	hostTooltipExtraCssText?: string;
	/** Fade the rows outside a cross-filter selection; omit when nothing is selected. */
	crossFilterHighlight?: CrossFilterHighlight;
}

/** Which rows (by index into the query result) a peer selection keeps at full opacity. */
export interface CrossFilterHighlight {
	selected: ReadonlySet<number>;
	dimOpacity: number;
}

/**
 * Synthetic dataset dimension carrying the per-row selected flag. Dataset-driven series
 * have no `data` items to style one by one, so a hidden piecewise visualMap on this
 * dimension fades the unselected rows instead, which keeps `params.data` (and the
 * author's tooltip formatters) the untouched query row.
 */
export const CROSS_FILTER_SELECTED_DIMENSION = '__evidence_selected';

export function buildCustomEchartOptions(
	config: UnknownRecord,
	rows: unknown[],
	columnNames: string[],
	opts: BuildCustomEchartOptionsOpts = {}
): EChartsOption {
	const {
		dataset: userDataset,
		grid: userGrid,
		tooltip: userTooltip,
		visualMap: userVisualMap,
		...rest
	} = config;
	// A clash on the reserved name is reported by crossFilterHighlightGap; here the author's column is left as is.
	const highlight = crossFilterDimensionTaken(config, columnNames)
		? undefined
		: opts.crossFilterHighlight;
	if (highlight) {
		rows = rows.map((row, i) =>
			row !== null && typeof row === 'object' && !Array.isArray(row)
				? { ...row, [CROSS_FILTER_SELECTED_DIMENSION]: highlight.selected.has(i) ? 1 : 0 }
				: row
		);
		columnNames = [...columnNames, CROSS_FILTER_SELECTED_DIMENSION];
	}

	const userDatasets =
		userDataset == null
			? [{}]
			: Array.isArray(userDataset)
				? (userDataset as UnknownRecord[])
				: [userDataset as UnknownRecord];

	const [first = {}, ...others] = userDatasets;

	// Explicit dimensions keep column order stable and tolerate nulls in the
	// first row, which echarts' auto-detection does not.
	const dataset = [{ dimensions: columnNames, ...first, source: rows }, ...others];
	// An author-declared dimension list must still name the selected flag for the visualMap to find it.
	if (
		highlight &&
		Array.isArray(first.dimensions) &&
		!first.dimensions.includes(CROSS_FILTER_SELECTED_DIMENSION)
	) {
		dataset[0] = {
			...dataset[0],
			dimensions: [...first.dimensions, CROSS_FILTER_SELECTED_DIMENSION]
		};
	}

	// Merge grid: defaults supply the floor, user-provided keys win on top.
	// If the author supplied an array (multi-grid layout), they're doing
	// advanced layout and we don't second-guess them.
	const grid = Array.isArray(userGrid)
		? userGrid
		: { ...DEFAULT_GRID, ...((userGrid as UnknownRecord | undefined) ?? {}) };

	const tooltip = withHostTooltipDefaults(userTooltip, opts.hostTooltipExtraCssText);
	const visualMap = withCrossFilterVisualMap(userVisualMap, rest.series, highlight);

	return {
		...rest,
		...(tooltip !== undefined && { tooltip }),
		...(visualMap !== undefined && { visualMap }),
		grid,
		dataset
	} as EChartsOption;
}

function seriesList(series: unknown): unknown[] {
	return Array.isArray(series) ? series : series ? [series] : [];
}

// Only series reading the query dataset carry the selected flag; a series with its own `data` is left alone.
function seriesReadingDataset(series: unknown): number[] {
	return seriesList(series).flatMap((s, i) =>
		s !== null && typeof s === 'object' && !Array.isArray((s as UnknownRecord).data) ? [i] : []
	);
}

/**
 * Why a selection could not be highlighted on this config, if it could not: every series
 * brings its own `data`, so none carries the selected flag. Reported once when the chart
 * is a cross-filter source, since otherwise the author sees clicks select and nothing fade.
 */
export function crossFilterHighlightGap(
	config: UnknownRecord,
	columnNames: readonly string[] = []
): string | undefined {
	if (crossFilterDimensionTaken(config, columnNames)) {
		return `cross_filter_columns is set, but "${CROSS_FILTER_SELECTED_DIMENSION}" is already a column of this chart, so selections cannot be highlighted on it. Rename that column; the name is reserved for the selected flag.`;
	}
	const series = seriesList(config.series);
	if (series.length === 0 || seriesReadingDataset(config.series).length > 0) return undefined;
	return 'cross_filter_columns is set, but every series has its own `data`, so selections cannot be highlighted on this chart. Read the query through the dataset instead (`encode: { x: "column", y: "column" }` with no `data` on the series).';
}

// The query or the author's first dataset already has a column by the reserved name: writing the flag over it would change their data.
function crossFilterDimensionTaken(config: UnknownRecord, columnNames: readonly string[]): boolean {
	if (columnNames.includes(CROSS_FILTER_SELECTED_DIMENSION)) return true;
	const first = Array.isArray(config.dataset) ? config.dataset[0] : config.dataset;
	const dimensions =
		first !== null && typeof first === 'object' ? (first as UnknownRecord).dimensions : undefined;
	return (
		Array.isArray(dimensions) &&
		dimensions.some(
			(d) =>
				d === CROSS_FILTER_SELECTED_DIMENSION ||
				(d !== null &&
					typeof d === 'object' &&
					(d as UnknownRecord).name === CROSS_FILTER_SELECTED_DIMENSION)
		)
	);
}

function withCrossFilterVisualMap(
	userVisualMap: unknown,
	series: unknown,
	highlight: CrossFilterHighlight | undefined
): unknown {
	if (!highlight) return userVisualMap;
	const seriesIndex = seriesReadingDataset(series);
	if (seriesIndex.length === 0) return userVisualMap;
	const existing = Array.isArray(userVisualMap)
		? userVisualMap
		: userVisualMap
			? [userVisualMap]
			: [];
	return [
		...existing,
		{
			type: 'piecewise',
			show: false,
			dimension: CROSS_FILTER_SELECTED_DIMENSION,
			pieces: [{ value: 1 }],
			inRange: { colorAlpha: 1 },
			outOfRange: { colorAlpha: highlight.dimOpacity },
			seriesIndex
		}
	];
}

function withHostTooltipDefaults(userTooltip: unknown, extraCssText: string | undefined): unknown {
	const isPlainObject =
		typeof userTooltip === 'object' && userTooltip !== null && !Array.isArray(userTooltip);
	if (extraCssText === undefined || !isPlainObject) return userTooltip;

	const authored = userTooltip as UnknownRecord;
	const authoredCss = typeof authored.extraCssText === 'string' ? authored.extraCssText : '';
	const mergedCss = [authoredCss, extraCssText].filter(Boolean).join(' ');

	return {
		appendToBody: true,
		...authored,
		...(mergedCss && { extraCssText: mergedCss })
	};
}
