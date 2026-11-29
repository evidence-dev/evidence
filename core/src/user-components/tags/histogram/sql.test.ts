import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { SnowflakeDialect } from '../../../sql-dialect';
import { histogramSql, type HistogramSqlProps } from './sql';

const fixture = sqlFixture({
	dropdowns: { region_dd: { value: 'North', column: 'region' }, val_col: 'cost' },
	textInputs: { bins: '5', no_default: undefined },
	inlineQueries: { order_totals: 'select order_id, amount + cost as total from csql.sales' }
});

function sql(props: Record<string, unknown>, f = fixture) {
	return f.render(histogramSql.queries(props as unknown as HistogramSqlProps, f.env, undefined));
}

describe('histogram sql', () => {
	it('bins a value with Rice-rule bins by default', () => {
		expect(sql({ data: 'csql.sales', value: 'amount' })).toMatchInlineSnapshot(`
			"-- data

						WITH stats AS (
							SELECT
								min(amount) AS "min_val",
								max(amount) AS "max_val",
								ceil(2 * power(count(*), 1.0 / 3)) AS "rice_bin_count"
							FROM csql.sales
							
						),
						binned AS (
							SELECT
								floor((amount - stats."min_val") / ((stats."max_val" - stats."min_val") / stats."rice_bin_count")) AS "bin_index",
								stats."min_val" AS "min_val",
								((stats."max_val" - stats."min_val") / stats."rice_bin_count") AS "bin_width"
							FROM csql.sales
							CROSS JOIN stats
							
						)
						SELECT
							"bin_index",
							"min_val" + "bin_index" * "bin_width" AS "bin_start",
							"min_val" + ("bin_index" + 1) * "bin_width" AS "bin_end",
							
							count(*) AS "frequency"
						FROM binned
						GROUP BY
							"bin_index",
							"min_val",
							"bin_width"
						ORDER BY
							"bin_index"
						
					"
		`);
	});

	it('series, bin_count, where and limit', () => {
		expect(
			sql({
				data: 'csql.sales',
				value: 'amount',
				series: 'region',
				bin_count: 8,
				where: 'quantity > 2',
				limit: 50
			})
		).toMatchInlineSnapshot(`
			"-- data

						WITH stats AS (
							SELECT
								min(amount) AS "min_val",
								max(amount) AS "max_val",
								ceil(2 * power(count(*), 1.0 / 3)) AS "rice_bin_count"
							FROM csql.sales
							WHERE quantity > 2
						),
						binned AS (
							SELECT
								floor((amount - stats."min_val") / ((stats."max_val" - stats."min_val") / 8)) AS "bin_index",
								stats."min_val" AS "min_val",
								((stats."max_val" - stats."min_val") / 8) AS "bin_width", region
							FROM csql.sales
							CROSS JOIN stats
							WHERE quantity > 2
						)
						SELECT
							"bin_index",
							"min_val" + "bin_index" * "bin_width" AS "bin_start",
							"min_val" + ("bin_index" + 1) * "bin_width" AS "bin_end",
							region,
							count(*) AS "frequency"
						FROM binned
						GROUP BY
							"bin_index",
							"min_val",
							"bin_width", region
						ORDER BY
							"bin_index", region
						LIMIT 50
					"
		`);
	});

	it('bin_width', () => {
		expect(sql({ data: 'csql.sales', value: 'cost', bin_width: 100 })).toMatchInlineSnapshot(`
			"-- data

						WITH stats AS (
							SELECT
								min(cost) AS "min_val",
								max(cost) AS "max_val",
								ceil(2 * power(count(*), 1.0 / 3)) AS "rice_bin_count"
							FROM csql.sales
							
						),
						binned AS (
							SELECT
								floor((cost - stats."min_val") / 100) AS "bin_index",
								stats."min_val" AS "min_val",
								100 AS "bin_width"
							FROM csql.sales
							CROSS JOIN stats
							
						)
						SELECT
							"bin_index",
							"min_val" + "bin_index" * "bin_width" AS "bin_start",
							"min_val" + ("bin_index" + 1) * "bin_width" AS "bin_end",
							
							count(*) AS "frequency"
						FROM binned
						GROUP BY
							"bin_index",
							"min_val",
							"bin_width"
						ORDER BY
							"bin_index"
						
					"
		`);
	});

	it('folds filters into its own WHERE, alongside where', () => {
		expect(
			sql({
				data: 'csql.sales',
				value: 'amount',
				filters: ['region_dd'],
				where: "channel = 'Web'"
			})
		).toMatchInlineSnapshot(`
			"-- data

						WITH stats AS (
							SELECT
								min(amount) AS "min_val",
								max(amount) AS "max_val",
								ceil(2 * power(count(*), 1.0 / 3)) AS "rice_bin_count"
							FROM csql.sales
							WHERE (channel = 'Web') AND (region='North')
						),
						binned AS (
							SELECT
								floor((amount - stats."min_val") / ((stats."max_val" - stats."min_val") / stats."rice_bin_count")) AS "bin_index",
								stats."min_val" AS "min_val",
								((stats."max_val" - stats."min_val") / stats."rice_bin_count") AS "bin_width"
							FROM csql.sales
							CROSS JOIN stats
							WHERE (channel = 'Web') AND (region='North')
						)
						SELECT
							"bin_index",
							"min_val" + "bin_index" * "bin_width" AS "bin_start",
							"min_val" + ("bin_index" + 1) * "bin_width" AS "bin_end",
							
							count(*) AS "frequency"
						FROM binned
						GROUP BY
							"bin_index",
							"min_val",
							"bin_width"
						ORDER BY
							"bin_index"
						
					"
		`);
	});

	it('inputs, with and without values', () => {
		expect(
			sql({
				data: 'csql.sales',
				value: '{{val_col}}',
				bin_count: '{{bins}}',
				where: 'product = {{no_default}}'
			})
		).toMatchInlineSnapshot(`
			"-- data

						WITH stats AS (
							SELECT
								min(cost) AS "min_val",
								max(cost) AS "max_val",
								ceil(2 * power(count(*), 1.0 / 3)) AS "rice_bin_count"
							FROM csql.sales
							WHERE product = 
						),
						binned AS (
							SELECT
								floor((cost - stats."min_val") / ((stats."max_val" - stats."min_val") / 5)) AS "bin_index",
								stats."min_val" AS "min_val",
								((stats."max_val" - stats."min_val") / 5) AS "bin_width"
							FROM csql.sales
							CROSS JOIN stats
							WHERE product = 
						)
						SELECT
							"bin_index",
							"min_val" + "bin_index" * "bin_width" AS "bin_start",
							"min_val" + ("bin_index" + 1) * "bin_width" AS "bin_end",
							
							count(*) AS "frequency"
						FROM binned
						GROUP BY
							"bin_index",
							"min_val",
							"bin_width"
						ORDER BY
							"bin_index"
						
					"
		`);
	});

	it('interpolates an inline query as data itself', () => {
		expect(sql({ data: 'order_totals', value: 'total' })).toMatchInlineSnapshot(`
			"-- data

						WITH stats AS (
							SELECT
								min(total) AS "min_val",
								max(total) AS "max_val",
								ceil(2 * power(count(*), 1.0 / 3)) AS "rice_bin_count"
							FROM (select order_id, amount + cost as total from csql.sales) "__ev_inline_order_totals"
							
						),
						binned AS (
							SELECT
								floor((total - stats."min_val") / ((stats."max_val" - stats."min_val") / stats."rice_bin_count")) AS "bin_index",
								stats."min_val" AS "min_val",
								((stats."max_val" - stats."min_val") / stats."rice_bin_count") AS "bin_width"
							FROM (select order_id, amount + cost as total from csql.sales) "__ev_inline_order_totals"
							CROSS JOIN stats
							
						)
						SELECT
							"bin_index",
							"min_val" + "bin_index" * "bin_width" AS "bin_start",
							"min_val" + ("bin_index" + 1) * "bin_width" AS "bin_end",
							
							count(*) AS "frequency"
						FROM binned
						GROUP BY
							"bin_index",
							"min_val",
							"bin_width"
						ORDER BY
							"bin_index"
						
					"
		`);
	});

	it('quotes per dialect', () => {
		expect(sql({ data: 'sales', value: 'amount' }, sqlFixture({ dialect: new SnowflakeDialect() })))
			.toMatchInlineSnapshot(`
			"-- data

						WITH stats AS (
							SELECT
								min(amount) AS "min_val",
								max(amount) AS "max_val",
								ceil(2 * power(count(*), 1.0 / 3)) AS "rice_bin_count"
							FROM sales
							
						),
						binned AS (
							SELECT
								floor((amount - stats."min_val") / ((stats."max_val" - stats."min_val") / stats."rice_bin_count")) AS "bin_index",
								stats."min_val" AS "min_val",
								((stats."max_val" - stats."min_val") / stats."rice_bin_count") AS "bin_width"
							FROM sales
							CROSS JOIN stats
							
						)
						SELECT
							"bin_index",
							"min_val" + "bin_index" * "bin_width" AS "bin_start",
							"min_val" + ("bin_index" + 1) * "bin_width" AS "bin_end",
							
							count(*) AS "frequency"
						FROM binned
						GROUP BY
							"bin_index",
							"min_val",
							"bin_width"
						ORDER BY
							"bin_index"
						
					"
		`);
	});
});
