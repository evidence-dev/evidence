import type { UserComponent } from '../../types';
import Treemap from './Treemap.svelte';
import { schema } from './schema';
import { treemapSql } from './sql';

export const userComponent: UserComponent<typeof schema> = {
	schema,
	Component: Treemap,
	sql: treemapSql
};
