/**
 * Evals command — run a project's agent eval suites on Evidence Studio
 *
 *   evidence evals run [project] [--branch b] [--suite s]... [--case suite/id]... [--no-wait]
 *   evidence evals status <run-id> [--wait]
 *   evidence evals cancel <run-id>
 *
 * The server runs the cases; this starts or follows a run. Without `--branch`, a run uses
 * this folder's `agent/` files on the current git branch (or the published branch, when
 * Studio doesn't have it yet). Exit code 0 when every case passed, 1 when any failed or
 * errored, 2 when the run couldn't happen.
 */

import { ensureAuthenticated, ensureSessionResolved, clearInMemorySessionCache } from './auth.ts';
import { clearSessionCache, type StoredCredentials } from './storage.ts';
import { studioAuthCookie } from './query.ts';
import { detectCurrentBranch, detectRepoOwnerName } from './git-detect.ts';
import { githubStatus } from './launch.ts';
import { readLocalAgentFiles, type LocalAgentFile } from './local-agent.ts';
import { BOOLEAN_FLAGS, VALUE_FLAGS } from './args.ts';
import {
	printResult,
	resolveFormat,
	fail,
	EXIT_ERROR,
	EXIT_OK,
	EXIT_USAGE,
	type OutputOptions
} from './output.ts';

const STUDIO_HOST = process.env.PUBLIC_STUDIO_HOST || 'https://evidence.studio';
const POLL_MS = 3000;

export const EVALS_USAGE = `Usage:
  evidence evals run [project-slug] [--branch <name>] [--suite <name>]...
                     [--case <suite>/<id>]... [--no-wait]
  evidence evals status <run-id> [--wait]
  evidence evals cancel <run-id>

Run from your project folder, \`evals run\` tests your local agent/ files (context, skills
and evals) without pushing them. Pages and data come from Studio's copy of your current
git branch, or the published branch if Studio doesn't have it yet. The project slug
defaults to the project this repo is connected to.

With --branch, the run uses Studio's copy of that branch, agent/ files included.`;

export type EvalsCommand =
	| {
			kind: 'run';
			project?: string;
			branch?: string;
			suites: string[];
			cases: string[];
			wait: boolean;
	  }
	| { kind: 'status'; runId: string; wait: boolean }
	| { kind: 'cancel'; runId: string };

const RUN_ID_PREFIX = 'agent_eval_batch_';
const ID_CHARS = new Set('0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ');

function isPrefixedId(value: string, prefix: string): boolean {
	const rest = value.slice(prefix.length);
	return (
		value.startsWith(prefix) &&
		rest.length > 0 &&
		rest.length <= 64 &&
		[...rest].every((ch) => ID_CHARS.has(ch))
	);
}

/** Run ids go into request paths, so only the server's own id shape is accepted. */
export function isEvalRunId(value: string): boolean {
	return isPrefixedId(value, RUN_ID_PREFIX);
}

/**
 * The URL for an org-scoped Studio path. The org id comes from stored or env credentials,
 * so it must be a WorkOS org id and the request must stay on the Studio host.
 */
export function studioUrl(host: string, organizationId: string, path: string): URL {
	if (!isPrefixedId(organizationId, 'org_')) {
		throw new Error(`Unexpected organization id '${organizationId}' in your credentials.`);
	}
	const base = new URL(host);
	const url = new URL(`/${organizationId}${path}`, base);
	if (url.origin !== base.origin) throw new Error(`Refusing to call ${url.origin}.`);
	return url;
}

/** Parse the tokens after `evals`. Never exits; usage errors come back as `{ error }`. */
export function parseEvalsArgs(argv: string[]): EvalsCommand | { error: string } {
	const [sub, ...rest] = argv;
	const positional: string[] = [];
	const multi: Record<'--suite' | '--case', string[]> = {
		'--suite': [],
		'--case': []
	};
	let branch: string | undefined;
	let wait: boolean | undefined;
	for (let i = 0; i < rest.length; i++) {
		const arg = rest[i];
		const value = rest[i + 1];
		if (arg === '--suite' || arg === '--case' || arg === '--branch') {
			if (!value || value.startsWith('-')) return { error: `Missing value for ${arg}.` };
			if (arg === '--branch') branch = value;
			else multi[arg].push(value);
			i++;
		} else if (arg === '--no-wait') wait = false;
		else if (arg === '--wait') wait = true;
		// Global flags are parsed elsewhere; anything else is a typo that could change which paid cases run.
		else if (VALUE_FLAGS.has(arg)) i++;
		else if (BOOLEAN_FLAGS.has(arg)) continue;
		else if (arg.startsWith('-')) return { error: `Unknown option for evals: '${arg}'.` };
		else positional.push(arg);
	}

	if (sub === 'run') {
		if (positional.length > 1) return { error: 'Pass at most one project slug to run.' };
		return {
			kind: 'run',
			...(positional[0] ? { project: positional[0] } : {}),
			branch,
			suites: multi['--suite'],
			cases: multi['--case'],
			wait: wait ?? true
		};
	}
	if (sub === 'status' || sub === 'cancel') {
		if (positional.length !== 1) return { error: `Pass one run id to ${sub}.` };
		const runId = positional[0];
		if (!isEvalRunId(runId)) {
			return { error: `Not an eval run id: '${runId}'. Run ids look like ${RUN_ID_PREFIX}…` };
		}
		return sub === 'status'
			? { kind: 'status', runId, wait: wait ?? false }
			: { kind: 'cancel', runId };
	}
	return { error: sub ? `Unknown evals subcommand: '${sub}'.` : 'Missing evals subcommand.' };
}

interface EvalCheck {
	name: string;
	pass: boolean;
	detail: string;
}

interface EvalRunItem {
	suite: string;
	caseId: string;
	attempt: number;
	status: string;
	checks: EvalCheck[];
	durationMs: number;
}

export interface EvalRun {
	id: string;
	project: string;
	branch: string;
	/** Files of the local `agent/` folder the run used; `null` when it used the branch's. */
	localAgentFiles: number | null;
	state: 'running' | 'paused' | 'done' | 'canceled';
	counts: Record<'total' | 'queued' | 'running' | 'pass' | 'fail' | 'error' | 'canceled', number>;
	score: number | null;
	items: EvalRunItem[] | null;
}

class StudioError extends Error {
	constructor(
		message: string,
		readonly status: number
	) {
		super(message);
	}
}

class UsageError extends Error {}

async function studioFetch(
	credentials: StoredCredentials,
	path: string,
	init: { method: 'GET' | 'POST'; body?: unknown }
): Promise<unknown> {
	let url: URL;
	try {
		url = studioUrl(STUDIO_HOST, credentials.organizationId ?? '', path);
	} catch (err) {
		throw new StudioError((err as Error).message, 401);
	}
	const send = (cookie: string) =>
		fetch(url, {
			method: init.method,
			headers: {
				Cookie: cookie,
				...(init.body ? { 'Content-Type': 'application/json' } : {})
			},
			body: init.body ? JSON.stringify(init.body) : undefined
		});

	let cookie = studioAuthCookie(credentials);
	if (!cookie) throw new StudioError('Not authenticated. Run `evidence login` first.', 401);
	let res = await send(cookie);
	if (res.status === 401 && !credentials.aptToken) {
		await clearSessionCache();
		clearInMemorySessionCache();
		credentials.sealedSession = undefined;
		cookie = studioAuthCookie(await ensureSessionResolved(credentials));
		if (cookie) res = await send(cookie);
	}
	const text = await res.text();
	let body: { message?: string } | null = null;
	try {
		body = JSON.parse(text);
	} catch {
		// Non-JSON bodies are reported by status below.
	}
	if (res.status === 404 && (!body?.message || body.message === 'Not Found')) {
		throw new StudioError(
			"Agent evals aren't enabled for this organization yet (they're in beta), or the run doesn't exist.",
			404
		);
	}
	if (!res.ok) {
		throw new StudioError(body?.message ?? `Evidence Studio returned ${res.status}.`, res.status);
	}
	return body;
}

const finished = (run: EvalRun) => run.state === 'done' || run.state === 'canceled';

export function progressLine(run: EvalRun): string {
	const c = run.counts;
	const done = c.pass + c.fail + c.error;
	const paused = run.state === 'paused' ? ' (resuming)' : '';
	const canceled = c.canceled ? ` · ${c.canceled} canceled` : '';
	return `${done}/${c.total} done · ${c.pass} passed · ${c.fail} failed · ${c.error} errors${canceled}${paused}`;
}

async function follow(credentials: StoredCredentials, run: EvalRun): Promise<EvalRun> {
	if (!isEvalRunId(run.id)) throw new StudioError(`Unexpected eval run id '${run.id}'.`, 502);
	const path = `/chat/evals/runs/${run.id}`;
	let last = '';
	while (!finished(run)) {
		const line = progressLine(run);
		if (line !== last) process.stderr.write(line + '\n');
		last = line;
		await new Promise((r) => setTimeout(r, POLL_MS));
		run = (await studioFetch(credentials, path, { method: 'GET' })) as EvalRun;
	}
	return run;
}

export function exitCodeFor(run: EvalRun): number {
	if (!finished(run)) return EXIT_OK;
	// A canceled run's unstarted cases can still count as queued, so the state decides.
	if (run.state === 'canceled') return EXIT_ERROR;
	const c = run.counts;
	return c.fail + c.error + c.canceled > 0 ? EXIT_ERROR : EXIT_OK;
}

function report(run: EvalRun, opts: OutputOptions): void {
	if (resolveFormat(opts, 'structured') !== 'table') {
		printResult({ kind: 'structured', value: run }, opts);
		return;
	}
	printResult(
		{
			kind: 'rows',
			columns: [
				{ name: 'case' },
				{ name: 'attempt' },
				{ name: 'status' },
				{ name: 'seconds' },
				{ name: 'failed check' }
			],
			rows: (run.items ?? []).map((item) => {
				const failed = item.checks.find((c) => !c.pass);
				return {
					case: `${item.suite}/${item.caseId}`,
					attempt: item.attempt,
					status: item.status,
					seconds: Math.round(item.durationMs / 100) / 10,
					'failed check': failed ? `${failed.name}: ${failed.detail}` : ''
				};
			})
		},
		{ ...opts, all: true }
	);
	const score = run.score === null ? '—' : `${Math.round(run.score * 100)}%`;
	const local = run.localAgentFiles === null ? '' : ' with your local agent/ files';
	process.stderr.write(
		`\nRun ${run.id} on ${run.project}@${run.branch}${local}: ${run.state}. Pass rate ${score} (${progressLine(run)}).\n`
	);
}

/** The Studio project this repo is connected to, if the lookup can tell. */
async function linkedProjectSlug(
	credentials: StoredCredentials,
	cwd: string
): Promise<string | null> {
	const repo = await detectRepoOwnerName(cwd);
	if (!repo || !credentials.organizationId || !credentials.refreshToken) return null;
	try {
		const status = await githubStatus(credentials, credentials.organizationId, repo);
		return status.linkedProject?.slug ?? null;
	} catch {
		return null;
	}
}

/** What a run tests, said before it starts so nobody misreads the result. */
export function startedLine(
	run: Pick<EvalRun, 'id' | 'project' | 'branch' | 'counts'>,
	local: { files: number; requestedBranch: string | null } | null
): string {
	const started = `Started eval run ${run.id}: ${run.counts.total} case${run.counts.total === 1 ? '' : 's'} on ${run.project}@${run.branch}`;
	if (!local) return `${started}, using Studio's copy of the branch.\n`;
	const fallback =
		local.requestedBranch && local.requestedBranch !== run.branch
			? ` Studio doesn't have branch '${local.requestedBranch}' yet, so pages and data come from '${run.branch}'.`
			: ` Pages and data come from Studio's copy of '${run.branch}'.`;
	const files = `${local.files} file${local.files === 1 ? '' : 's'}`;
	return `${started}, using your local agent/ folder (${files}).${fallback}\n`;
}

export async function evalsCommand(argv: string[], opts: OutputOptions): Promise<void> {
	const command = parseEvalsArgs(argv);
	if ('error' in command) fail(`${command.error}\n\n${EVALS_USAGE}`, opts, 'USAGE', EXIT_USAGE);

	try {
		const credentials = await ensureSessionResolved(await ensureAuthenticated());
		if (!credentials.organizationId) {
			throw new StudioError('No organization selected. Run `evidence login` first.', 401);
		}

		let run: EvalRun;
		let wait: boolean;
		if (command.kind === 'run') {
			const cwd = process.cwd();
			const project = command.project ?? (await linkedProjectSlug(credentials, cwd));
			if (!project) {
				throw new UsageError(
					credentials.refreshToken
						? "Pass the project slug: `evidence evals run <project-slug>`. This folder's repo isn't connected to a Studio project."
						: 'Pass the project slug: `evidence evals run <project-slug>`. It is required when signed in with an access token, as in CI.'
				);
			}
			let local: { files: LocalAgentFile[]; requestedBranch: string | null } | null = null;
			if (!command.branch) {
				const files = await readLocalAgentFiles(cwd);
				if (!files) {
					throw new UsageError(
						`No agent/ folder in ${cwd}. Run this from your project folder to test your local agent/ files, or pass --branch <name> to run Studio's copy of a branch.`
					);
				}
				local = { files, requestedBranch: await detectCurrentBranch(cwd) };
			}
			const branch = command.branch ?? local?.requestedBranch;
			run = (await studioFetch(credentials, '/chat/evals/runs', {
				method: 'POST',
				body: {
					project,
					...(branch ? { branch } : {}),
					...(command.suites.length ? { suites: command.suites } : {}),
					...(command.cases.length ? { cases: command.cases } : {}),
					...(local ? { agentFiles: local.files, fallbackToPublished: true } : {})
				}
			})) as EvalRun;
			process.stderr.write(
				startedLine(
					run,
					local ? { files: local.files.length, requestedBranch: local.requestedBranch } : null
				)
			);
			wait = command.wait;
		} else if (command.kind === 'cancel') {
			run = (await studioFetch(credentials, `/chat/evals/runs/${command.runId}/cancel`, {
				method: 'POST'
			})) as EvalRun;
			wait = false;
		} else {
			run = (await studioFetch(credentials, `/chat/evals/runs/${command.runId}`, {
				method: 'GET'
			})) as EvalRun;
			wait = command.wait;
		}

		if (wait) run = await follow(credentials, run);
		report(run, opts);
		process.exit(command.kind === 'cancel' ? EXIT_OK : exitCodeFor(run));
	} catch (err) {
		if (err instanceof UsageError)
			fail(`${err.message}\n\n${EVALS_USAGE}`, opts, 'USAGE', EXIT_USAGE);
		const status = err instanceof StudioError ? err.status : 0;
		fail(err, opts, status ? `HTTP_${status}` : 'ERROR', EXIT_USAGE);
	}
}
