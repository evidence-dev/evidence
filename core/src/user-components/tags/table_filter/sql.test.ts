import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { tableFilterSql, type TableFilterSqlProps, type TableFilterSqlState } from './sql';
import type { FilterState } from './types';

const fixture = sqlFixture();
const props = { id: 'tf', data: 'csql.sales' } as TableFilterSqlProps;
const closed = tableFilterSql.initialState!(props);

const regionIsEast: FilterState = {
	filters: [
		{ columnId: 'region', conditions: [{ type: 'string', operator: 'in', value: ['East'] }] },
		{ columnId: 'amount', conditions: [{ type: 'number', operator: 'greater_than', value: 100 }] }
	],
	conjunction: 'AND',
	active: true
};

function sql(state: TableFilterSqlState, p: TableFilterSqlProps = props) {
	return fixture.render(tableFilterSql.queries(p, fixture.env, state));
}

describe('table_filter sql', () => {
	it('issues nothing until a column with a value picker is open', () => {
		expect(sql(closed)).toBe('');
		expect(sql({ ...closed, column: { name: 'order_date', type: 'date' } })).toBe('');
	});

	it('a string column lists its values, narrowed by the other columns and the search', () => {
		expect(
			[
				sql({ ...closed, column: { name: 'region', type: 'string' } }),
				sql({
					...closed,
					column: { name: 'product', type: 'string' },
					filterState: regionIsEast,
					search: "o'b"
				}),
				sql(
					{ ...closed, column: { name: 'region', type: 'string' }, filterState: regionIsEast },
					{ ...props, minimumRecords: 5 }
				)
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- values
			SELECT region AS "value", COUNT(*) AS "count"
			 FROM csql.sales
			 WHERE (region IS NOT NULL)
			 GROUP BY ALL
			 
			 
			 ORDER BY region LIMIT 10000

			-- values
			SELECT product AS "value", COUNT(*) AS "count"
			 FROM csql.sales
			 WHERE (product IS NOT NULL AND ((region IN ('East') AND amount > 100)) AND CAST(product AS Nullable(String)) ILIKE '%o\\'b%')
					GROUP BY ALL
					
					
					ORDER BY product LIMIT 10000

			-- values
			SELECT region AS "value", COUNT(*) AS "count"
			 FROM csql.sales
			 WHERE (region IS NOT NULL AND (amount > 100))
			 GROUP BY ALL
			 
			 
			 ORDER BY COUNT(*) DESC, region LIMIT 10000"
		`);
	});

	it('"Select all" loads every match of its search separately', () => {
		expect(
			sql({ ...closed, column: { name: 'region', type: 'string' }, search: 'we', matchAll: 'e' })
		).toMatchInlineSnapshot(`
			"-- values
			SELECT region AS "value", COUNT(*) AS "count"
			 FROM csql.sales
			 WHERE (region IS NOT NULL AND CAST(region AS Nullable(String)) ILIKE '%we%')
			 GROUP BY ALL
			 
			 
			 ORDER BY region LIMIT 10000

			-- match_all
			SELECT region AS "value", COUNT(*) AS "count"
			 FROM csql.sales
			 WHERE (region IS NOT NULL AND CAST(region AS Nullable(String)) ILIKE '%e%')
			 GROUP BY ALL
			 
			 
			 ORDER BY region LIMIT 10000"
		`);
	});

	it('a numeric column draws a histogram', () => {
		expect(sql({ ...closed, column: { name: 'amount', type: 'number' } })).toMatchInlineSnapshot(`
			"-- histogram

			-- make the display height at least 1 for anything that has a height >0
			WITH max_data AS (
			    SELECT max(amount) AS max_val
			    FROM csql.sales
			),

			buckets AS (
			    SELECT 
			        floor(amount / (max_val / 21)) - 1 AS bucket,
			        floor(amount / (max_val / 21)) * (max_val / 21) AS range_min,
					(floor(amount / (max_val / 21)) + 1) * (max_val / 21) AS range_max,
			        count(*) AS height
			    FROM 
			        csql.sales,
			        max_data
			    GROUP BY 
			        bucket, range_min, range_max
			),

			max_height AS (
			    SELECT max(height) AS max_height
			    FROM buckets
			)

			SELECT 
			    bucket,
			    range_min AS lower_bound,
			    range_max AS upper_bound,
			    height,
			    CASE 
			        WHEN height = 0 THEN 0
			        ELSE GREATEST(10, ROUND((height / max_height) * 100)) 
			    END AS display_height
			FROM 
			    buckets,
			    max_height
			ORDER BY 
			    bucket WITH FILL
				"
		`);
	});
});
