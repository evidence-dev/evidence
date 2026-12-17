import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { handle } from './hooks.server';

// A foreign page can POST without a CORS preflight if the body has no type or a form type.

const ENV_KEYS = [
	'EVIDENCE_SERVE',
	'EVIDENCE_BASIC_USER',
	'EVIDENCE_BASIC_PASSWORD',
	'EVIDENCE_AUTH_DISABLED'
] as const;
const SQL = JSON.stringify({ sql: 'select 1' });

async function send(
	path: string,
	init: { method: string; headers?: Record<string, string>; body?: string; routeId?: string }
) {
	const url = new URL(`http://localhost:3000${path}`);
	// A typeless Blob, like the attack: a string body would add text/plain on its own.
	const body = init.body === undefined ? undefined : new Blob([init.body]);
	const request = new Request(url, {
		method: init.method,
		headers: { host: url.host, ...init.headers },
		body
	});
	let reachedRoute = false;
	const response = await handle({
		// SvelteKit matches the route on the decoded path before calling the hook.
		event: { request, url, route: { id: init.routeId ?? null } } as RequestEvent,
		resolve: async () => {
			reachedRoute = true;
			return new Response('route ran');
		}
	});
	return {
		status: response.status,
		reachedRoute,
		contentType: request.headers.get('content-type')
	};
}

describe.each([
	['evidence dev', {}],
	['evidence serve', { EVIDENCE_SERVE: '1' }]
])('cross-site requests in %s', (_mode, env: Record<string, string>) => {
	let saved: [string, string | undefined][];
	beforeEach(() => {
		saved = ENV_KEYS.map((k) => [k, process.env[k]]);
		for (const k of ENV_KEYS) delete process.env[k];
		Object.assign(process.env, env);
	});
	afterEach(() => {
		for (const [k, v] of saved) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
	});

	it.each([
		['no Content-Type, no Origin', {}],
		['no Content-Type, Origin: null', { origin: 'null' }],
		[
			'text/plain from a foreign site',
			{
				'content-type': 'text/plain',
				'sec-fetch-site': 'cross-site',
				origin: 'https://evil.example'
			}
		],
		[
			'JSON from a foreign site',
			{
				'content-type': 'application/json',
				'sec-fetch-site': 'cross-site',
				origin: 'https://evil.example'
			}
		],
		[
			'JSON from another localhost port',
			{
				'content-type': 'application/json',
				'sec-fetch-site': 'same-site',
				origin: 'http://localhost:5173'
			}
		],
		['JSON with Origin: null', { 'content-type': 'application/json', origin: 'null' }],
		[
			'a typeless body from a foreign page on a plain-http host (no Sec-Fetch-Site)',
			{ origin: 'https://evil.example' }
		]
	])('blocks POST /api/query: %s', async (_label, headers: Record<string, string>) => {
		const { status, reachedRoute, contentType } = await send('/api/query', {
			method: 'POST',
			headers,
			body: SQL
		});
		expect(contentType).toBe(headers['content-type'] ?? null);
		expect(reachedRoute).toBe(false);
		expect([403, 415]).toContain(status);
	});

	it('blocks a cross-site GET of /api/validate, which loads warehouse metadata', async () => {
		const { reachedRoute } = await send('/api/validate', {
			method: 'GET',
			headers: { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' }
		});
		expect(reachedRoute).toBe(false);
	});

	// Plain-http remote hosts get no Sec-Fetch-Site, and a no-cors GET carries no Origin.
	it('blocks a GET of /api/validate from a foreign page on a plain-http host', async () => {
		const { reachedRoute } = await send('/api/validate', { method: 'GET' });
		expect(reachedRoute).toBe(false);
	});

	it.each([
		['/api/valid%61te', {}],
		['/%61pi/validate', {}],
		['/%61pi/auth/status', { 'sec-fetch-site': 'cross-site' }]
	])(
		'blocks a percent-encoded path to an API route: %s',
		async (path, headers: Record<string, string>) => {
			const routeId = decodeURI(path);
			const { reachedRoute } = await send(path, { method: 'GET', headers, routeId });
			expect(reachedRoute).toBe(false);
		}
	);

	it.each([
		[
			'the app itself (same-origin JSON)',
			{
				'content-type': 'application/json',
				'sec-fetch-site': 'same-origin',
				origin: 'http://localhost:3000'
			}
		],
		['a script or curl (JSON, no Origin)', { 'content-type': 'application/json; charset=utf-8' }],
		[
			'an older browser, same origin, no Sec-Fetch-Site',
			{ 'content-type': 'application/json', origin: 'http://localhost:3000' }
		],
		[
			'a plain-http proxy that rewrites Host (browser sends no Sec-Fetch-Site)',
			{ 'content-type': 'application/json', origin: 'http://reports.example.com' }
		],
		[
			'a TLS proxy forwarding the public host',
			{
				'content-type': 'application/json',
				origin: 'https://reports.example.com',
				'x-forwarded-host': 'reports.example.com'
			}
		],
		[
			'a proxy that rewrites Host (browser says same-origin)',
			{
				'content-type': 'application/json',
				'sec-fetch-site': 'same-origin',
				origin: 'https://reports.example.com'
			}
		]
	])('lets through POST /api/query from %s', async (_label, headers: Record<string, string>) => {
		const { reachedRoute } = await send('/api/query', { method: 'POST', headers, body: SQL });
		expect(reachedRoute).toBe(true);
	});

	it.each([
		[
			'a cross-site link to a report',
			'/some/report',
			{ 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' }
		],
		['evidence validate', '/api/validate', { 'x-evidence-cli': '1' }]
	])('still serves GETs: %s', async (_label, path, headers: Record<string, string>) => {
		const { reachedRoute } = await send(path, { method: 'GET', headers });
		expect(reachedRoute).toBe(true);
	});
});

// Each spelling SvelteKit routes to the disabled route (it matches on the decoded path).
const DISABLED_ROUTE_SPELLINGS: [routeId: string, method: string, paths: string[]][] = [
	['/login', 'GET', ['/login', '/%6Cogin', '/%6cogin', '/l%6F%67%69%6E', '/%6Cogin/__data.json']],
	[
		'/api/auth/status',
		'GET',
		[
			'/api/auth/status',
			'/%61pi/auth/status',
			'/api/%61uth/status',
			'/api/auth/st%61tus',
			'/%61%70%69/%61%75%74%68/%73%74%61%74%75%73'
		]
	],
	['/api/logout', 'POST', ['/api/logout', '/%61pi/logout', '/api/l%6Fgout']],
	['/api/switch-org', 'POST', ['/api/switch-org', '/%61pi/switch-org', '/api/sw%69tch-org']],
	[
		'/api/project-changed',
		'GET',
		['/api/project-changed', '/%61pi/project-changed', '/api/project%2Dchanged']
	]
];
const DISABLED_ROUTE_CASES = DISABLED_ROUTE_SPELLINGS.flatMap(([routeId, method, paths]) =>
	paths.map((path) => [path, routeId, method] as const)
);
const SAME_ORIGIN_JSON = { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' };

describe('Studio sign-in and dev-reload routes', () => {
	let saved: [string, string | undefined][];
	beforeEach(() => {
		saved = ENV_KEYS.map((k) => [k, process.env[k]]);
		for (const k of ENV_KEYS) delete process.env[k];
	});
	afterEach(() => {
		for (const [k, v] of saved) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
	});

	it.each(DISABLED_ROUTE_CASES)(
		'evidence serve answers 404 for %s (route %s)',
		async (path, routeId, method) => {
			process.env.EVIDENCE_SERVE = '1';
			const { status, reachedRoute } = await send(path, {
				method,
				headers: SAME_ORIGIN_JSON,
				body: method === 'POST' ? '{}' : undefined,
				routeId
			});
			expect(reachedRoute).toBe(false);
			expect(status).toBe(404);
		}
	);

	it.each(DISABLED_ROUTE_CASES)(
		'evidence dev still runs %s (route %s)',
		async (path, routeId, method) => {
			const { reachedRoute } = await send(path, {
				method,
				headers: SAME_ORIGIN_JSON,
				body: method === 'POST' ? '{}' : undefined,
				routeId
			});
			expect(reachedRoute).toBe(true);
		}
	);

	// Spellings SvelteKit sends to the report catch-all instead, which serve must keep rendering.
	it.each(['//login', '/LOGIN', '/api//auth/status', '/api%2Fauth%2Fstatus', '/login/extra'])(
		'evidence serve renders %s as a report page',
		async (path) => {
			process.env.EVIDENCE_SERVE = '1';
			const { reachedRoute } = await send(path, { method: 'GET', routeId: '/[...path]' });
			expect(reachedRoute).toBe(true);
		}
	);
});

describe('evidence serve behind Basic Auth', () => {
	let saved: [string, string | undefined][];
	beforeEach(() => {
		saved = ENV_KEYS.map((k) => [k, process.env[k]]);
		for (const k of ENV_KEYS) delete process.env[k];
		Object.assign(process.env, {
			EVIDENCE_SERVE: '1',
			EVIDENCE_BASIC_USER: 'reports',
			EVIDENCE_BASIC_PASSWORD: 'changeme'
		});
	});
	afterEach(() => {
		for (const [k, v] of saved) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
	});

	// Browsers attach cached Basic credentials to cross-site requests too.
	const authorization = `Basic ${Buffer.from('reports:changeme').toString('base64')}`;

	it('blocks a cross-site POST that carries the cached credentials', async () => {
		const { reachedRoute } = await send('/api/query', {
			method: 'POST',
			headers: { authorization, 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' },
			body: SQL
		});
		expect(reachedRoute).toBe(false);
	});

	it("runs the app's own query", async () => {
		const { reachedRoute } = await send('/api/query', {
			method: 'POST',
			headers: {
				authorization,
				'content-type': 'application/json',
				'sec-fetch-site': 'same-origin'
			},
			body: SQL
		});
		expect(reachedRoute).toBe(true);
	});

	it('still asks for credentials first', async () => {
		const { status } = await send('/api/query', {
			method: 'POST',
			headers: { 'sec-fetch-site': 'cross-site' },
			body: SQL
		});
		expect(status).toBe(401);
	});
});
