import type { ComponentSql, ComponentSqlEnv } from '../../../component-sql';
import type { UserComponentProps } from '../../../types';
import { extractSQLProps, type SQLQueryConfig } from '../../../common/sql-options';
import { coarserGrain } from '../../../common/date-options';
import { resolveTooltipFields, type TooltipField } from '../../../common/tooltip-fields';
import {
	resolveMetric,
	applyMetricDimension,
	type ResolvedMetric
} from '../../../../metrics/resolve-metric';
import { buildChartSQLConfig } from '../build-chart-sql';
import type { SharedQueryContext } from './combo-chart-context';
import type { SeriesProps } from './series/Series.svelte';
import type { schema } from './schema';

/** The attributes of a series child (`{% line %}`, `{% bar %}`, …) that its query reads. */
export type SeriesSqlProps = Pick<
	SeriesProps,
	'y' | 'metric' | 'series' | 'size' | 'tooltip_fields'
> & {
	/** This series' filter list when it differs from the chart's (a cross-filter consumer on its own base). */
	filters?: unknown[];
};

/** The chart's attributes plus its series children, in source order. */
export type ComboChartSqlProps = UserComponentProps<typeof schema> & {
	seriesTags?: readonly SeriesSqlProps[];
};

/** What every series in the chart queries with: the parent chart's resolved attributes. */
export type ComboChartSqlContext = Omit<
	SharedQueryContext,
	'queryDeps' | 'refreshInterval' | 'language'
>;

/**
 * The chart-level half: the parent's attributes resolved into the context each
 * series builds its query from. `seriesMetrics` are the children's compiled
 * metrics, in order: with no `x=` / `date_grain=` the chart inherits them.
 */
export function resolveComboChartSqlContext(
	props: ComboChartSqlProps,
	env: ComponentSqlEnv,
	seriesMetrics: readonly (ResolvedMetric | undefined)[]
): ComboChartSqlContext {
	const { resolveText, resolveColumn, resolveSql } = env.resolvers;
	const tableName = resolveText(props.data);
	const rawX = resolveColumn(props.x);
	// When `x=` isn't set on the parent, fall back to the first metric-driven
	// child's view time column so an all-metric combo_chart renders without the
	// author having to duplicate `x=` from the metric view. Later metric children
	// derive their own x per-series; this parent-level x is only for the axis
	// model (title, formatting, tooltip lookup).
	const inheritedX = (() => {
		for (const metric of seriesMetrics) {
			const vd = metric?.viewDate;
			if (vd) return vd;
		}
		return undefined;
	})();
	const x = rawX ?? inheritedX;
	// When the parent doesn't set `date_grain=`, pick the COARSEST grain across
	// every metric child's view. Monthly-view + daily-view → month (author still
	// overrides via explicit `date_grain=`). Coarser wins so the child with finer
	// native data gets bucketed up at query time and both series' rows line up on
	// one axis — the alternative (picking child #1's grain arbitrarily) left
	// the sibling child with unaligned data and empty bars. Both children query
	// at the shared grain via `sharedContext.dateGrain` (see SeriesModel).
	const inheritedDateGrain = (() => {
		let coarsest: string | undefined;
		for (const metric of seriesMetrics) {
			coarsest = coarserGrain(coarsest, metric?.viewGrain);
		}
		return coarsest;
	})();
	const point_title = resolveColumn(props.point_title);

	// Extract SQL props early
	const { where: rawWhere, having, order, qualify, limit } = extractSQLProps(props);
	const where = resolveSql(rawWhere);
	const rawDateGrain = resolveText(props.date_grain);
	const date_grain = rawDateGrain ?? inheritedDateGrain;

	// Resolve date range with variable interpolation
	const date_range = props.date_range;
	const resolvedDateRange = (() => {
		if (!date_range) return undefined;
		return {
			...date_range,
			range: resolveText(date_range.range)
		};
	})();

	return {
		tableExpressionName: tableName,
		x,
		// Author's explicit `x=` on the parent (before `inheritedX` folds in
		// child #1's viewDate). Metric children need this to distinguish
		// "user overrode the axis" from "just fell back to first child's
		// time column": in the latter case a cross-base child should query
		// its OWN viewDate, not child #1's.
		explicitX: rawX,
		point_title,
		dateGrain: date_grain,
		// Same story for grain — author's explicit `date_grain=` vs the
		// inherited one from child #1's view.
		filters: props.filters,
		where,
		dateRange: resolvedDateRange,
		having,
		qualify,
		order,
		x_sort: props.x_sort,
		limit,
		firstDayOfWeek: env.firstDayOfWeek ?? 'sunday'
	};
}

/** The series-level inputs; SeriesModel reuses them for display. */
export function resolveSeriesSqlInputs(series: SeriesSqlProps, env: ComponentSqlEnv) {
	const { resolveText, resolveColumn } = env.resolvers;
	const resolvedY = resolveColumn(series.y);
	const resolvedMetric = resolveText(series.metric);

	// When `metric="..."` is set, look it up in the catalog to get the metric's
	// own base and aggregate SQL. Overrides the chart's data and `y` for this
	// series only, so metric-driven children can query their own base
	// independently of the combo_chart's `data=`.
	const metricCompiled = resolveMetric(env.metricsCatalog, resolvedMetric, env.dialect);

	// In metric mode, `series="product"` resolves against the metric view's
	// named dimensions (`product: product_line`). Raw columns pass through.
	const resolvedSeries = applyMetricDimension(metricCompiled, resolveColumn(series.series));
	const resolvedSize = resolveColumn(series.size);
	// Tooltip fields are arrays of objects: resolve each field's string sub-props
	// (value/label/fmt) through the text resolver so filter variables work.
	const resolvedTooltipFields = resolveText(series.tooltip_fields) as TooltipField[] | undefined;
	// Process tooltip field expressions once so both the query builder and the
	// tooltip formatter share the same aliases.
	const processedTooltipFields = resolveTooltipFields(resolvedTooltipFields, env.dialect);

	return {
		resolvedY,
		resolvedMetric,
		metricCompiled,
		resolvedSeries,
		resolvedSize,
		resolvedTooltipFields,
		processedTooltipFields,
		filters: series.filters
	};
}

/** One series' query, given its inputs and the chart's context. */
export function seriesQueryConfig(
	inputs: ReturnType<typeof resolveSeriesSqlInputs>,
	sharedContext: ComboChartSqlContext,
	env: ComponentSqlEnv
): SQLQueryConfig | undefined {
	// Keep this mapping in sync with ChartSQLAttrs — tests don't cover it.
	// Metric mode: the metric supplies `data` (its base) and `y` (its
	// aggregate expression). Everything else — x, filters, date_range,
	// where, order — flows through the same builder as the raw path so
	// the metric composes with combo_chart's shared context identically.
	const metric = inputs.metricCompiled;
	if (metric?.valueExpression) {
		const dialect = env.dialect;
		// Raw-name alias here too (see yProcessed) so `order=`/refs resolve.
		// x resolution:
		//  - If the AUTHOR set `x=` on combo_chart, use it (their override).
		//  - Otherwise use THIS metric's own viewDate — NOT the parent's
		//    `sharedContext.x`, which is inherited from child #1's viewDate.
		//    Falling back to that inherited value would query child #1's
		//    date column against THIS metric's base (a different table on
		//    a cross-base combo), producing a warehouse "unknown column".
		const x = sharedContext.explicitX ?? metric.viewDate;
		// grain: use the parent's EFFECTIVE grain (`sharedContext.dateGrain`)
		// which is either the author's explicit `date_grain=` or the coarsest
		// grain across all metric children (see ComboChart's inheritedDateGrain).
		// A shared grain means each child's SELECT buckets its own base at the
		// same resolution, so rows line up on the parent's axis. Fall back to
		// this metric's own view grain only when the parent has none (single-
		// child metric combos where the coarsest === this child's).
		const isTimeAxis = x !== undefined && x === metric.viewDate;
		const dateGrain = sharedContext.dateGrain ?? (isTimeAxis ? metric.viewGrain : undefined);
		return buildChartSQLConfig({
			data: metric.base,
			x,
			y: `${metric.valueExpression} AS ${dialect.quoteAlias(metric.name)}`,
			series: inputs.resolvedSeries,
			size: inputs.resolvedSize,
			point_title: sharedContext.point_title,
			date_grain: dateGrain,
			date_range: sharedContext.dateRange,
			where: sharedContext.where,
			having: sharedContext.having,
			qualify: sharedContext.qualify,
			order: sharedContext.order,
			x_sort: sharedContext.x_sort,
			limit: sharedContext.limit,
			filters: inputs.filters ?? sharedContext.filters,
			firstDayOfWeek: sharedContext.firstDayOfWeek,
			dialect: env.dialect,
			tooltipFieldColumns: inputs.processedTooltipFields.columns
		});
	}
	// `metric=` set but unresolved (bad reference) → no query. The
	// `metricExists` validator surfaces this at edit time; guarding
	// here just keeps a failing lookup from silently falling through
	// to a broken raw-path query with an empty `y`.
	if (inputs.resolvedMetric) return undefined;

	// Raw path needs both a data source and a y expression. Data comes
	// from the combo_chart parent — undefined only when the parent
	// itself is in "all metric children" mode, which the cross-child
	// validator flags at edit time. Belt-and-braces here so a caught
	// validation error can't silently emit a broken query.
	const data = sharedContext.tableExpressionName;
	if (!data || !inputs.resolvedY) return undefined;

	return buildChartSQLConfig({
		data,
		x: sharedContext.x,
		y: inputs.resolvedY,
		series: inputs.resolvedSeries,
		size: inputs.resolvedSize,
		point_title: sharedContext.point_title,
		date_grain: sharedContext.dateGrain,
		date_range: sharedContext.dateRange,
		where: sharedContext.where,
		having: sharedContext.having,
		qualify: sharedContext.qualify,
		order: sharedContext.order,
		x_sort: sharedContext.x_sort,
		limit: sharedContext.limit,
		filters: inputs.filters ?? sharedContext.filters,
		firstDayOfWeek: sharedContext.firstDayOfWeek,
		dialect: env.dialect,
		tooltipFieldColumns: inputs.processedTooltipFields.columns
	});
}

/**
 * One query per series child (`series:<index>`, in the order they register). ComboChart
 * runs this at runtime; each SeriesModel's Query reads its own `series:<index>` config.
 */
export const comboChartSql: ComponentSql<ComboChartSqlProps, undefined, SQLQueryConfig> = {
	queries(props, env) {
		const series = (props.seriesTags ?? []).map((tag) => resolveSeriesSqlInputs(tag, env));
		const context = resolveComboChartSqlContext(
			props,
			env,
			series.map((s) => s.metricCompiled)
		);
		return series.flatMap((inputs, index) => {
			const config = seriesQueryConfig(inputs, context, env);
			return config ? [{ role: `series:${index}`, config }] : [];
		});
	}
};
