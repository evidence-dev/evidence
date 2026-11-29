import type { UserComponent } from '../../../types';
import AreaChart from './AreaChart.svelte';
import { schema } from './schema';
import { seriesChartSql } from '../variant-sql';

export const userComponent: UserComponent<typeof schema> = {
	schema,
	Component: AreaChart,
	sql: seriesChartSql('area_chart')
};
