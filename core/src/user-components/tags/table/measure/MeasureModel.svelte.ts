import { type UserComponentProps } from '../../../types';
import type { schema } from './schema';
import { TableModel } from '../TableModel.svelte';
import type { UnifiedColumnDefinition } from '../unified-column-definition.types';
import {
	UserComponentModel,
	type WithDefaults,
	type UserComponentModelInit
} from '../../../UserComponentModel';
import { measureColumns, measureMetric } from './columns';

type MeasureAttributes = UserComponentProps<typeof schema>;

type MeasureModelGenerics = WithDefaults<{
	Attributes: MeasureAttributes;
	ParentRequired: true;
	ValidParents: [typeof TableModel];
	ValidChildren: [];
}>;

export class MeasureModel extends UserComponentModel<MeasureModelGenerics> {
	constructor(init: UserComponentModelInit<MeasureModelGenerics>) {
		super(init, {
			parentRequired: true,
			validParentClasses: [TableModel],
			validChildClasses: []
		});
	}

	// `metric="revenue"` resolves the aggregate SQL, format, and label from the
	// catalog.
	readonly #metric = $derived(measureMetric(this.attributes, this.sqlEnv));
	readonly resolvedMetric = $derived(this.#metric.resolvedMetric);
	readonly metricCompiled = $derived(this.#metric.metricCompiled);
	/** The metric view's base relation, for the parent table to use as its FROM. */
	get metricBase(): string | undefined {
		return this.metricCompiled?.base;
	}

	readonly columns: UnifiedColumnDefinition[] = $derived(
		this.hasBlockingError
			? []
			: measureColumns(
					this.attributes,
					this.sqlEnv,
					(this.parent as TableModel | undefined)?.attributes
				)
	);
}
