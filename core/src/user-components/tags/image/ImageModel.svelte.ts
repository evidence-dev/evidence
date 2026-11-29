import { Query, type SerializedQuery } from '../../../Query.svelte';
import type { AnyRowType } from '../../interfaces/query-service';
import { type UserComponentProps } from '../../types';
import type { schema } from './schema';
import {
	UserComponentModel,
	type WithDefaults,
	type UserComponentModelInit
} from '../../UserComponentModel';
import type { SQLQueryConfig } from '../../common/sql-options';
import { processColumnExpression } from '../../common/sql-expression-utils';
import { imageSql, resolveImageSqlInputs } from './sql';
import { stableQueries } from '../../component-sql';

type ImageAttributes = UserComponentProps<typeof schema>;

type SerializedImage = {
	query: SerializedQuery;
};

type ImageModelGenerics = WithDefaults<{
	Attributes: ImageAttributes;
	Serialized: SerializedImage;
}>;

export class ImageModel extends UserComponentModel<ImageModelGenerics> {
	readonly query: Query;

	constructor(init: UserComponentModelInit<ImageModelGenerics>) {
		super(init, {
			validChildClasses: undefined
		});

		this.query = new Query(
			() => this.queryConfig,
			init.deps,
			{ refreshInterval: () => this.attributes.refresh_interval },
			init.serialized?.query
		);
	}

	readonly sqlInputs = $derived(resolveImageSqlInputs(this.attributes, this.sqlEnv));
	readonly isDataDriven = $derived(this.sqlInputs.isDataDriven);
	readonly resolvedData = $derived(this.sqlInputs.data);
	readonly resolvedColumn = $derived(this.sqlInputs.column);
	readonly resolvedDarkColumn = $derived(this.sqlInputs.darkColumn);
	readonly resolvedDescriptionColumn = $derived(this.sqlInputs.descriptionColumn);
	readonly resolvedWhere = $derived(this.sqlInputs.where);
	readonly resolvedUrl = $derived(this.resolveText(this.attributes.url));
	readonly resolvedDarkUrl = $derived(this.resolveText(this.attributes.dark_url));
	readonly resolvedDescription = $derived(this.resolveText(this.attributes.description));

	#keepStable = stableQueries<SQLQueryConfig>();
	readonly queries = $derived(
		this.#keepStable(
			this.hasBlockingError ? [] : imageSql.queries(this.attributes, this.sqlEnv, undefined)
		)
	);
	readonly queryConfig: SQLQueryConfig | undefined = $derived(
		this.queries.find((q) => q.role === 'data')?.config
	);

	private readonly firstRow: AnyRowType | undefined = $derived.by(
		() => this.query.result?.rows?.[0]
	);

	private columnValue(column: string | undefined): string | undefined {
		const row = this.firstRow;
		if (!column || !row) return undefined;
		const { alias } = processColumnExpression({ value: column }, this.deps.connection.dialect);
		const value = row[alias];
		return value === null || value === undefined || value === '' ? undefined : String(value);
	}

	// Mode-aware display values: query row in data mode, static attributes otherwise
	readonly imageUrl = $derived.by(() =>
		this.isDataDriven ? this.columnValue(this.resolvedColumn) : this.resolvedUrl
	);

	readonly darkImageUrl = $derived.by(() =>
		this.isDataDriven ? this.columnValue(this.resolvedDarkColumn) : this.resolvedDarkUrl
	);

	readonly imageDescription = $derived.by(() =>
		this.isDataDriven
			? (this.columnValue(this.resolvedDescriptionColumn) ?? this.resolvedDescription)
			: this.resolvedDescription
	);

	async init(): Promise<void> {
		await this.query.init();
	}

	toSerialized(): SerializedImage {
		return {
			query: this.query.toSerialized()
		};
	}
}
