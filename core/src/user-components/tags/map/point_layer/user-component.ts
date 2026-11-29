import type { UserComponent } from '../../../types';
import { schema } from './schema';
import PointLayer from './PointLayer.svelte';
import { pointLayerSql } from './sql';

export const userComponent: UserComponent<typeof schema> = {
	schema,
	Component: PointLayer,
	sql: pointLayerSql
};
