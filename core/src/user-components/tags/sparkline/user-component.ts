import type { UserComponent } from '../../types';
import Sparkline from './Sparkline.svelte';
import { schema } from './schema';
import { sparklineSql } from './sql';

export const userComponent: UserComponent<typeof schema> = {
	schema,
	Component: Sparkline,
	sql: sparklineSql
};
