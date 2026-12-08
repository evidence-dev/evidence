import type { UserComponent } from '../../types';
import { schema } from './schema';
import { CrossFilter } from '../../../cross-filter/CrossFilter.svelte';

// No `Component`: selections are made through the participating components themselves.
export const userComponent: UserComponent<typeof schema> = {
	schema,
	Filter: CrossFilter
};
