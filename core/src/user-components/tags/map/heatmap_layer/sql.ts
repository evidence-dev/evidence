import type { ComponentSql } from '../../../component-sql';
import type { UserComponentProps } from '../../../types';
import type { SQLProps, SQLQueryConfig } from '../../../common/sql-options';
import { extractSQLProps } from '../../../common/sql-options';
import { processColumnExpression } from '../../../common/sql-expression-utils';
import { MAP_POINT_ROW_LIMIT } from '../map-gl';
import type { schema } from './schema';

export type HeatmapLayerSqlProps = UserComponentProps<typeof schema> & SQLProps;

/**
 * Attributes reach the query as written: heatmap_layer resolves no variables, so
 * `env.resolvers` is unused.
 */
export const heatmapLayerSql: ComponentSql<HeatmapLayerSqlProps, undefined, SQLQueryConfig> = {
	queries(props, env) {
		const dialect = env.dialect;
		const { where, having, limit, order, qualify } = extractSQLProps(props);

		const columns = [
			processColumnExpression({ value: props.lat }, dialect),
			processColumnExpression({ value: props.lng }, dialect)
		];

		if (props.weight) {
			const weightProcessed = processColumnExpression({ value: props.weight }, dialect);
			columns.push(weightProcessed);
		}

		const config = {
			tableExpressionName: props.data,
			columns,
			filterIds: props.filters ?? [],
			where,
			having,
			qualify,
			order,
			// Clamp to the map cap (see point_layer) so an over-large limit is
			// honored at the ceiling instead of falling back to 2k sampling.
			limit: limit !== undefined ? Math.min(limit, MAP_POINT_ROW_LIMIT) : limit,
			date_range: props.date_range,
			fillProps: {
				useFill: false,
				series: '',
				xColumn: ''
			}
		};
		return [{ role: 'data', config }];
	}
};
