import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../../../test-utils/component-sql';
import { referenceLineSql } from './reference_line/sql';
import { referenceAreaSql } from './reference_area/sql';
import { referencePointSql } from './reference_point/sql';

const fixture = sqlFixture({
	dropdowns: { region_dd: { value: 'North', column: 'region' } },
	textInputs: { min_amount: '500' },
	inlineQueries: { targets: "select toDate('2025-06-01') as d, 9000 as goal, 'Mid' as lbl" }
});

type Spec = typeof referenceLineSql | typeof referenceAreaSql | typeof referencePointSql;

function sql(spec: Spec, props: Record<string, unknown>) {
	return fixture.render(spec.queries(props as never, fixture.env, undefined));
}

describe('reference sql', () => {
	it('static references (no data, or a literal coordinate) issue nothing', () => {
		expect(sql(referenceLineSql, { y: 5000, label: 'static' })).toBe('');
		expect(sql(referenceLineSql, { data: 'targets', y: 5000 })).toBe('');
		expect(sql(referenceAreaSql, { x_min: '2025-03-01', x_max: '2025-05-01' })).toBe('');
		expect(sql(referencePointSql, { data: 'targets', x: 'd', y: 1000 })).toBe('');
		expect(sql(referencePointSql, { data: 'targets' })).toBe('');
	});

	it('reference_line: columns in x, y, x1, y1, x2, y2, label order', () => {
		expect(
			[
				sql(referenceLineSql, { data: 'targets', y: 'goal', label: 'lbl' }),
				sql(referenceLineSql, {
					data: 'csql.sales',
					x: 'max(order_date)',
					label: "'Latest'",
					filters: ['region_dd']
				}),
				sql(referenceLineSql, {
					data: 'csql.sales',
					x1: 'min(order_date)',
					y1: 'min(amount)',
					x2: 'max(order_date)',
					y2: 'max(amount)',
					where: 'amount > {{min_amount}}'
				})
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- reference
			SELECT goal AS "goal", lbl AS "lbl"
			 FROM (select toDate('2025-06-01') as d, 9000 as goal, 'Mid' as lbl) "__ev_inline_targets"
			 
			 GROUP BY ALL

			-- reference
			SELECT max(order_date) AS "max_order_date", 'Latest' AS "latest"
			 FROM csql.sales
			 WHERE (region='North')
			 GROUP BY ALL

			-- reference
			SELECT min(order_date) AS "min_order_date", min(amount) AS "min_amount", max(order_date) AS "max_order_date", max(amount) AS "max_amount"
			 FROM csql.sales
			 WHERE (amount > 500)
			 GROUP BY ALL"
		`);
	});

	it('reference_area: label first, then the bounds', () => {
		expect(
			[
				sql(referenceAreaSql, {
					data: 'csql.sales',
					x_min: 'min(order_date)',
					x_max: 'max(order_date)',
					label: "'All'",
					where: "region = 'North'"
				}),
				sql(referenceAreaSql, {
					data: 'targets',
					y_min: 'goal - 1000',
					y_max: 'goal',
					filters: ['region_dd']
				})
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- reference
			SELECT 'All' AS "all", min(order_date) AS "min_order_date", max(order_date) AS "max_order_date"
			 FROM csql.sales
			 WHERE (region = 'North')
			 GROUP BY ALL

			-- reference
			SELECT goal - 1000 AS "goal_1000", goal AS "goal"
			 FROM (select toDate('2025-06-01') as d, 9000 as goal, 'Mid' as lbl) "__ev_inline_targets"
			 WHERE (region='North')
			 GROUP BY ALL"
		`);
	});

	it('reference_point', () => {
		expect(
			[
				sql(referencePointSql, { data: 'targets', x: 'd', y: 'goal', label: 'lbl' }),
				sql(referencePointSql, {
					data: 'csql.sales',
					x: 'max(order_date)',
					y: 'max(amount)',
					label: 'max(amount)',
					where: 'amount > {{min_amount}}',
					filters: ['region_dd']
				})
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- reference
			SELECT d AS "d", goal AS "goal", lbl AS "lbl"
			 FROM (select toDate('2025-06-01') as d, 9000 as goal, 'Mid' as lbl) "__ev_inline_targets"
			 
			 GROUP BY ALL

			-- reference
			SELECT max(order_date) AS "max_order_date", max(amount) AS "max_amount"
			 FROM csql.sales
			 WHERE (region='North') AND (amount > 500)
			 GROUP BY ALL"
		`);
	});
});
