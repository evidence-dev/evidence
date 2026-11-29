import type { UserComponent } from '../../../types';
import BubbleChart from './BubbleChart.svelte';
import { schema } from './schema';
import { seriesChartSql } from '../variant-sql';

export const userComponent: UserComponent<typeof schema> = {
	schema,
	Component: BubbleChart,
	sql: seriesChartSql('bubble_chart')
};
