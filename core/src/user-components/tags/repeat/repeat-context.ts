import { page } from '../../../shims/page-state';
import { Filters } from '../../../Filters.svelte';
import { getProjectSettingsContext } from '../../../project-settings.context';
import { getDefaultConnection } from '../../../connection';
import { getContext, setContext, untrack } from 'svelte';
import { getLocaleContext } from '../../../locale/locale.context.svelte';
import { RepeatFilter } from './RepeatFilter.svelte';

const REPEAT_CONTEXT_KEY = Symbol('REPEAT_CONTEXT');

export type RepeatContext = {
	filters: Filters;
};

export const getOrCreateRepeatContext = (): RepeatContext => {
	let context: RepeatContext = getContext(REPEAT_CONTEXT_KEY);
	if (!context) {
		// getContext only works during init, so hold the connection and read its dialect lazily.
		const connection = getDefaultConnection();
		const locale = getLocaleContext();
		context = {
			filters: new Filters({
				url: () => untrack(() => page.url),
				updateUrl: undefined,
				projectSettings: getProjectSettingsContext(),
				dialect: () => connection.dialect,
				language: () => locale.language
			})
		};
		setContext(REPEAT_CONTEXT_KEY, context);
	}
	return context;
};

export const getRepeatContext = (): RepeatContext | undefined => getContext(REPEAT_CONTEXT_KEY);

/** `id=value` pairs of the enclosing repeat items, so repeated components get distinct keys; undefined outside a repeat. */
export function repeatScopeKey(
	filterContexts: readonly (Filters | undefined)[]
): string | undefined {
	const parts: string[] = [];
	for (const context of filterContexts) {
		if (!context) continue;
		for (const id of context.filterIds) {
			const filter = context.get(id);
			if (filter instanceof RepeatFilter && filter.value !== undefined) {
				parts.push(`${id}=${String(filter.value)}`);
			}
		}
	}
	return parts.length > 0 ? parts.join(',') : undefined;
}
