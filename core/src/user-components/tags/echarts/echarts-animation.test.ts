// @vitest-environment jsdom
import { describe, test, expect } from 'vitest';
import type { EChartsOption } from 'echarts';
import { getOptionsForEnvironment } from './echarts.action';

// Charts hardcode option-level animationDuration (e.g. 800), which wins over the
// registered theme — so the chart.animateIntro / chart.animateUpdates toggles are
// honored here, at the single option-application chokepoint. These assert the
// real override (the mechanism that actually makes the toggles work).
describe('getOptionsForEnvironment — chart animation toggles', () => {
	const base = (): EChartsOption =>
		({
			animation: true,
			animationDuration: 800,
			animationDurationUpdate: 500,
			series: [{ type: 'bar', animationDuration: 800, animationDurationUpdate: 500 }]
		}) as unknown as EChartsOption;

	test('undefined flags leave animation config untouched and never pin useUTC', () => {
		const input = base();
		const result = getOptionsForEnvironment(input, false, undefined, undefined);
		// Animation fields are pass-through when both toggles are undefined
		expect(result).toMatchObject({
			animation: true,
			animationDuration: 800,
			animationDurationUpdate: 500,
			series: [{ type: 'bar', animationDuration: 800, animationDurationUpdate: 500 }]
		});
		// ECharts is left on its default local-time clock: series positions and
		// our tick math + label formatters all parse date strings locally, so a
		// zoneless calendar date renders verbatim for every viewer. Guard against
		// a UTC pin sneaking back in (it would desync labels from positions).
		expect((result as { useUTC?: boolean }).useUTC).toBeUndefined();
	});

	test('animateIntro:false zeroes intro durations at the option + series level', () => {
		const opts = getOptionsForEnvironment(base(), false, false, undefined) as unknown as {
			animationDuration: number;
			animationDurationUpdate: number;
			series: Array<{ animationDuration: number; animationDurationUpdate: number }>;
		};
		expect(opts.animationDuration).toBe(0);
		expect(opts.series[0].animationDuration).toBe(0);
		// update animation is left alone when only intro is off
		expect(opts.animationDurationUpdate).toBe(500);
		expect(opts.series[0].animationDurationUpdate).toBe(500);
	});

	test('animateUpdates:false zeroes update durations only', () => {
		const opts = getOptionsForEnvironment(base(), false, undefined, false) as unknown as {
			animationDuration: number;
			animationDurationUpdate: number;
			series: Array<{ animationDuration: number; animationDurationUpdate: number }>;
		};
		expect(opts.animationDurationUpdate).toBe(0);
		expect(opts.series[0].animationDurationUpdate).toBe(0);
		expect(opts.animationDuration).toBe(800);
	});

	test('does not mutate the input options', () => {
		const input = base();
		getOptionsForEnvironment(input, false, false, false);
		expect((input as unknown as { animationDuration: number }).animationDuration).toBe(800);
		expect(
			(input as unknown as { series: Array<{ animationDuration: number }> }).series[0]
				.animationDuration
		).toBe(800);
	});

	test('print mode forces all animation off regardless of toggles', () => {
		const opts = getOptionsForEnvironment(base(), true) as unknown as {
			animation: boolean;
			animationDuration: number;
		};
		expect(opts.animation).toBe(false);
		expect(opts.animationDuration).toBe(0);
	});

	test('sanitizes tooltip, toolbox, media, and link strings while preserving function formatters', () => {
		const fnFormatter = () => '<div>custom</div>';
		const input = {
			tooltip: {
				formatter: '<img src=x onerror=alert(1)><b>{b}</b><script>alert(1)</script>',
				content: '<a href="javascript:alert(1)" target="_top">click</a><i>{c}</i>'
			},
			title: [
				{
					text: 'T1',
					link: 'javascript:alert(1)',
					sublink: 'data:text/html,<script>alert(1)</script>'
				},
				{ text: 'T2', link: 'https://evidence.dev/docs', sublink: '/sales/overview' }
			],
			toolbox: {
				feature: {
					dataView: {
						title: '<svg onload=alert(1)>Data',
						lang: [
							'<img src=x onerror=alert(1)>Header',
							'<script>alert(1)</script>Close',
							'Refresh'
						]
					},
					saveAsImage: {
						lang: ['Save & image"><script>alert(1)</script><img src=x onerror=alert(1)>']
					},
					dataZoom: {
						title: {
							zoom: '<img src=x onerror=alert(1)>Zoom',
							back: '<script>alert(1)</script>Reset'
						}
					}
				}
			},
			media: [
				{
					option: {
						tooltip: { formatter: '<script>alert(1)</script><span>{a}</span>' }
					}
				}
			],
			series: [
				{
					type: 'line',
					tooltip: { formatter: fnFormatter }
				},
				{
					type: 'bar',
					tooltip: {
						formatter: '<img src=x onerror=alert(1)><span>{a}: {c}</span>',
						content: '<script>evil()</script><b>{b}</b>'
					},
					data: [
						{
							name: 'row1',
							value: 10,
							link: 'javascript:alert(1)',
							tooltip: '<img src=x onerror=alert(1)><b>Point {b}</b>'
						},
						{
							name: 'row2',
							value: 20,
							link: 'https://evidence.dev',
							tooltip: {
								formatter: '<svg onload=alert(1)><i>{c}</i>',
								content: '<img src=x onerror=alert(1)><u>detail</u>'
							}
						}
					]
				}
			]
		} as unknown as EChartsOption;

		const opts = getOptionsForEnvironment(input, false) as Record<string, unknown>;
		const tooltip = opts.tooltip as { formatter: string; content: string };
		expect(tooltip.formatter).toBe('<img src="x"><b>{b}</b>');
		expect(tooltip.content).toBe('<a>click</a><i>{c}</i>');

		const titles = opts.title as Array<{ link: string; sublink: string }>;
		expect(titles[0].link).toBe('about:blank');
		expect(titles[0].sublink).toBe('about:blank');
		expect(titles[1].link).toBe('https://evidence.dev/docs');
		expect(titles[1].sublink).toBe('/sales/overview');

		const toolbox = opts.toolbox as {
			feature: {
				dataView: { title: string; lang: string[] };
				saveAsImage: { lang: string[] };
				dataZoom: { title: { zoom: string; back: string } };
			};
		};
		expect(toolbox.feature.dataView.title).not.toContain('onload');
		expect(toolbox.feature.dataView.lang[0]).toBe('<img src="x">Header');
		expect(toolbox.feature.dataView.lang[1]).toBe('Close');
		expect(toolbox.feature.saveAsImage.lang[0]).toBe(
			'Save &amp; image&quot;&gt;img src=&quot;x&quot;'
		);
		expect(toolbox.feature.saveAsImage.lang[0]).not.toContain('<script>');
		expect(toolbox.feature.saveAsImage.lang[0]).not.toContain('onerror');
		expect(toolbox.feature.saveAsImage.lang[0]).not.toContain('"');
		expect(toolbox.feature.saveAsImage.lang[0]).not.toContain('<');
		expect(toolbox.feature.dataZoom.title.zoom).toBe('<img src="x">Zoom');
		expect(toolbox.feature.dataZoom.title.back).toBe('Reset');

		const media = opts.media as Array<{ option: { tooltip: { formatter: string } } }>;
		expect(media[0].option.tooltip.formatter).toBe('<span>{a}</span>');

		const series = opts.series as Array<{
			tooltip: { formatter: unknown; content?: string };
			data?: Array<{ link?: string; tooltip?: unknown }>;
		}>;
		expect(series[0].tooltip.formatter).toBe(fnFormatter);
		expect(series[1].tooltip.formatter).toBe('<img src="x"><span>{a}: {c}</span>');
		expect(series[1].tooltip.content).toBe('<b>{b}</b>');
		expect(series[1].data?.[0].link).toBe('about:blank');
		expect(series[1].data?.[0].tooltip).toBe('<img src="x"><b>Point {b}</b>');
		expect(series[1].data?.[1].link).toBe('https://evidence.dev');
		expect(series[1].data?.[1].tooltip).toEqual({
			formatter: '<svg></svg><i>{c}</i>',
			content: '<img src="x"><u>detail</u>'
		});
	});
});
