import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
	AthenaDialect,
	BigQueryDialect,
	ClickHouseDialect,
	CubeDialect,
	DatabricksDialect,
	FabricDialect,
	MotherDuckDialect,
	PostgresDialect,
	RedshiftDialect,
	SnowflakeDialect,
	SqlServerDialect,
	type SqlDialect
} from '../sql-dialect';
import { isSqlSentinelChar } from '../interpolate-query-strings';
import { queryClickHouse } from '../test-utils/ch-parse';
import {
	crossFilterScalarSchema,
	isNormalNumber,
	renderRangePredicate,
	renderScalarLiteral,
	renderTuplePredicate,
	type CrossFilterScalar
} from './cross-filter-values';

/**
 * A selected value becomes a literal inside WHERE. These properties check that whatever
 * text a mark carries — quotes, backslashes, newlines, any script — reads back as the same
 * value and never escapes the literal, under every dialect's own quoting rules, and that
 * the predicates it is built into match exactly the rows that were selected on a real engine.
 */

const dialects: SqlDialect[] = [
	new ClickHouseDialect(),
	new SnowflakeDialect(),
	new BigQueryDialect(),
	new FabricDialect(),
	new DatabricksDialect(),
	new PostgresDialect(),
	new CubeDialect(),
	new RedshiftDialect(),
	new MotherDuckDialect(),
	new SqlServerDialect(),
	new AthenaDialect()
];

// The characters that matter to a SQL lexer, mixed into otherwise arbitrary text.
const hostile = fc.constantFrom(
	"'",
	"''",
	'\\',
	'\\\\',
	"\\'",
	'\n',
	'\r',
	'\t',
	';',
	'--',
	'/*',
	'*/',
	'%',
	'_',
	'"',
	'`',
	'$$',
	'{',
	'}',
	' OR 1=1 --',
	"') OR ('1'='1",
	'é',
	'日本',
	'😀',
	'\u200b',
	'\ufeff'
);
const text = fc
	.oneof(
		fc.string({ unit: 'binary', maxLength: 40 }),
		fc.string({ unit: 'grapheme', maxLength: 40 }),
		fc
			.array(fc.oneof(hostile, fc.string({ unit: 'binary-ascii', maxLength: 4 })), {
				maxLength: 12
			})
			.map((parts) => parts.join(''))
	)
	// The URL boundary refuses these; a mark value cannot carry them either.
	.map((s) => [...s].filter((ch) => !isSqlSentinelChar(ch)).join(''));

/**
 * Read a single-quoted literal the way a lexer of `dialect` would: `''` is a quote; with
 * backslash escapes on, `\x` is `x` (and `\n`/`\r` their control characters); the first
 * lone quote ends the literal. Returns the decoded text and where the literal ended.
 */
function readLiteral(literal: string, dialect: SqlDialect): { text: string; end: number } {
	expect(literal.startsWith("'")).toBe(true);
	const backslashEscapes = dialect.stringLiteralEscapesBackslash('');
	let out = '';
	let i = 1;
	while (i < literal.length) {
		const ch = literal[i];
		if (backslashEscapes && ch === '\\') {
			const next = literal[i + 1];
			out += next === 'n' ? '\n' : next === 'r' ? '\r' : (next ?? '');
			i += 2;
			continue;
		}
		if (ch === "'") {
			if (literal[i + 1] === "'") {
				out += "'";
				i += 2;
				continue;
			}
			return { text: out, end: i + 1 };
		}
		out += ch;
		i += 1;
	}
	throw new Error(`unterminated literal: ${literal}`);
}

describe('renderScalarLiteral', () => {
	it('round-trips any text through every dialect’s quoting, ending exactly where the literal ends', () => {
		fc.assert(
			fc.property(text, fc.constantFrom(...dialects), (value, dialect) => {
				const literal = renderScalarLiteral(value, dialect);
				const { text: decoded, end } = readLiteral(literal, dialect);
				expect(decoded).toBe(value);
				expect(end).toBe(literal.length);
			}),
			{ numRuns: 2000 }
		);
	});
});

const utf8Hex = (s: string) => Buffer.from(s, 'utf8').toString('hex').toUpperCase();
const float64Hex = (n: number) => {
	const buffer = Buffer.alloc(8);
	buffer.writeDoubleLE(n);
	return buffer.toString('hex').toUpperCase();
};
const clickhouse = new ClickHouseDialect();
const scalar = (value: CrossFilterScalar) => renderScalarLiteral(value, clickhouse);
const count = (sql: string) => Number(queryClickHouse(sql).trim());

describe('cross-filter literals and predicates on a real ClickHouse', () => {
	it('a text literal evaluates to the exact bytes of the value', () => {
		fc.assert(
			fc.property(text, (value) => {
				expect(queryClickHouse(`SELECT hex(${scalar(value)})`).trim()).toBe(utf8Hex(value));
			}),
			{ numRuns: 400 }
		);
	});

	it('refuses the numbers ClickHouse cannot read back', () => {
		for (const subnormal of [5e-324, -5e-324, 1e-310, 2.2e-308]) {
			expect(crossFilterScalarSchema.safeParse(subnormal).success).toBe(false);
			expect(() => queryClickHouse(`SELECT toFloat64(${String(subnormal)})`)).toThrow(
				/Syntax error/
			);
		}
		expect(crossFilterScalarSchema.safeParse(0).success).toBe(true);
		expect(crossFilterScalarSchema.safeParse(-2.2250738585072014e-308).success).toBe(true);
	});

	it('a number literal evaluates to the exact double', () => {
		fc.assert(
			// Subnormals are refused at the schema (ClickHouse's lexer rejects them), so they never render.
			fc.property(
				fc.double({ noNaN: true, noDefaultInfinity: true }).filter(isNormalNumber),
				(value) => {
					const got = queryClickHouse(
						`SELECT hex(reinterpretAsString(toFloat64(${scalar(value)})))`
					).trim();
					// reinterpretAsString drops trailing zero bytes; so does the comparison. `-0` renders as `0`, which is equal.
					const expected = float64Hex(Object.is(value, -0) ? 0 : value);
					expect(got.replace(/(00)+$/, '')).toBe(expected.replace(/(00)+$/, ''));
				}
			),
			{ numRuns: 400 }
		);
	});

	it('a tuple predicate on one column keeps exactly the selected rows', () => {
		const rows = fc.uniqueArray(text, { minLength: 1, maxLength: 8 });
		fc.assert(
			fc.property(
				rows,
				fc.array(fc.nat(7)),
				fc.array(text, { maxLength: 2 }),
				(table, picks, extra) => {
					const selected = [...new Set([...picks.map((i) => table[i % table.length]), ...extra])];
					const predicate = renderTuplePredicate(
						['s'],
						selected.map((v) => [v]),
						clickhouse
					);
					if (predicate === undefined) return;
					const matched = count(
						`SELECT count() FROM (SELECT arrayJoin([${table.map(scalar).join(', ')}]) AS s) WHERE ${predicate}`
					);
					expect(matched).toBe(table.filter((v) => selected.includes(v)).length);
				}
			),
			{ numRuns: 300 }
		);
	});

	it('a tuple predicate on two columns matches whole tuples, not the cross product', () => {
		const pair = fc.tuple(text, fc.integer({ min: -5, max: 5 }));
		const rows = fc.uniqueArray(pair, {
			minLength: 1,
			maxLength: 8,
			comparator: (a, b) => a[0] === b[0] && a[1] === b[1]
		});
		fc.assert(
			fc.property(rows, fc.array(fc.nat(7)), (table, picks) => {
				const selected = picks.map((i) => table[i % table.length]);
				const predicate = renderTuplePredicate(['s', 'n'], selected, clickhouse);
				if (predicate === undefined) return;
				const source = table
					.map(([s, n]) => `SELECT ${scalar(s)} AS s, ${n} AS n`)
					.join(' UNION ALL ');
				const matched = count(`SELECT count() FROM (${source}) WHERE ${predicate}`);
				const keys = new Set(selected.map(([s, n]) => `${n}\u0001${s}`));
				expect(matched).toBe(table.filter(([s, n]) => keys.has(`${n}\u0001${s}`)).length);
			}),
			{ numRuns: 300 }
		);
	});

	it('a range predicate keeps the rows inside the span, with the end open or closed as asked', () => {
		const num = fc.integer({ min: -20, max: 20 });
		fc.assert(
			fc.property(
				fc.array(num, { minLength: 1, maxLength: 10 }),
				num,
				num,
				fc.boolean(),
				(table, a, b, exclusiveEnd) => {
					const [from, to] = a <= b ? [a, b] : [b, a];
					const predicate = renderRangePredicate('n', { from, to, exclusiveEnd }, clickhouse);
					const matched = count(
						`SELECT count() FROM (SELECT arrayJoin([${table.join(', ')}]) AS n) WHERE ${predicate}`
					);
					expect(matched).toBe(
						table.filter((n) => n >= from && (exclusiveEnd ? n < to : n <= to)).length
					);
				}
			),
			{ numRuns: 300 }
		);
	});
});
