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

type DownloadAttributes = UserComponentProps<typeof schema>;

type SerializedDownload = Record<string, never>; // No serialization needed

type DownloadModelGenerics = WithDefaults<{
	Attributes: DownloadAttributes;
	Serialized: SerializedDownload;
}>;

export class DownloadModel extends UserComponentModel<DownloadModelGenerics> {
	constructor(init: UserComponentModelInit<DownloadModelGenerics>) {
		super(init, {
			validChildClasses: undefined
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
	readonly queries = $derived(
		this.hasBlockingError ? [] : downloadSql.queries(this.attributes, this.sqlEnv, undefined)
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

		const { sql } = generateSQLQuery(
			this.queryConfig,
			this.deps.filterContexts,
			this.deps.inlineQueries,
			undefined,
			this.projectSettings.first_day_of_week,
			this.deps.connection.dialect
		);

		// Execute query directly without caching
		return await this.deps.connection.query(sql, { noCache: true });
	}
}
