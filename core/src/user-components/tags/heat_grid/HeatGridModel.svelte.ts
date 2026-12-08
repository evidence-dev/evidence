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
import { heatGridSql, resolveHeatGridSqlInputs } from './sql';
import { stableQueries } from '../../component-sql';

type HeatGridAttributes = UserComponentProps<typeof schema>;

type SerializedHeatGrid = {
	query: SerializedQuery;
};

type HeatGridModelGenerics = WithDefaults<{
	Attributes: HeatGridAttributes;
	Serialized: SerializedHeatGrid;
}>;

export class HeatGridModel extends UserComponentModel<HeatGridModelGenerics> {
	readonly query: Query;
	readonly crossFilter: CrossFilterBinding;

	constructor(init: UserComponentModelInit<HeatGridModelGenerics>) {
		super(init, {
			validChildClasses: undefined
		});

		this.crossFilter = createModelCrossFilterBinding(this, {
			enabled: () => this.attributes.cross_filter,
			data: () => this.metricCompiled?.base ?? this.resolvedData,
			connection: () => this.deps.connection
		});

		this.query = new Query(() => this.queryConfig, init.deps, {}, init.serialized?.query);
	}

	readonly sqlInputs = $derived(resolveHeatGridSqlInputs(this.attributes, this.sqlEnv));
	readonly resolvedData = $derived(this.sqlInputs.data);
	readonly resolvedDimension = $derived(this.sqlInputs.dimension);
	readonly resolvedValue = $derived(this.sqlInputs.value);
	readonly resolvedMetric = $derived(this.sqlInputs.metric);
	readonly resolvedWhere = $derived(this.sqlInputs.where);
	readonly resolvedTitle = $derived(this.resolveText(this.attributes.title));
	readonly resolvedUnits = $derived(this.resolveText(this.attributes.units));

	readonly metricCompiled = $derived(this.sqlInputs.metricCompiled);

	readonly resolvedFmt = $derived.by(() => {
		const explicit = this.resolveText(this.attributes.fmt);
		if (explicit) return explicit;
		return this.metricCompiled?.columnFormats[this.metricCompiled.name];
	});

	readonly dimensionProcessed: ProcessedColumnExpression = $derived.by(() =>
		processColumnExpression(
			{ value: this.resolvedDimension, type: 'dimension' },
			this.deps.connection.dialect
		)
	);

	readonly valueProcessed: ProcessedColumnExpression = $derived.by(() =>
		processColumnExpression(
			{ value: this.metricCompiled?.valueExpression ?? this.resolvedValue ?? '' },
			this.deps.connection.dialect
		)
	);

	#keepStable = stableQueries<SQLQueryConfig>();
	readonly queries = $derived.by(() =>
		this.#keepStable(
			this.hasBlockingError
				? []
				: heatGridSql.queries(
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

	toSerialized(): SerializedHeatGrid {
		return {
			query: this.query.toSerialized()
		};
	}
}
