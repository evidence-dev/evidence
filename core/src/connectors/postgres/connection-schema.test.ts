import { describe, it, expect } from 'vitest';
import { postgresConnectionSchema } from './connection-schema';

const base = { type: 'postgres', host: 'db.example.com', user: 'u', password: 'p', database: 'd' };

const parsePort = (port: unknown) => postgresConnectionSchema.safeParse({ ...base, port });

describe('postgresConnectionSchema port', () => {
	it('accepts a number', () => {
		const r = parsePort(6543);
		expect(r.success && r.data.port).toBe(6543);
	});

	it('defaults to 5432 when omitted', () => {
		const r = postgresConnectionSchema.safeParse(base);
		expect(r.success && r.data.port).toBe(5432);
	});

	// `${VAR}` interpolation in connection.yaml always produces strings.
	it('accepts a numeric string and coerces it to a number', () => {
		const r = parsePort('6543');
		expect(r.success && r.data.port).toBe(6543);
	});

	it('trims whitespace around a numeric string', () => {
		const r = parsePort(' 5432 ');
		expect(r.success && r.data.port).toBe(5432);
	});

	it.each(['abc', '', '54.3', '5432abc', '-1'])('rejects non-numeric string %j', (port) => {
		expect(parsePort(port).success).toBe(false);
	});

	it.each([0, '0', 65536, '70000', 5432.5])('rejects out-of-range or non-integer %j', (port) => {
		expect(parsePort(port).success).toBe(false);
	});

	it.each([null, true])('rejects non-string, non-number %j', (port) => {
		expect(parsePort(port).success).toBe(false);
	});
});
