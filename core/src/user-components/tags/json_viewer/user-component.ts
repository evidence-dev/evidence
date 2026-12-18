import type { UserComponent } from '../../types';
import JsonViewer from './JsonViewer.svelte';
import { schema } from './schema';

export const userComponent: UserComponent<typeof schema> = {
	schema,
	Component: JsonViewer
};
