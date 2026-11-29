import type { ComponentSql } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import type { SQLQueryConfig } from '../../common/sql-options';
import { optionsInputSql } from '../button_group/sql';
import type { schema } from './schema';

export type InputTabsSqlProps = UserComponentProps<typeof schema>;

export const inputTabsSql: ComponentSql<InputTabsSqlProps, undefined, SQLQueryConfig> =
	optionsInputSql;
