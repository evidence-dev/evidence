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
import {
	createModelCrossFilterBinding,
	withCrossFilterProps,
	type CrossFilterBinding
} from '../../../cross-filter/cross-filter-binding.svelte';
import { deltaSql, resolveDeltaSqlInputs } from './sql';
import { stableQueries } from '../../component-sql';

type DeltaAttributes = UserComponentProps<typeof schema>;

type SerializedDelta = {
	query: SerializedQuery;
};

type DeltaModelGenerics = WithDefaults<{
	Attributes: DeltaAttributes;
	Serialized: SerializedDelta;
}>;

export class DeltaModel extends UserComponentModel<DeltaModelGenerics> {
	readonly query: Query;
	readonly crossFilter: CrossFilterBinding;

	constructor(init: UserComponentModelInit<DeltaModelGenerics>) {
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

	readonly sqlInputs = $derived(resolveDeltaSqlInputs(this.attributes, this.sqlEnv));
	readonly resolvedData = $derived(this.sqlInputs.data);
	readonly resolvedValue = $derived(this.sqlInputs.value);
	readonly resolvedMetric = $derived(this.sqlInputs.metric);
	readonly resolvedText = $derived(this.resolveText(this.attributes.text));
	readonly resolvedWhere = $derived(this.sqlInputs.where);

	readonly metricCompiled = $derived(this.sqlInputs.metricCompiled);

	// Explicit `fmt` wins; otherwise inherit the metric's declared format.
	readonly resolvedFmt = $derived.by(() => {
		const explicit = this.resolveText(this.attributes.fmt);
		if (explicit) return explicit;
		return this.metricCompiled?.columnFormats[this.metricCompiled.name];
	});

	readonly resolvedDateRange = $derived(this.sqlInputs.dateRange);
	readonly resolvedComparison = $derived(this.sqlInputs.comparison);

	readonly comparisonConfig = $derived.by(() => {
		return buildComparisonQueryConfig(
			this.resolvedComparison,
			this.valueProcessed,
			this.resolvedDateRange
		);
	});

	readonly comparisonId: string | null = $derived(this.comparisonConfig?.id ?? null);

	#keepStable = stableQueries<SQLQueryConfig>();
	readonly queries = $derived.by(() =>
		this.#keepStable(
			this.hasBlockingError
				? []
				: deltaSql.queries(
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

	toSerialized(): SerializedDelta {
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
