import type { UserComponent } from '../../../types';
import BarChart from './BarChart.svelte';
import { schema } from './schema';
import { seriesChartSql } from '../variant-sql';

export const userComponent: UserComponent<typeof schema> = {
	schema,
	Component: BarChart,
	sql: seriesChartSql('bar_chart')
};
