import { type UserComponentProps } from '../../../types';
import type { schema } from './schema';
import type { UnifiedColumnDefinition } from '../unified-column-definition.types';
import { TableModel } from '../TableModel.svelte';
import {
	UserComponentModel,
	type WithDefaults,
	type UserComponentModelInit
} from '../../../UserComponentModel';
import { dimensionColumns } from './columns';

type DimensionAttributes = UserComponentProps<typeof schema>;

type DimensionModelGenerics = WithDefaults<{
	Attributes: DimensionAttributes;
	ParentRequired: true;
	ValidParents: [typeof TableModel];
	ValidChildren: [];
}>;

export class DimensionModel extends UserComponentModel<DimensionModelGenerics> {
	constructor(init: UserComponentModelInit<DimensionModelGenerics>) {
		super(init, {
			parentRequired: true,
			validParentClasses: [TableModel],
			validChildClasses: []
		});
	}

	readonly columns: UnifiedColumnDefinition[] = $derived(
		this.hasBlockingError ? [] : dimensionColumns(this.attributes, this.sqlEnv)
	);
}
