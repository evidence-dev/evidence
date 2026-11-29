import type { UserComponent } from '../../types';
import RadarChart from './RadarChart.svelte';
import { schema } from './schema';
import { radarChartSql } from './sql';

export const userComponent: UserComponent<typeof schema> = {
	schema,
	Component: RadarChart,
	sql: radarChartSql
};
