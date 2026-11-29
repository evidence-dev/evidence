import type { UserComponent } from '../../types';
import SankeyChart from './SankeyChart.svelte';
import { schema } from './schema';
import { sankeyChartSql } from './sql';

export const userComponent: UserComponent<typeof schema> = {
	schema,
	Component: SankeyChart,
	sql: sankeyChartSql
};
