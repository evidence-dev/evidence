import { type UserComponentProps } from '../../types';
import type { schema } from './schema';
import {
	UserComponentModel,
	type WithDefaults,
	type UserComponentModelInit
} from '../../UserComponentModel';
import type { SQLQueryConfig } from '../../common/sql-options';
import { generateSQLQuery } from '../../common/sql-options';
import { downloadSql } from './sql';
import type { QueryResult } from '../../interfaces/query-service';
import {
	createModelCrossFilterBinding,
	withCrossFilterProps,
	type CrossFilterBinding
} from '../../../cross-filter/cross-filter-binding.svelte';

type DownloadAttributes = UserComponentProps<typeof schema>;

type SerializedDownload = Record<string, never>; // No serialization needed

type DownloadModelGenerics = WithDefaults<{
	Attributes: DownloadAttributes;
	Serialized: SerializedDownload;
}>;

const FILTER_POLL_MS = 100;
const FILTER_WAIT_TIMEOUT_MS = 30_000;

export class DownloadModel extends UserComponentModel<DownloadModelGenerics> {
	/** Consume-only, so the export matches the cross-filtered components on screen. */
	readonly crossFilter: CrossFilterBinding;

	constructor(init: UserComponentModelInit<DownloadModelGenerics>) {
		super(init, {
			validChildClasses: undefined
		});

		this.crossFilter = createModelCrossFilterBinding(this, {
			enabled: () => this.attributes.cross_filter,
			data: () => this.resolvedData,
			connection: () => this.deps.connection
		});
	}

	// Resolve attributes with variable interpolation
	readonly resolvedData = $derived(this.resolveText(this.attributes.data));
	readonly resolvedLabel = $derived(this.resolveText(this.attributes.label));
	readonly resolvedFilename = $derived(
		this.resolveText(this.attributes.filename) ??
			this.resolvedData?.replace(/[^a-zA-Z0-9_-]/g, '_') ??
			'data'
	);
	// No Query (and so no debounce) here: it runs on click, so no stableQueries either.
	readonly queries = $derived.by(() =>
		this.hasBlockingError
			? []
			: downloadSql.queries(
					withCrossFilterProps(this.attributes, this.crossFilter),
					this.sqlEnv,
					undefined
				)
	);
	readonly queryConfig: SQLQueryConfig | undefined = $derived(
		this.queries.find((q) => q.role === 'data')?.config
	);

	async init(): Promise<void> {
		// No automatic query execution - data is fetched on button click
	}

	toSerialized(): SerializedDownload {
		return {}; // No serialization needed
	}

	/**
	 * Fetch data when user clicks download button
	 */
	async fetchData(): Promise<QueryResult> {
		if (this.hasBlockingError || !this.queryConfig) {
			throw new Error('Cannot fetch data: component has validation errors');
		}

		const sql = await this.#settledSql();

		// Execute query directly without caching
		return await this.deps.connection.query(sql, { noCache: true });
	}

	// A cross-filter selection holds its predicate until column metadata loads; exporting before then would drop it.
	async #settledSql(): Promise<string> {
		const deadline = Date.now() + FILTER_WAIT_TIMEOUT_MS;
		for (;;) {
			if (!this.queryConfig) throw new Error('Cannot fetch data: component has validation errors');
			const { sql, pending } = generateSQLQuery(
				this.queryConfig,
				this.deps.filterContexts,
				this.deps.inlineQueries,
				undefined,
				this.projectSettings.first_day_of_week,
				this.deps.connection.dialect
			);
			if (!pending) return sql;
			if (Date.now() >= deadline)
				throw new Error('Filters are still loading. Try the download again in a moment.');
			await new Promise((resolve) => setTimeout(resolve, FILTER_POLL_MS));
		}
	}
}
