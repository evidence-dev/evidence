import { describe, it, expect } from 'vitest';
import {
	exitCodeFor,
	parseEvalsArgs,
	progressLine,
	startedLine,
	studioUrl,
	type EvalRun
} from './evals.ts';

describe('parseEvalsArgs', () => {
	it('parses a filtered run, keeping repeated flags', () => {
		expect(
			parseEvalsArgs([
				'run',
				'sales',
				'--branch',
				'feature/x',
				'--suite',
				'revenue',
				'--case',
				'churn/rate',
				'--case',
				'churn/trend',
				'--format',
				'json'
			])
		).toEqual({
			kind: 'run',
			project: 'sales',
			branch: 'feature/x',
			suites: ['revenue'],
			cases: ['churn/rate', 'churn/trend'],
			wait: true
		});
	});

	it('waits for runs by default and for status only when asked', () => {
		expect(parseEvalsArgs(['run', 'sales', '--no-wait'])).toMatchObject({ wait: false });
		expect(parseEvalsArgs(['status', 'agent_eval_batch_1'])).toEqual({
			kind: 'status',
			runId: 'agent_eval_batch_1',
			wait: false
		});
		expect(parseEvalsArgs(['status', 'agent_eval_batch_1', '--wait'])).toMatchObject({
			wait: true
		});
		expect(parseEvalsArgs(['cancel', 'agent_eval_batch_1'])).toEqual({
			kind: 'cancel',
			runId: 'agent_eval_batch_1'
		});
	});

	it('leaves the project to the repo link when no slug is passed', () => {
		expect(parseEvalsArgs(['run', '--suite', 'revenue'])).toEqual({
			kind: 'run',
			branch: undefined,
			suites: ['revenue'],
			cases: [],
			wait: true
		});
	});

	it('reports usage errors instead of guessing', () => {
		expect(parseEvalsArgs([])).toEqual({ error: 'Missing evals subcommand.' });
		expect(parseEvalsArgs(['start', 'sales'])).toEqual({
			error: "Unknown evals subcommand: 'start'."
		});
		expect(parseEvalsArgs(['run', 'sales', 'ops'])).toEqual({
			error: 'Pass at most one project slug to run.'
		});
		expect(parseEvalsArgs(['run', 'sales', '--case'])).toEqual({
			error: 'Missing value for --case.'
		});
		expect(parseEvalsArgs(['run', 'sales', '--suite=revenue'])).toEqual({
			error: "Unknown option for evals: '--suite=revenue'."
		});
		expect(parseEvalsArgs(['run', 'sales', '--json', '--quiet', '--limit', '5'])).toMatchObject({
			kind: 'run',
			project: 'sales'
		});
		expect(parseEvalsArgs(['cancel'])).toEqual({ error: 'Pass one run id to cancel.' });
		for (const id of ['../../admin', 'agent_eval_batch_', 'agent_eval_batch_x/../y', 'run_1']) {
			expect(parseEvalsArgs(['status', id])).toHaveProperty('error');
		}
	});
});

describe('studioUrl', () => {
	it('keeps requests on the Studio host under a real org id', () => {
		const host = 'https://evidence.studio';
		expect(studioUrl(host, 'org_01ABC', '/chat/evals/runs').href).toBe(
			'https://evidence.studio/org_01ABC/chat/evals/runs'
		);
		for (const org of ['', 'org_', '/evil.example', 'org_x/../y', '@evil.example']) {
			expect(() => studioUrl(host, org, '/chat/evals/runs')).toThrow();
		}
		expect(() => studioUrl(host, 'org_01ABC', '//evil.example/x')).not.toThrow();
		expect(studioUrl(host, 'org_01ABC', '//evil.example/x').origin).toBe(host);
	});
});

describe('startedLine', () => {
	const run = {
		id: 'agent_eval_batch_1',
		project: 'sales',
		branch: 'main',
		counts: { total: 4, queued: 4, running: 0, pass: 0, fail: 0, error: 0, canceled: 0 }
	};

	it("says a --branch run uses Studio's copy", () => {
		expect(startedLine(run, null)).toBe(
			"Started eval run agent_eval_batch_1: 4 cases on sales@main, using Studio's copy of the branch.\n"
		);
	});

	it('says a local run uses the local folder, and where pages come from', () => {
		expect(startedLine(run, { files: 3, requestedBranch: 'main' })).toBe(
			"Started eval run agent_eval_batch_1: 4 cases on sales@main, using your local agent/ folder (3 files). Pages and data come from Studio's copy of 'main'.\n"
		);
	});

	it('says when Studio lacked the local branch', () => {
		expect(startedLine(run, { files: 1, requestedBranch: 'feat/x' })).toContain(
			"using your local agent/ folder (1 file). Studio doesn't have branch 'feat/x' yet, so pages and data come from 'main'."
		);
	});
});

describe('progressLine and exitCodeFor', () => {
	const baseRun: EvalRun = {
		id: 'agent_eval_batch_1',
		project: 'sales',
		branch: 'main',
		localAgentFiles: null,
		state: 'running',
		counts: { total: 4, queued: 1, running: 1, pass: 2, fail: 0, error: 0, canceled: 0 },
		score: null,
		items: null
	};

	it('formats running, paused and canceled counts and derives exit codes', () => {
		expect(progressLine(baseRun)).toBe('2/4 done · 2 passed · 0 failed · 0 errors');
		expect(exitCodeFor(baseRun)).toBe(0);

		const paused: EvalRun = {
			...baseRun,
			state: 'paused',
			counts: { ...baseRun.counts, canceled: 1 }
		};
		expect(progressLine(paused)).toBe(
			'2/4 done · 2 passed · 0 failed · 0 errors · 1 canceled (resuming)'
		);

		expect(exitCodeFor({ ...baseRun, state: 'done' })).toBe(0);
		expect(
			exitCodeFor({
				...baseRun,
				state: 'done',
				counts: { ...baseRun.counts, fail: 1 }
			})
		).toBe(1);
		expect(exitCodeFor({ ...baseRun, state: 'canceled' })).toBe(1);
	});
});
