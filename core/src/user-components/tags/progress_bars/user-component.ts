import type { UserComponent } from '../../types';
import ProgressBars from './ProgressBars.svelte';
import { schema } from './schema';
import { ProgressBarsModel } from './ProgressBarsModel.svelte';
import { progressBarsSql } from './sql';

export const userComponent: UserComponent<typeof schema> = {
	schema,
	Component: ProgressBars,
	Model: ProgressBarsModel,
	sql: progressBarsSql
};
