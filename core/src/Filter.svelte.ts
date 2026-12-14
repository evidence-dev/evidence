import {
	DEFAULT_PROJECT_SETTINGS,
	type ProjectSettings
} from './user-components/interfaces/project-settings';
import { extract, type MaybeGetter } from 'runed';
import { untrack } from 'svelte';
import type { SqlDialect } from './sql-dialect';
import type { Filters } from './Filters.svelte';

export type FilterOpts<T> = {
	initialValue?: T;
	dontUseQueryParam?: boolean;
	queryOnly?: boolean;
	serialize: (value: T | undefined) => string | undefined;
	deserialize: (raw: string) => T | undefined;
};

let nextCreationOrder = 0;

/** The `before` for a query that feeds no input: it waits on every input. */
export const WAIT_FOR_ALL_DEFAULTS = Infinity;

/** Whether `filterIds` names an input created before `before` that is still choosing its default. */
export function awaitsInputDefault(
	filterIds: Iterable<unknown> | undefined,
	filterContexts: (Filters | undefined)[] | undefined,
	before: number
): boolean {
	for (const entry of filterIds ?? []) {
		if (typeof entry !== 'string') continue;
		const filter = filterContexts?.find((filters) => filters?.has(entry))?.get(entry);
		if (filter && filter.creationOrder < before && filter.awaitingDefault) return true;
	}
	return false;
}

export type SerializedFilter = {
	init: Omit<FilterInit, 'url'>;
};

/**
 * Filter manages a single input's state and URL persistence.
 *
 * ## URL Update Architecture (DI pattern)
 *
 * Filter does NOT import any SvelteKit APIs. Instead, the caller injects URL behavior via `FilterDeps`:
 * - `url`: how to READ the current URL (e.g. `() => page.url`)
 * - `updateUrl`: how to WRITE URL changes (must use `window.history.replaceState`, NOT SvelteKit's `replaceState`)
 *
 * ⚠️ CRITICAL: The `updateUrl` callback MUST use `window.history.replaceState(window.history.state, '', url)`.
 * SvelteKit's `replaceState` from `$app/navigation` triggers internal page state updates that cause
 * `{#key JSON.stringify(page.data)}` blocks in layouts to re-fire, destroying the component tree.
 * This breaks continuous interactions (slider drags) and only manifests in production builds.
 *
 * This lets the same Filter class work in editor (no URL writes), published/preview/embedded
 * (replaceState), and server-side (no URL at all).
 *
 * ## ⚠️ Critical: `setDefault()` vs `filter.value =`
 *
 * - `filter.value = x` → updates internal state AND writes to the URL (via updateUrl),
 *   but only when the serialized value differs from the last one set — re-asserting
 *   the current value (echoes, state mirroring) leaves the URL alone
 * - `filter.setDefault(x)` → updates internal state ONLY (no URL write)
 * - `filter.normalize(x)` → corrected value; writes the URL only if the param is already there
 *
 * Input components that set programmatic defaults (select_first, default date ranges, etc.)
 * MUST use `setDefault()`. Using `filter.value =` for programmatic defaults can trigger
 * `replaceState` before the SvelteKit router is initialized, causing crashes.
 *
 * Use `filter.value =` only for explicit user interactions (dropdown selection, typing, etc.).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export abstract class Filter<Value = any> {
	/**
	 * Default template property for different contexts
	 * Subclasses can override this to define context-aware defaults
	 *
	 * - sql: Raw SQL expressions (where, having) - typically needs quoted values (.selected)
	 * - text: Display text (title, subtitle) - needs unquoted values (.literal)
	 * - column: Column expressions in quoted attributes (x, y) - needs unquoted values (.literal)
	 */
	static defaultProperty: { sql: string; text: string; column: string } = {
		sql: 'selected',
		text: 'literal',
		column: 'literal'
	};

	get value() {
		return this.#value;
	}

	/**
	 * Value written by author code (`evidence.filters.set`). Returns an error
	 * message instead of assigning when the value is not acceptable; the base
	 * class accepts anything, subclasses with a structured value validate.
	 */
	setFromScript(value: unknown): string | undefined {
		this.value = value as Value | undefined;
		return undefined;
	}

	set value(newValue: Value | undefined) {
		this.#value = newValue;

		if (this.opts.dontUseQueryParam || !this.deps.updateUrl) {
			return;
		}

		// Compare to the last committed snapshot, not #value: components mutate #value in place.
		const serialized = this.opts.serialize(newValue);
		const changed = serialized !== this.#lastSerialized;
		this.#lastSerialized = serialized;

		if (this.#isInitializing || !changed) {
			return;
		}

		const currentUrl = extract(this.deps.url);
		if (currentUrl) {
			const url = new URL(currentUrl);
			if (serialized) {
				url.searchParams.set(this.id, serialized);
			} else {
				url.searchParams.delete(this.id);
			}

			this.deps.updateUrl(url);
		}
	}

	/**
	 * Set a programmatic default value without writing to the URL.
	 * Use this for select_first, default ranges, and other auto-selected defaults.
	 * User interactions should use `filter.value = ...` which updates the URL.
	 */
	setDefault(newValue: Value | undefined) {
		this.#value = newValue;
		if (!this.opts.dontUseQueryParam && this.deps.updateUrl) {
			this.#lastSerialized = untrack(() => this.opts.serialize(newValue));
		}
	}

	// Corrected value (e.g. constrained): writes the URL only if the param already exists, so a fixed default stays out.
	normalize(newValue: Value | undefined) {
		const inUrl =
			!this.opts.dontUseQueryParam && (extract(this.deps.url)?.searchParams.has(this.id) ?? false);
		if (inUrl) {
			this.value = newValue;
		} else {
			this.setDefault(newValue);
		}
	}

	/** Current value in its serialized (URL-param) string form. */
	get serializedValue(): string | undefined {
		return this.opts.serialize(this.value);
	}

	/**
	 * Apply a value in its serialized (URL-param) string form, as a user
	 * interaction: updates state AND the URL. Empty/undefined clears the filter.
	 */
	applySerialized(raw: string | undefined) {
		this.value = raw ? this.opts.deserialize(raw) : undefined;
	}

	get queryOnly() {
		return this.opts.queryOnly ?? false;
	}

	protected readonly projectSettings = $derived.by(() =>
		extract(this.deps.projectSettings, DEFAULT_PROJECT_SETTINGS)
	);

	protected get dialect(): SqlDialect | undefined {
		return extract(this.deps.dialect);
	}

	protected get language(): string | null | undefined {
		return extract(this.deps.language);
	}

	abstract attributes: Record<string, unknown>;

	/** The filter's WHERE predicate for the consumer's `dialect`, or `undefined` when it contributes none. */
	predicateSql(_dialect?: SqlDialect): string | undefined {
		return undefined;
	}

	get sql(): string | undefined {
		return this.predicateSql(this.dialect);
	}

	abstract get templateValues(): Record<string, unknown>;

	#defaultSources: ReadonlyArray<() => boolean> = $state.raw([]);

	/** An input waits only on inputs created before it, so waits can never form a cycle. */
	readonly creationOrder = nextCreationOrder++;

	/** True while a mounted input is choosing its default, or re-confirming its value after an input it reads changed. */
	get awaitingDefault(): boolean {
		return this.#defaultSources.some((source) => source());
	}

	/** Inert unless the page enables `holdForInputDefaults`. */
	awaitDefault(source: () => boolean): () => void {
		if (!this.deps.holdForInputDefaults) return () => {};
		this.#defaultSources = [...this.#defaultSources, source];
		return () => {
			this.#defaultSources = this.#defaultSources.filter((s) => s !== source);
		};
	}

	#value: Value | undefined = $state(undefined);
	#lastSerialized: string | undefined;
	#isInitializing = true;

	constructor(
		readonly id: string,
		readonly userComponentName: string,
		private readonly opts: FilterOpts<Value>,
		private readonly deps: FilterDeps
	) {
		if (!opts.dontUseQueryParam) {
			const raw = extract(this.deps.url)?.searchParams.get(this.id);
			if (raw) {
				this.value = this.opts.deserialize(raw);
			} else if (opts.initialValue) {
				this.value = opts.initialValue;
			}
		} else if (opts.initialValue) {
			this.value = opts.initialValue;
		}

		// Mark initialization complete after constructor finishes
		this.#isInitializing = false;
	}

	toSerialized(): SerializedFilter {
		return {
			init: {
				id: this.id,
				userComponentName: this.userComponentName,
				attributes: this.attributes
			}
		};
	}
}

export type FilterInit<
	UserComponentName extends string = string,
	Attributes extends Record<string, unknown> = Record<string, unknown>
> = {
	id: string;
	userComponentName: UserComponentName;
	attributes: Omit<Attributes, 'id'>;
};

// NOTE: When adding fields to this object, use `| undefined` rather than `?` to make a property optional. This
// makes it so that dependencies must be explicitly ommitted rather than forgotten, resulting in more intentful usage.
export type FilterDeps = {
	url: MaybeGetter<URL> | undefined;
	/**
	 * Callback to update the browser URL when a filter value changes.
	 * Not called during construction or via setDefault().
	 *
	 * MUST use `window.history.replaceState(window.history.state, '', url)`.
	 * Do NOT use SvelteKit's `replaceState` from `$app/navigation` — it triggers
	 * internal page state updates that destroy the component tree in production builds.
	 */
	updateUrl: ((url: URL) => void) | undefined;
	projectSettings:
		| MaybeGetter<ProjectSettings & { computedDefaultDateRangeEnd?: string }>
		| undefined;
	/**
	 * A getter, not a value: the warehouse mode can settle after the filter tree exists, and a
	 * snapshot taken before then would keep escaping for the wrong dialect.
	 */
	dialect: MaybeGetter<SqlDialect> | undefined;
	/**
	 * Page language for labels a filter builds itself (`{{period.label}}`). A getter so a live
	 * language switch relabels; `undefined` means English.
	 */
	language: MaybeGetter<string | null | undefined> | undefined;
	/**
	 * Whether a page may switch on cross-filtering (`cross_filter` frontmatter or attributes).
	 * Absent means yes; Studio turns it off for organizations outside the rollout, which leaves
	 * those attributes inert and the `?cross_filter=` URL parameter unread.
	 */
	crossFilter?: boolean;
	/**
	 * Whether queries reading an input wait for its `select_first` / `default_top_n` default
	 * instead of running with it empty. Absent means no; Studio turns it on per organization.
	 */
	holdForInputDefaults?: boolean;
};

export type FilterClass<
	TagName extends string = string,
	Attributes extends Record<string, unknown> = Record<string, unknown>
> = new (init: FilterInit<TagName, Attributes>, deps: FilterDeps) => Filter;
