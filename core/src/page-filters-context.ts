import { getContext, setContext, untrack } from 'svelte';
import { Filters, type SerializedFilters } from './Filters.svelte';
import { getProjectSettingsContext } from './project-settings.context';
import { getDefaultConnection } from './connection';
import { getLocaleContext } from './locale/locale.context.svelte';

export const PAGE_FILTERS_CONTEXT_KEY = Symbol('PAGE_FILTERS_CONTEXT');

export const createPageFiltersContext = (
	serializedFilters: SerializedFilters = {},
	opts?: {
		url?: () => URL;
		updateUrl?: (url: URL) => void;
		crossFilter?: boolean;
		holdForInputDefaults?: boolean;
	}
): Filters => {
	// getContext only works during init, so hold the connection and read its dialect lazily.
	const connection = getDefaultConnection();
	const locale = getLocaleContext();
	const context = new Filters(
		{
			url: opts?.url ? () => untrack(() => opts.url!()) : undefined,
			updateUrl: opts?.updateUrl,
			projectSettings: getProjectSettingsContext(),
			dialect: () => connection.dialect,
			language: () => locale.language,
			crossFilter: opts?.crossFilter,
			holdForInputDefaults: opts?.holdForInputDefaults
		},
		serializedFilters
	);
	setContext(PAGE_FILTERS_CONTEXT_KEY, context);
	return context;
};

export const getPageFiltersContext = (): Filters | undefined => {
	return getContext<Filters | undefined>(PAGE_FILTERS_CONTEXT_KEY);
};
