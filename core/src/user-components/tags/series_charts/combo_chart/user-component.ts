import type { UserComponent } from '../../../types';
import ComboChart from './ComboChart.svelte';
import { schema } from './schema';
import { comboChartSql } from './sql';

export const userComponent: UserComponent<typeof schema> = {
	schema,
	Component: ComboChart,
	sql: comboChartSql
};
