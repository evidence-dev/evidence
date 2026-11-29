import type { UserComponent } from '../../../../../types';
import ReferenceArea from './ReferenceArea.svelte';
import { schema } from './schema';
import { referenceAreaSql } from './sql';

export const userComponent = {
	schema,
	Component: ReferenceArea,
	sql: referenceAreaSql
} as const satisfies UserComponent<typeof schema>;
