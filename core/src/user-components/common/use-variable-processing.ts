/**
 * Variable processing utilities for Svelte components.
 *
 * Use `createResolvers()` to get resolver functions that match the Model class API.
 * See VARIABLE_PROCESSING.md for documentation.
 */

import type { VariableProcessor } from '../../filter-variables/VariableProcessor';
import { processVariables } from './process-variables';

// ============================================================================
// RESOLVERS - The primary API for Svelte components
// ============================================================================

/**
 * Resolver functions for variable processing.
 * Same API as UserComponentModel methods.
 */
export interface Resolvers {
	/** Resolve text values (titles, labels, URLs, formats) */
	resolveText: <T>(value: T) => T;
	/** Resolve column expressions (x, y, value, category, series) */
	resolveColumn: <T>(value: T) => T;
	/** Resolve SQL clauses (where, having, order, qualify) */
	resolveSql: <T>(value: T) => T;
	/** Resolve booleans with auto-coercion ("true"/"false" → true/false) */
	resolveBoolean: (value: boolean | string | undefined) => boolean | undefined;
	/** Resolve numbers with auto-coercion (numeric strings → numbers) */
	resolveNumber: (value: number | string | undefined) => number | undefined;
}

/**
 * Create resolver functions for variable processing.
 *
 * Returns the same API as UserComponentModel methods, making Svelte components
 * consistent with Model-based components.
 *
 * @example
 * ```typescript
 * // In a Svelte component
 * const variableProcessor = $derived.by(() => {
 *   const filterContexts = [repeatFilters, pageFilters].filter(ctx => ctx !== undefined);
 *   if (filterContexts.length === 0 || !inlineQueries) return null;
 *   return new VariableProcessor(filterContexts, inlineQueries);
 * });
 *
 * const { resolveText, resolveColumn, resolveSql, resolveBoolean, resolveNumber } =
 *   $derived(createResolvers(variableProcessor));
 *
 * const title = $derived(resolveText(props.title));
 * const value = $derived(resolveColumn(props.value));
 * const where = $derived(resolveSql(props.where));
 * const legend = $derived(resolveBoolean(props.legend));
 * ```
 */
export function createResolvers(processor: VariableProcessor | null | undefined): Resolvers {
	return {
		resolveText: <T>(value: T): T => processVariables(value, processor, 'text'),

		resolveColumn: <T>(value: T): T => processVariables(value, processor, 'column'),

		resolveSql: <T>(value: T): T => processVariables(value, processor, 'sql'),

		resolveBoolean: (value: boolean | string | undefined): boolean | undefined => {
			const result = processVariables(value, processor, 'text', { coerce: 'boolean' });
			return result as boolean | undefined;
		},

		resolveNumber: (value: number | string | undefined): number | undefined => {
			const result = processVariables(value, processor, 'text', { coerce: 'number' });
			return result as number | undefined;
		}
	};
}
