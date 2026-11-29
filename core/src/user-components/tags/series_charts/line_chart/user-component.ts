import type { UserComponent } from '../../../types';
import LineChart from './LineChart.svelte';
import { schema } from './schema';
import { seriesChartSql } from '../variant-sql';

export const userComponent: UserComponent<typeof schema> = {
	schema,
	Component: LineChart,
	sql: seriesChartSql('line_chart')
};
