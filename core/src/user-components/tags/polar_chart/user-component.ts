import type { UserComponent } from '../../types';
import PolarChart from './PolarChart.svelte';
import { schema } from './schema';
import { polarChartSql } from './sql';

export const userComponent: UserComponent<typeof schema> = {
	schema,
	Component: PolarChart,
	sql: polarChartSql
};
