import { UserComponentModel } from '../../../UserComponentModel/UserComponentModel.svelte';
import type { UserComponentModelInit, WithDefaults } from '../../../UserComponentModel/types';
import type { SQLQueryConfig } from '../../../common/sql-options';
import { Query, type SerializedQuery } from '../../../../Query.svelte';
import type { UserComponentProps } from '../../../types';
import type { schema } from './schema';
import { ifSql } from './sql';
import { stableQueries } from '../../../component-sql';

type IfAttributes = UserComponentProps<typeof schema>;

type SerializedIf = {
	query: SerializedQuery;
};

type IfModelGenerics = WithDefaults<{
	Attributes: IfAttributes;
	Serialized: SerializedIf;
}>;

export class IfModel extends UserComponentModel<IfModelGenerics> {
	readonly query: Query;

	constructor(init: UserComponentModelInit<IfModelGenerics>) {
		super(init, {
			validChildClasses: undefined
		});

		this.query = new Query(() => this.queryConfig, init.deps, {}, init.serialized?.query);
	}

	#keepStable = stableQueries<SQLQueryConfig>();
	readonly queries = $derived(
		this.#keepStable(
			this.hasBlockingError ? [] : ifSql.queries(this.attributes, this.sqlEnv, undefined)
		)
	);
	readonly queryConfig: SQLQueryConfig | undefined = $derived(
		this.queries.find((q) => q.role === 'data')?.config
	);

	async init(): Promise<void> {
		await this.query.init();
	}

	toSerialized(): SerializedIf {
		return {
			query: this.query.toSerialized()
		};
	}
}
