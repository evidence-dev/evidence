import type { UserComponentProps } from '../../../types';
import {
	UserComponentModel,
	type WithDefaults,
	type UserComponentModelInit
} from '../../../UserComponentModel';
import { TableModel } from '../TableModel.svelte';
import type { schema } from './schema';
import type { UnifiedColumnDefinition } from '../unified-column-definition.types';
import { pivotColumn } from './columns';

type PivotAttributes = UserComponentProps<typeof schema>;

type PivotModelGenerics = WithDefaults<{
	Attributes: PivotAttributes;
	ParentRequired: true;
	ValidParents: [typeof TableModel];
	ValidChildren: [];
}>;

export class PivotModel extends UserComponentModel<PivotModelGenerics> {
	constructor(init: UserComponentModelInit<PivotModelGenerics>) {
		super(init, {
			parentRequired: true,
			validParentClasses: [TableModel],
			validChildClasses: []
		});
	}

	readonly column: UnifiedColumnDefinition | undefined = $derived(
		this.hasBlockingError ? undefined : pivotColumn(this.attributes, this.sqlEnv)
	);
}
