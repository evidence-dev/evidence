import type { UserComponent } from '../../types';
import Heatmap from './Heatmap.svelte';
import { schema } from './schema';
import { heatmapSql } from './sql';

export const userComponent: UserComponent<typeof schema> = {
	schema,
	Component: Heatmap,
	sql: heatmapSql
};
