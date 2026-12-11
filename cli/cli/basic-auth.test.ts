import { describe, it, expect } from 'vitest';
import { guardHost, isLoopbackHostHeader } from './basic-auth.ts';

describe('isLoopbackHostHeader', () => {
	it.each(['localhost:3000', 'localhost', '127.0.0.1:3000', '[::1]:3000', 'app.localhost:3000'])(
		'accepts %s',
		(host) => expect(isLoopbackHostHeader(host)).toBe(true)
	);

	it.each([
		null,
		'',
		'example.com:3000',
		'localhost.example.com',
		'192.168.1.20:3000',
		'0.0.0.0:3000',
		'not a host'
	])('rejects %s', (host) => expect(isLoopbackHostHeader(host)).toBe(false));
});

describe('guardHost', () => {
	const ok = () => new Response('ok');
	const request = (host: string) => new Request('http://localhost/', { headers: { host } });

	it('passes local Host headers through on a loopback bind', async () => {
		const res = await guardHost('127.0.0.1', ok)(request('localhost:3000'));
		expect(res.status).toBe(200);
	});

	it('rejects other Host headers on a loopback bind', async () => {
		const res = await guardHost('127.0.0.1', ok)(request('example.com:3000'));
		expect(res.status).toBe(403);
	});

	it('leaves an explicit non-loopback bind unguarded', async () => {
		const res = await guardHost('0.0.0.0', ok)(request('192.168.1.20:3000'));
		expect(res.status).toBe(200);
	});
});
