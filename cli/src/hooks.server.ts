import { json, type Handle, type RequestEvent } from '@sveltejs/kit';
import { stat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { isServeMode, basicAuthConfigured } from '$lib/server/serve-mode';
import { checkBasicAuth, SERVE_HARDENED_HEADERS } from '$cli/basic-auth';
import { getProjectCwd } from '$lib/server/project-cwd';
import { crossSiteRejection } from '$lib/server/cross-site';

const STATIC_CONTENT_TYPES: Record<string, string> = {
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.svg': 'image/svg+xml',
	'.webp': 'image/webp',
	'.avif': 'image/avif',
	'.ico': 'image/x-icon',
	'.pdf': 'application/pdf',
	'.mp4': 'video/mp4',
	'.webm': 'video/webm',
	'.mp3': 'audio/mpeg',
	'.wav': 'audio/wav',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2',
	'.csv': 'text/csv',
	'.json': 'application/json',
	'.txt': 'text/plain'
};

/**
 * Serve the project's static/ directory (the legacy Evidence convention for images and
 * other assets referenced as absolute paths, e.g. /img/logo.png). Only known
 * asset extensions are considered so page routes are never shadowed.
 */
async function serveProjectStatic(pathname: string): Promise<Response | null> {
	const ext = path.extname(pathname).toLowerCase();
	const contentType = STATIC_CONTENT_TYPES[ext];
	if (!contentType) return null;

	const staticDir = path.join(getProjectCwd(), 'static');
	let decoded: string;
	try {
		decoded = decodeURIComponent(pathname);
	} catch {
		// Malformed percent-encoding: not a static asset, fall through to routing.
		return null;
	}
	// Resolve and confine to the static dir. Containment is checked on the
	// real (symlink-resolved) path — a link inside static/ pointing elsewhere
	// must not serve files from outside the project.
	const resolved = path.resolve(path.join(staticDir, decoded));
	if (!resolved.startsWith(path.resolve(staticDir) + path.sep)) return null;

	try {
		const real = await realpath(resolved);
		if (!real.startsWith((await realpath(staticDir)) + path.sep)) return null;
		const stats = await stat(real);
		if (!stats.isFile()) return null;
		const body = await readFile(real);
		return new Response(new Uint8Array(body), {
			headers: { 'Content-Type': contentType, 'Cache-Control': 'no-cache' }
		});
	} catch {
		return null;
	}
}

// Routes that only exist for Studio auth or dev reload — neither can occur in
// serve mode (serve requires connection.yaml and ships immutable content).
const SERVE_DISABLED_ROUTES = [
	'/login',
	'/api/auth/status',
	'/api/logout',
	'/api/switch-org',
	'/api/project-changed'
];

// Serve-mode perimeter: basic auth gate + hardened headers. All traffic —
// static assets, SSR pages, and the /api/query SQL relay — flows through
// hooks, so this is the single choke point.
export const handle: Handle = async ({ event, resolve }) => {
	if (event.request.method === 'GET') {
		const staticResponse = await serveProjectStatic(event.url.pathname);
		if (staticResponse) {
			if (isServeMode()) {
				if (basicAuthConfigured() && !checkBasicAuth(event.request.headers.get('authorization'))) {
					return new Response('Unauthorized', {
						status: 401,
						headers: { 'WWW-Authenticate': 'Basic realm="evidence"' }
					});
				}
				for (const [k, v] of Object.entries(SERVE_HARDENED_HEADERS)) {
					staticResponse.headers.set(k, v);
				}
			}
			return staticResponse;
		}
	}

	if (isServeMode()) {
		// The matched route, not the raw path, so a %-encoded spelling can't slip past.
		const routeId = event.route.id;
		if (routeId && SERVE_DISABLED_ROUTES.includes(routeId)) {
			return new Response('Not Found', { status: 404 });
		}

		if (basicAuthConfigured() && !checkBasicAuth(event.request.headers.get('authorization'))) {
			return new Response('Unauthorized', {
				status: 401,
				headers: { 'WWW-Authenticate': 'Basic realm="evidence"' }
			});
		}

		const response = rejectCrossSite(event) ?? (await resolve(event));
		for (const [k, v] of Object.entries(SERVE_HARDENED_HEADERS)) {
			response.headers.set(k, v);
		}
		return response;
	}

	return rejectCrossSite(event) ?? resolve(event);
};

function rejectCrossSite(event: RequestEvent): Response | null {
	const { request, route, url } = event;
	// The route SvelteKit matched (on the decoded path), so %-encoding can't dodge the check.
	const rejection = crossSiteRejection(request.method, route.id ?? url.pathname, request.headers);
	return rejection && json({ error: rejection.message }, { status: rejection.status });
}
