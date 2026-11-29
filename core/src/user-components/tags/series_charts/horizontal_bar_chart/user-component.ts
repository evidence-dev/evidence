import type { UserComponent } from '../../../types';
import HorizontalBarChart from './HorizontalBarChart.svelte';
import { schema } from './schema';
import { horizontalBarChartSql } from './sql';

export const userComponent: UserComponent<typeof schema> = {
	schema,
	Component: HorizontalBarChart,
	sql: horizontalBarChartSql
};
