import { Query, type SerializedQuery } from '../../../Query.svelte';
import { type UserComponentProps } from '../../types';
import type { schema } from './schema';
import {
	UserComponentModel,
	type WithDefaults,
	type UserComponentModelInit
} from '../../UserComponentModel';
import type { SQLQueryConfig } from '../../common/sql-options';
import {
	processColumnExpression,
	type ProcessedColumnExpression
} from '../../common/sql-expression-utils';
import { buildComparisonQueryConfig } from '../../common/build-comparisons';
import { buildValueSQLConfig } from './build-value-sql';
import {
	createModelCrossFilterBinding,
	withCrossFilterProps,
	type CrossFilterBinding
} from '../../../cross-filter/cross-filter-binding.svelte';
import { valueSql, resolveValueSqlInputs } from './sql';
import { stableQueries } from '../../component-sql';

type ValueAttributes = UserComponentProps<typeof schema>;

type SerializedValue = {
	query: SerializedQuery;
};

type ValueModelGenerics = WithDefaults<{
	Attributes: ValueAttributes;
	Serialized: SerializedValue;
}>;

export class ValueModel extends UserComponentModel<ValueModelGenerics> {
	readonly query: Query;
	readonly crossFilter: CrossFilterBinding;

	constructor(init: UserComponentModelInit<ValueModelGenerics>) {
		super(init, {
			validChildClasses: undefined
		});

		this.crossFilter = createModelCrossFilterBinding(this, {
			enabled: () => this.attributes.cross_filter,
			data: () => this.metricCompiled?.base ?? this.resolvedData,
			connection: () => this.deps.connection
		});

		this.query = new Query(
			() => this.queryConfig,
			init.deps,
			{ refreshInterval: () => this.attributes.refresh_interval },
			init.serialized?.query
		);
	}

	readonly sqlInputs = $derived(resolveValueSqlInputs(this.attributes, this.sqlEnv));
	readonly resolvedData = $derived(this.sqlInputs.data);
	readonly resolvedValue = $derived(this.sqlInputs.value);
	readonly resolvedMetric = $derived(this.sqlInputs.metric);

	readonly metricCompiled = $derived(this.sqlInputs.metricCompiled);

	readonly resolvedFmt = $derived.by(() => {
		const explicit = this.resolveText(this.attributes.fmt);
		if (explicit) return explicit;
		return this.metricCompiled?.columnFormats[this.metricCompiled.name];
	});
	readonly resolvedColor = $derived(this.resolveText(this.attributes.color));
	readonly resolvedInfo = $derived(this.resolveText(this.attributes.info));
	readonly resolvedInfo_link = $derived(this.resolveText(this.attributes.info_link));
	readonly resolvedInfo_link_title = $derived(this.resolveText(this.attributes.info_link_title));
	readonly resolvedWhere = $derived(this.sqlInputs.where);
	readonly resolvedDateRange = $derived(this.sqlInputs.dateRange);
	readonly resolvedComparison = $derived(this.sqlInputs.comparison);

	// Exposed for Value.svelte + Delta; buildValueSQLConfig recomputes internally.
	readonly comparisonId: string | null = $derived.by(() => {
		const config = buildComparisonQueryConfig(
			this.resolvedComparison,
			this.valueProcessed,
			this.resolvedDateRange
		);
		return config?.id ?? null;
	});

	#keepStable = stableQueries<SQLQueryConfig>();
	readonly queries = $derived.by(() =>
		this.#keepStable(
			this.hasBlockingError
				? []
				: valueSql.queries(
						withCrossFilterProps(this.attributes, this.crossFilter),
						this.sqlEnv,
						undefined
					)
		)
	);
	readonly queryConfig: SQLQueryConfig | undefined = $derived(
		this.queries.find((q) => q.role === 'data')?.config
	);

	async init(): Promise<void> {
		await this.query.init();
	}

	toSerialized(): SerializedValue {
		return {
			query: this.query.toSerialized()
		};
	}

	readonly valueProcessed: ProcessedColumnExpression = $derived.by(() => {
		return processColumnExpression(
			{
				value: this.metricCompiled?.valueExpression ?? this.resolvedValue ?? ''
			},
			this.deps.connection.dialect
		);
	});
}
