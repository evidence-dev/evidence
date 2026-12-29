import { getContext, setContext } from 'svelte';
import type { CrossFilterBinding } from '../../cross-filter/cross-filter-binding.svelte';

const COMPONENT_WRAPPER_CONTEXT_KEY = Symbol('COMPONENT_WRAPPER_CONTEXT');

/** `selections` labels the page's current input values, for the download's filename. */
export type ComponentExportHandler = (options: { selections: readonly string[] }) => Promise<void>;

interface ComponentWrapperContext {
	getComponentId: () => string;
	setError: (error: string | undefined, componentId?: string) => void;
	hasBlockingErrors: () => boolean;
	setCustomExportHandler?: (handler: ComponentExportHandler | undefined) => void;
	/** The `selections` the wrapper passes its export handler, for components with their own download button. */
	getExportSelections?: () => string[];
	setCrossFilter?: (binding: CrossFilterBinding) => void;
}

export const setComponentWrapperContext = (context: ComponentWrapperContext) =>
	setContext(COMPONENT_WRAPPER_CONTEXT_KEY, context);

export const getComponentWrapperContext = (): ComponentWrapperContext =>
	getContext(COMPONENT_WRAPPER_CONTEXT_KEY);
