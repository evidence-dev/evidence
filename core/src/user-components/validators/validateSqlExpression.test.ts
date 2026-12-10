import { describe, it, expect } from 'vitest';
import { ORDER_BY_SYNTAX } from './validateSqlExpression';

describe('ORDER_BY_SYNTAX', () => {
	it.each([
		'category',
		'category DESC',
		'category asc, sum_tx desc',
		'sum(unit_price * quantity) DESC',
		'a.b - 1, c / 2 ASC'
	])('accepts %s', (sql) => {
		expect(ORDER_BY_SYNTAX.test(sql)).toBe(true);
	});

	it.each(['', 'category; DROP TABLE x', "name = 'x'", 'a, b!'])('rejects %s', (sql) => {
		expect(ORDER_BY_SYNTAX.test(sql)).toBe(false);
	});

	it('rejects a long list ending in an invalid character without backtracking', () => {
		const sql = 'a ,'.repeat(40) + '!';
		const start = performance.now();
		expect(ORDER_BY_SYNTAX.test(sql)).toBe(false);
		expect(performance.now() - start).toBeLessThan(50);
	});
});
