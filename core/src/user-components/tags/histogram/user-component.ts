import type { UserComponent } from '../../types';
import Histogram from './Histogram.svelte';
import { schema } from './schema';
import { histogramSql } from './sql';

export const userComponent: UserComponent<typeof schema> = {
	schema,
	Component: Histogram,
	sql: histogramSql
};

export { schema };
export type {
	HistogramProps,
	HistogramUserProps,
	HistogramInternalProps
} from './Histogram.svelte';
