import type { ComponentSql } from '../../../component-sql';
import type { UserComponentProps } from '../../../types';
import type { SQLProps, SQLQueryConfig } from '../../../common/sql-options';
import { extractSQLProps } from '../../../common/sql-options';
import { processColumnExpression } from '../../../common/sql-expression-utils';
import { MAP_POINT_ROW_LIMIT } from '../map-gl';
import type { schema } from './schema';

export type PointLayerSqlProps = UserComponentProps<typeof schema> & SQLProps;

/**
 * Attributes reach the query as written: point_layer resolves no variables, so
 * `env.resolvers` is unused.
 */
export const pointLayerSql: ComponentSql<PointLayerSqlProps, undefined, SQLQueryConfig> = {
	queries(props, env) {
		const dialect = env.dialect;
		const { where, having, limit, order, qualify } = extractSQLProps(props);
		// Clustering needs a large sample to be meaningful, so default to the map
		// cap when the author hasn't set an explicit limit.
		const effectiveLimit = limit ?? (props.cluster === true ? MAP_POINT_ROW_LIMIT : undefined);

		const columns = [
			processColumnExpression({ value: props.lat }, dialect),
			processColumnExpression({ value: props.lng }, dialect)
		];

		if (props.color_value) {
			const colorValueProcessed = processColumnExpression({ value: props.color_value }, dialect);
			columns.push(colorValueProcessed);
		}

		if (props.size_value) {
			const sizeValueProcessed = processColumnExpression({ value: props.size_value }, dialect);
			columns.push(sizeValueProcessed);
		}

		if (props.point_title) {
			const pointTitleProcessed = processColumnExpression({ value: props.point_title }, dialect);
			columns.push(pointTitleProcessed);
		}

		if (props.point_subtitle) {
			const pointSubtitleProcessed = processColumnExpression(
				{ value: props.point_subtitle },
				dialect
			);
			columns.push(pointSubtitleProcessed);
		}

		if (props.tooltip_fields) {
			for (const field of props.tooltip_fields) {
				const fieldProcessed = processColumnExpression({ value: field }, dialect);
				columns.push(fieldProcessed);
			}
		}

		const config = {
			tableExpressionName: props.data,
			columns,
			filterIds: props.filters ?? [],
			where,
			having,
			qualify,
			order,
			// Clamp to the map cap so an over-large limit is honored at the ceiling
			// rather than tripping the engine's fallback to 2k sampling.
			limit:
				effectiveLimit !== undefined
					? Math.min(effectiveLimit, MAP_POINT_ROW_LIMIT)
					: effectiveLimit,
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
