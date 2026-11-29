import type { UserComponent } from '../../../../../types';
import ReferenceLine from './ReferenceLine.svelte';
import { schema } from './schema';
import { referenceLineSql } from './sql';

export const userComponent = {
	schema,
	Component: ReferenceLine,
	sql: referenceLineSql
} as const satisfies UserComponent<typeof schema>;
