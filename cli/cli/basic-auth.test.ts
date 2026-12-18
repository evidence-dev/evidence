import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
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

	beforeEach(() => vi.stubEnv('EVIDENCE_ALLOWED_HOSTS', ''));
	afterEach(() => vi.unstubAllEnvs());

	it('passes local Host headers through on a loopback bind', async () => {
		const res = await guardHost('127.0.0.1', false, ok)(request('localhost:3000'));
		expect(res.status).toBe(200);
	});

	it('rejects other Host headers on a loopback bind', async () => {
		const res = await guardHost('127.0.0.1', false, ok)(request('example.com:3000'));
		expect(res.status).toBe(403);
	});

	describe('on a network bind without a password', () => {
		const guarded = () => guardHost('0.0.0.0', false, ok);

		it.each([
			'192.168.1.20:3000',
			'192.168.1.20',
			'[::1]:3000',
			'[fe80::1]',
			'[::ffff:192.168.1.20]:3000',
			'[::FFFF:7F00:1]:3000',
			'0x7f.1:3000',
			'localhost:3000',
			'LOCALHOST',
			'app.localhost:3000'
		])('passes %s', async (host) => {
			expect((await guarded()(request(host))).status).toBe(200);
		});

		it.each([
			'unlisted.example:3000',
			'unlisted.example',
			'UNLISTED.EXAMPLE.:3000',
			'unlisted.example.',
			'127.0.0.1.nip.io:3000',
			'192.168.1.20.nip.io',
			'localhost.example.com',
			'reports.example.com',
			'',
			'not a host',
			'127.0.0.1@unlisted.example',
			'unlisted.example@127.0.0.1',
			'127.0.0.1/unlisted.example',
			'127.0.0.1#unlisted.example',
			'127.0.0.1?unlisted.example',
			'127.0.0.1\\unlisted.example',
			'127%2e0%2e0%2e1',
			'127.0.0.1:80:80',
			'unlisted.example:',
			'[::1]unlisted',
			'unlisted.example..',
			'.unlisted.example'
		])('refuses %s', async (host) => {
			expect((await guarded()(request(host))).status).toBe(403);
		});

		it('refuses a request with no Host header', async () => {
			const res = await guarded()(new Request('http://localhost/'));
			expect(res.status).toBe(403);
		});

		it('names the setting and the blocked hostname in the 403', async () => {
			const res = await guarded()(request('Reports.Example.com.:3000'));
			expect(res.status).toBe(403);
			expect(await res.text()).toContain('add "reports.example.com" to EVIDENCE_ALLOWED_HOSTS');
		});
	});

	describe('EVIDENCE_ALLOWED_HOSTS', () => {
		it('passes listed hostnames in any case, on any port, with a trailing dot', async () => {
			vi.stubEnv('EVIDENCE_ALLOWED_HOSTS', ' Reports.Example.com. , other.example:8080 ');
			const guarded = guardHost('0.0.0.0', false, ok);
			for (const host of [
				'reports.example.com',
				'REPORTS.example.com:3000',
				'reports.example.com.',
				'other.example',
				'OTHER.example:3000'
			]) {
				expect((await guarded(request(host))).status, host).toBe(200);
			}
			for (const host of [
				'a.reports.example.com',
				'reports.example.com.evil.example',
				'example.com'
			]) {
				expect((await guarded(request(host))).status, host).toBe(403);
			}
		});

		it('passes a domain and its subdomains for a leading-dot entry', async () => {
			vi.stubEnv('EVIDENCE_ALLOWED_HOSTS', '.example.com');
			const guarded = guardHost('0.0.0.0', false, ok);
			for (const host of ['example.com', 'reports.example.com:3000', 'a.b.example.com']) {
				expect((await guarded(request(host))).status, host).toBe(200);
			}
			for (const host of ['evilexample.com', 'example.com.evil.example']) {
				expect((await guarded(request(host))).status, host).toBe(403);
			}
		});

		it.each(['*', '.', '..', '*.example.com', 'true', 'https://reports.example.com', '  ', ','])(
			'treats %j as no hostname, not as every hostname',
			async (setting) => {
				vi.stubEnv('EVIDENCE_ALLOWED_HOSTS', setting);
				const guarded = guardHost('0.0.0.0', false, ok);
				for (const host of ['reports.example.com', 'unlisted.example', 'unlisted.example..']) {
					expect((await guarded(request(host))).status, host).toBe(403);
				}
			}
		);

		it('does not widen a loopback bind', async () => {
			vi.stubEnv('EVIDENCE_ALLOWED_HOSTS', 'reports.example.com');
			const res = await guardHost('127.0.0.1', false, ok)(request('reports.example.com'));
			expect(res.status).toBe(403);
		});
	});

	it('leaves a password-protected network bind to Basic Auth', async () => {
		const res = await guardHost('0.0.0.0', true, ok)(request('reports.example.com'));
		expect(res.status).toBe(200);
	});
});
