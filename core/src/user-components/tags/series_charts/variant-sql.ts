import type { ComponentSql, ComponentSqlEnv } from '../../component-sql';
import type { SQLQueryConfig } from '../../common/sql-options';
import { applyMetricChartProps } from '../../../metrics/resolve-metric';
import { comboChartSql, type ComboChartSqlProps, type SeriesSqlProps } from './combo_chart/sql';
import { multiSeriesYs } from './MultiSeries/multi-series';

export type SeriesChartTag =
	| 'line_chart'
	| 'bar_chart'
	| 'area_chart'
	| 'scatter_chart'
	| 'bubble_chart';

type SeriesChartProps = Record<string, unknown>;

/**
 * The combo_chart a `*_chart` renders: its props (after `metric=` expansion for line, bar
 * and area) plus one series child per `y` / `y2`, carrying what each `<X>Chart.svelte`
 * passes to its `<Line>` / `<Bar>` / `<Area>` / `<Scatter>` / `<Bubble>`. Keep in sync.
 */
export function seriesChartComboProps(
	tag: SeriesChartTag,
	props: SeriesChartProps,
	env: ComponentSqlEnv
): ComboChartSqlProps {
	const expandsMetric = tag === 'line_chart' || tag === 'bar_chart' || tag === 'area_chart';
	const chartProps = expandsMetric
		? applyMetricChartProps(props, env.metricsCatalog, env.dialect)
		: props;
	const { y1, y2 } = multiSeriesYs(chartProps);
	const seriesTags = [...y1, ...y2].map((y): SeriesSqlProps => {
		// Bubble passes only y, series and size through to its series.
		if (tag === 'bubble_chart') {
			return { y, series: chartProps.series, size: chartProps.size } as SeriesSqlProps;
		}
		return {
			y: y ?? '',
			metric: undefined,
			series: chartProps.series,
			size: chartProps.size,
			tooltip_fields: chartProps.tooltip_fields
		} as SeriesSqlProps;
	});
	return { ...(chartProps as ComboChartSqlProps), seriesTags };
}

/** A `*_chart`'s queries: those of the combo_chart it renders. */
export function seriesChartSql(
	tag: SeriesChartTag
): ComponentSql<SeriesChartProps, undefined, SQLQueryConfig> {
	return {
		queries: (props, env) =>
			comboChartSql.queries(seriesChartComboProps(tag, props, env), env, undefined)
	};
}
