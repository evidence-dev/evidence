import type { UserComponent } from '../../../types';
import ScatterChart from './ScatterChart.svelte';
import { schema } from './schema';
import { seriesChartSql } from '../variant-sql';

export const userComponent: UserComponent<typeof schema> = {
	schema,
	Component: ScatterChart,
	sql: seriesChartSql('scatter_chart')
};
