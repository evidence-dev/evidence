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
import {
	createModelCrossFilterBinding,
	withCrossFilterProps,
	type CrossFilterBinding
} from '../../../cross-filter/cross-filter-binding.svelte';
import { progressBarsSql, resolveProgressBarsSqlInputs } from './sql';
import { stableQueries } from '../../component-sql';

type ProgressBarsAttributes = UserComponentProps<typeof schema>;

type SerializedProgressBars = {
	query: SerializedQuery;
};

type ProgressBarsModelGenerics = WithDefaults<{
	Attributes: ProgressBarsAttributes;
	Serialized: SerializedProgressBars;
}>;

export class ProgressBarsModel extends UserComponentModel<ProgressBarsModelGenerics> {
	readonly query: Query;
	readonly crossFilter: CrossFilterBinding;

	constructor(init: UserComponentModelInit<ProgressBarsModelGenerics>) {
		super(init, {
			validChildClasses: undefined
		});

		this.crossFilter = createModelCrossFilterBinding(this, {
			enabled: () => this.attributes.cross_filter,
			data: () => this.resolvedData,
			connection: () => this.deps.connection
		});

		this.query = new Query(() => this.queryConfig, init.deps, {}, init.serialized?.query);
	}

	readonly sqlInputs = $derived(resolveProgressBarsSqlInputs(this.attributes, this.sqlEnv));
	readonly resolvedMetric = $derived(this.sqlInputs.metric);
	readonly metricCompiled = $derived(this.sqlInputs.metricCompiled);
	readonly resolvedData = $derived(this.sqlInputs.data);
	readonly resolvedDimension = $derived(this.sqlInputs.dimension);
	readonly resolvedNumerator = $derived(this.sqlInputs.numerator);
	readonly resolvedDenominator = $derived(this.sqlInputs.denominator);
	readonly resolvedWhere = $derived(this.sqlInputs.where);
	readonly resolvedTitle = $derived(this.resolveText(this.attributes.title));
	readonly resolvedFmt = $derived(
		this.resolveText(this.attributes.fmt) ??
			(this.metricCompiled
				? this.metricCompiled.columnFormats[this.metricCompiled.name]
				: undefined)
	);

	readonly dimensionProcessed: ProcessedColumnExpression = $derived.by(() => {
		return processColumnExpression(
			{
				value: this.resolvedDimension,
				type: 'dimension'
			},
			this.deps.connection.dialect
		);
	});

	readonly numeratorProcessed: ProcessedColumnExpression = $derived.by(() => {
		return processColumnExpression(
			{
				value: this.resolvedNumerator
			},
			this.deps.connection.dialect
		);
	});

	readonly denominatorProcessed: ProcessedColumnExpression = $derived.by(() => {
		return processColumnExpression(
			{
				// In raw mode always set; in metric mode falls back to the metric's
				// aggregate. Empty string is safe — processColumnExpression returns
				// safe empties for an unresolved input and the queryConfig guards
				// above prevent a query from firing.
				value: this.resolvedDenominator ?? ''
			},
			this.deps.connection.dialect
		);
	});

	#keepStable = stableQueries<SQLQueryConfig>();
	readonly queries = $derived.by(() =>
		this.#keepStable(
			this.hasBlockingError
				? []
				: progressBarsSql.queries(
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

	toSerialized(): SerializedProgressBars {
		return {
			query: this.query.toSerialized()
		};
	}
}
