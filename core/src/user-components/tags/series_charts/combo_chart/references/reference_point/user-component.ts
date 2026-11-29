import type { UserComponent } from '../../../../../types';
import ReferencePoint from './ReferencePoint.svelte';
import { schema } from './schema';
import { referencePointSql } from './sql';

export const userComponent = {
	schema,
	Component: ReferencePoint,
	sql: referencePointSql
} as const satisfies UserComponent<typeof schema>;
