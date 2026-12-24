// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { init, type EChartsOption } from 'echarts';
import {
	mergeEchartsOptions,
	sanitizeEchartsOptions,
	sanitizeEchartsSeriesOption
} from './echarts-options-attributes';
import { getOptionsForEnvironment } from '../tags/echarts/echarts.action';

describe('mergeEchartsOptions', () => {
	it('deep-merges echarts_options over computed options, key-by-key', () => {
		const base = {
			tooltip: { trigger: 'item', confine: true },
			grid: { left: 10 }
		} as unknown as EChartsOption;

		const result = mergeEchartsOptions(base, {
			echarts_options: { tooltip: { position: 'top' }, grid: { bottom: 70 } }
		});

		// Sibling keys survive; overrides win on their own key.
		expect(result.tooltip).toEqual({ trigger: 'item', confine: true, position: 'top' });
		expect(result.grid).toEqual({ left: 10, bottom: 70 });
	});

	it('merges echarts_series_options into every series entry', () => {
		const base = {
			series: [
				{ type: 'bar', name: 'a' },
				{ type: 'bar', name: 'b' }
			]
		} as unknown as EChartsOption;

		const result = mergeEchartsOptions(base, {
			echarts_series_options: { itemStyle: { borderRadius: 8 } }
		});

		expect(result.series).toEqual([
			{ type: 'bar', name: 'a', itemStyle: { borderRadius: 8 } },
			{ type: 'bar', name: 'b', itemStyle: { borderRadius: 8 } }
		]);
	});

	it('applies series options first, then echarts_options wins last', () => {
		const base = {
			series: [{ type: 'pie', itemStyle: { borderRadius: 0 } }]
		} as unknown as EChartsOption;

		const result = mergeEchartsOptions(base, {
			echarts_series_options: { itemStyle: { borderRadius: 4 } },
			echarts_options: { series: [{ itemStyle: { borderRadius: 12 } }] }
		});

		// echarts_options is the final merge, so its borderRadius wins.
		expect(
			(result.series as { itemStyle: { borderRadius: number } }[])[0].itemStyle.borderRadius
		).toBe(12);
	});

	it('does not mutate the base options object', () => {
		const base = {
			series: [{ type: 'pie' }],
			tooltip: { trigger: 'item' }
		} as unknown as EChartsOption;
		const snapshot = JSON.parse(JSON.stringify(base));

		mergeEchartsOptions(base, {
			echarts_series_options: { itemStyle: { borderRadius: 8 } },
			echarts_options: { tooltip: { position: 'top' } }
		});

		expect(base).toEqual(snapshot);
	});

	it('is a no-op passthrough when no overrides are provided', () => {
		const base = { series: [{ type: 'pie' }] } as unknown as EChartsOption;
		expect(mergeEchartsOptions(base, {})).toEqual(base);
	});

	it('sanitizes author tooltip HTML strings while keeping safe formatting and placeholders', () => {
		const base = {
			tooltip: { trigger: 'item' },
			series: [{ type: 'bar' }]
		} as unknown as EChartsOption;

		const merged = mergeEchartsOptions(base, {
			echarts_options: {
				tooltip: {
					formatter:
						'<img src=x onerror=alert(1)><b>{b}</b>: <span>{c}</span><script>alert(1)</script>',
					content: '<svg onload=alert(1)><i>{a}</i>'
				},
				toolbox: {
					feature: {
						dataView: {
							title: '<img src=x onerror=alert(1)>Data View',
							lang: [
								'<script>alert(1)</script><b>View</b>',
								'<img onerror=alert(1)>Close',
								'Refresh'
							]
						},
						saveAsImage: {
							lang: [
								'Save "Sales" & Manager\'s chart"><script>alert(1)</script><img src=x onerror=alert(1)>'
							]
						},
						restore: {
							title: '<img src=x onerror=alert(1)>Restore'
						},
						magicType: {
							title: {
								line: '<script>alert(1)</script><b>Line</b>',
								bar: '<img src=x onerror=alert(1)>Bar'
							}
						}
					}
				},
				title: {
					text: 'Chart',
					link: 'javascript:alert(1)',
					sublink: 'https://evidence.dev'
				},
				media: [
					{
						query: { maxWidth: 500 },
						option: {
							tooltip: {
								formatter: '<img src=x onerror=alert(1)><b>Compact {b}</b>'
							},
							title: { link: 'javascript:alert(1)' }
						}
					}
				]
			},
			echarts_series_options: {
				tooltip: {
					formatter: '<img src=x onerror=alert(1)><i>{a}</i>: {c}'
				}
			}
		});

		const result = getOptionsForEnvironment(merged, false) as Record<string, unknown>;

		const tooltip = result.tooltip as { formatter: string; content: string };
		expect(tooltip.formatter).not.toContain('onerror');
		expect(tooltip.formatter).not.toContain('<script>');
		expect(tooltip.formatter).toContain('<b>{b}</b>: <span>{c}</span>');
		expect(tooltip.content).not.toContain('onload');
		expect(tooltip.content).toContain('<i>{a}</i>');

		const series0 = (result.series as Array<{ tooltip: { formatter: string } }>)[0];
		expect(series0.tooltip.formatter).not.toContain('onerror');
		expect(series0.tooltip.formatter).toContain('<i>{a}</i>: {c}');

		const toolbox = result.toolbox as {
			feature: {
				dataView: { title: string; lang: string[] };
				saveAsImage: { lang: string[] };
				restore: { title: string };
				magicType: { title: { line: string; bar: string } };
			};
		};
		expect(toolbox.feature.dataView.title).toBe('<img src="x">Data View');
		expect(toolbox.feature.dataView.lang[0]).toBe('<b>View</b>');
		expect(toolbox.feature.dataView.lang[1]).toBe('<img>Close');
		expect(toolbox.feature.dataView.lang[2]).toBe('Refresh');
		expect(toolbox.feature.saveAsImage.lang[0]).toBe(
			'Save &quot;Sales&quot; &amp; Manager&#39;s chart&quot;&gt;img src=&quot;x&quot;'
		);
		expect(toolbox.feature.saveAsImage.lang[0]).not.toContain('&amp;amp;');
		expect(toolbox.feature.saveAsImage.lang[0]).not.toContain('&amp;quot;');
		expect(toolbox.feature.saveAsImage.lang[0]).not.toContain('onerror');
		expect(toolbox.feature.saveAsImage.lang[0]).not.toContain('<script>');
		expect(toolbox.feature.saveAsImage.lang[0]).not.toContain('"');
		expect(toolbox.feature.saveAsImage.lang[0]).not.toContain("'");
		expect(toolbox.feature.saveAsImage.lang[0]).not.toContain('<');
		expect(toolbox.feature.restore.title).toBe('<img src="x">Restore');
		expect(toolbox.feature.magicType.title.line).toBe('<b>Line</b>');
		expect(toolbox.feature.magicType.title.bar).toBe('<img src="x">Bar');

		const title = result.title as { link: string; sublink: string };
		expect(title.link).toBe('about:blank');
		expect(title.sublink).toBe('https://evidence.dev');

		const media = result.media as Array<{
			option: { tooltip: { formatter: string }; title: { link: string } };
		}>;
		expect(media[0].option.tooltip.formatter).toBe('<img src="x"><b>Compact {b}</b>');
		expect(media[0].option.title.link).toBe('about:blank');
	});

	it('sanitizes per-series echarts_options and tree/mark data items without mutating inputs', () => {
		const rawSeries = {
			type: 'treemap',
			link: 'javascript:alert(1)',
			tooltip: {
				formatter: '<img src=x onerror=alert(1)><b>{b}</b><br><span>{c}</span>',
				content: '<iframe src="javascript:alert(1)"></iframe><i>{a}</i>'
			},
			markPoint: {
				tooltip: { formatter: '<script>alert(1)</script><b>Max: {c}</b>' },
				data: [{ name: 'max', tooltip: '<img src=x onerror=alert(1)><span>{c}</span>' }]
			},
			data: [
				{
					name: 'Root',
					link: 'javascript:alert(1)',
					children: [
						{
							name: 'Leaf',
							value: 42,
							link: 'vbscript:msgbox(1)',
							sublink: 'https://evidence.dev',
							tooltip: { formatter: '<svg onload=alert(1)><b>{b}</b>: {c}' }
						}
					]
				}
			]
		};
		const snapshot = JSON.parse(JSON.stringify(rawSeries));

		const cleaned = sanitizeEchartsSeriesOption(rawSeries);
		expect(rawSeries).toEqual(snapshot);
		expect(cleaned.link).toBe('about:blank');
		expect(cleaned.tooltip.formatter).toBe('<img src="x"><b>{b}</b><br><span>{c}</span>');
		expect(cleaned.tooltip.content).toBe('<i>{a}</i>');
		expect(cleaned.markPoint.tooltip.formatter).toBe('<b>Max: {c}</b>');
		expect(cleaned.markPoint.data[0].tooltip).toBe('<img src="x"><span>{c}</span>');
		expect(cleaned.data[0].link).toBe('about:blank');
		expect(cleaned.data[0].children[0].link).toBe('about:blank');
		expect(cleaned.data[0].children[0].sublink).toBe('https://evidence.dev');
		expect(cleaned.data[0].children[0].tooltip.formatter).toBe('<svg></svg><b>{b}</b>: {c}');
	});

	it('renders sanitized tooltip HTML in a real ECharts instance without script or handler attributes', () => {
		const origGetContext = HTMLCanvasElement.prototype.getContext;
		HTMLCanvasElement.prototype.getContext = (() => ({
			font: '',
			measureText: (t: string) => ({ width: t.length * 6 })
		})) as unknown as typeof origGetContext;

		const host = document.createElement('div');
		Object.defineProperty(host, 'clientWidth', { value: 400 });
		Object.defineProperty(host, 'clientHeight', { value: 250 });
		document.body.appendChild(host);

		const chart = init(host, undefined, { renderer: 'svg', width: 400, height: 250 });
		try {
			const opts = sanitizeEchartsOptions({
				xAxis: { type: 'category', data: ['Alpha'] },
				yAxis: { type: 'value' },
				tooltip: {
					show: true,
					trigger: 'axis',
					appendToBody: true,
					formatter:
						'<div class="qa-tip"><img src=x onerror="window.__xss=1"><b>{b0}</b>: <span>{c0}</span><script>window.__xss=2</script></div>'
				},
				series: [{ type: 'bar', name: 'Sales', data: [123] }]
			}) as unknown as EChartsOption;

			chart.setOption(opts);
			chart.dispatchAction({ type: 'showTip', seriesIndex: 0, dataIndex: 0 });

			const tip = document.body.querySelector('.qa-tip');
			expect(tip).not.toBeNull();
			expect(tip?.innerHTML).toContain('<b>Alpha</b>: <span>123</span>');
			expect(tip?.innerHTML).not.toContain('onerror');
			expect(tip?.querySelector('script')).toBeNull();
		} finally {
			chart.dispose();
			host.remove();
			HTMLCanvasElement.prototype.getContext = origGetContext;
		}
	});
});
