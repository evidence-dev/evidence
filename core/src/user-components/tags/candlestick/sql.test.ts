import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { candlestickSql, type CandlestickSqlProps } from './sql';

const fixture = sqlFixture({
	dropdowns: {
		region_dd: { value: 'North', column: 'region' },
		cat_pick: 'Hardware',
		col_pick: undefined
	},
	textInputs: { min_amount: '100', no_default: undefined },
	dateGrainSelectors: { grain: 'week' },
	inlineQueries: {
		top_regions:
			'select region, category, channel, sum(amount) as total from csql.sales group by all'
	}
});

function sql(props: Record<string, unknown>, f = fixture) {
	return f.render(
		candlestickSql.queries(props as unknown as CandlestickSqlProps, f.env, undefined)
	);
}

const tooltip_fields = [
	{ value: 'count(*)', label: 'Orders' },
	{ value: 'avg(amount)', label: 'Avg', fmt: 'usd' }
];

const inputs = {
	filters: ['region_dd'],
	where: 'category = {{cat_pick}} and amount > {{min_amount}} and product = {{no_default}}'
};

describe('candlestick sql', () => {
	it('issues nothing without its required inputs', () => {
		expect(
			sql({
				x: 'trade_date',
				open: 'avg(open)',
				high: 'max(high)',
				low: 'min(low)',
				close: 'avg(close)'
			})
		).toBe('');
	});

	it('basic and with volume', () => {
		expect(
			[
				sql({
					data: 'csql.stocks',
					x: 'trade_date',
					open: 'avg(open)',
					high: 'max(high)',
					low: 'min(low)',
					close: 'avg(close)'
				}),
				sql({
					data: 'csql.stocks',
					x: 'trade_date',
					open: 'avg(open)',
					high: 'max(high)',
					low: 'min(low)',
					close: 'avg(close)',
					volume: 'sum(volume)'
				})
			].join('\n\n')
		).toMatchInlineSnapshot(`
				"-- data
				SELECT trade_date AS "trade_date", avg(open) AS "avg_open", max(high) AS "max_high", min(low) AS "min_low", avg(close) AS "avg_close"
				 FROM csql.stocks
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY trade_date

				-- data
				SELECT trade_date AS "trade_date", avg(open) AS "avg_open", max(high) AS "max_high", min(low) AS "min_low", avg(close) AS "avg_close", sum(volume) AS "sum_volume"
				 FROM csql.stocks
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY trade_date"
			`);
	});

	it('date grains, from an attribute and an input, under both first days of week', () => {
		expect(
			[
				sql({
					data: 'csql.stocks',
					x: 'trade_date',
					date_grain: 'week',
					open: 'avg(open)',
					high: 'max(high)',
					low: 'min(low)',
					close: 'avg(close)'
				}),
				sql({
					data: 'csql.stocks',
					x: 'trade_date',
					date_grain: '{{grain}}',
					open: 'avg(open)',
					high: 'max(high)',
					low: 'min(low)',
					close: 'avg(close)'
				}),
				sql(
					{
						data: 'csql.stocks',
						x: 'trade_date',
						date_grain: 'week',
						open: 'avg(open)',
						high: 'max(high)',
						low: 'min(low)',
						close: 'avg(close)'
					},
					sqlFixture({ firstDayOfWeek: 'sunday' })
				)
			].join('\n\n')
		).toMatchInlineSnapshot(`
				"-- data
				SELECT toStartOfWeek(trade_date, 5) AS "trade_date__week", avg(open) AS "avg_open", max(high) AS "max_high", min(low) AS "min_low", avg(close) AS "avg_close"
				 FROM csql.stocks
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY trade_date__week

				-- data
				SELECT toStartOfWeek(trade_date, 5) AS "trade_date__week", avg(open) AS "avg_open", max(high) AS "max_high", min(low) AS "min_low", avg(close) AS "avg_close"
				 FROM csql.stocks
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY trade_date__week

				-- data
				SELECT toStartOfWeek(trade_date, 0) AS "trade_date__week", avg(open) AS "avg_open", max(high) AS "max_high", min(low) AS "min_low", avg(close) AS "avg_close"
				 FROM csql.stocks
				 
				 GROUP BY ALL
				 
				 
				 ORDER BY trade_date__week"
			`);
	});

	it('where, having, order, qualify (all variable-resolved), limit and date_range', () => {
		expect(
			sql({
				data: 'csql.stocks',
				x: 'trade_date',
				open: 'avg(open)',
				high: 'max(high)',
				low: 'min(low)',
				close: 'avg(close)',
				where: "ticker = 'AAA' and volume > {{min_amount}}",
				having: 'max(high) > {{min_amount}}',
				order: 'trade_date desc',
				qualify: 'true',
				limit: 20,
				date_range: { range: 'last 6 months', date: 'trade_date' }
			})
		).toMatchInlineSnapshot(`
			"-- data
			SELECT trade_date AS "trade_date", avg(open) AS "avg_open", max(high) AS "max_high", min(low) AS "min_low", avg(close) AS "avg_close"
			 FROM csql.stocks
			 WHERE (ticker = 'AAA' and volume > 100) AND (trade_date >= toDate('2025-12-31') AND trade_date <= toDate('2026-06-30'))
			 GROUP BY ALL
			 HAVING (max(high) > 100)
			 QUALIFY true
			 ORDER BY trade_date desc LIMIT 20"
		`);
	});

	it('filters and inputs, with and without values', () => {
		expect(
			sql({
				data: 'csql.sales',
				x: 'order_date',
				open: 'min({{col_pick}})',
				high: 'max(amount)',
				low: 'min(cost)',
				close: 'max(cost)',
				...inputs
			})
		).toMatchInlineSnapshot(`
			"-- data
			SELECT order_date AS "order_date", min() AS "min", max(amount) AS "max_amount", min(cost) AS "min_cost", max(cost) AS "max_cost"
			 FROM csql.sales
			 WHERE (region='North') AND (category = 'Hardware' and amount > 100 and product = )
			 GROUP BY ALL
			 
			 
			 ORDER BY order_date"
		`);
	});

	it('tooltip_fields add columns', () => {
		expect(
			sql({
				data: 'csql.stocks',
				x: 'trade_date',
				open: 'avg(open)',
				high: 'max(high)',
				low: 'min(low)',
				close: 'avg(close)',
				tooltip_fields
			})
		).toMatchInlineSnapshot(`
			"-- data
			SELECT trade_date AS "trade_date", avg(open) AS "avg_open", max(high) AS "max_high", min(low) AS "min_low", avg(close) AS "avg_close", count(*) AS "count", avg(amount) AS "avg_amount"
			 FROM csql.stocks
			 
			 GROUP BY ALL
			 
			 
			 ORDER BY trade_date"
		`);
	});
});
