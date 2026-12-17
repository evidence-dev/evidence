// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { init } from 'echarts';
import { getSparklineVizConfig } from './sparkline';

/** Render the sparkline the way non-interactive mode does: an SVG string inserted with {@html}. */
function renderStaticSvg(type: 'line' | 'area' | 'bar', color: string): HTMLElement {
	const chart = init(null, 'light', { ssr: true, renderer: 'svg', width: 50, height: 15 });
	chart.setOption({
		...getSparklineVizConfig(
			[
				['2024-01-01', 1],
				['2024-01-02', 3]
			],
			type,
			color,
			false,
			15,
			'light'
		),
		animation: false
	});
	const host = document.createElement('span');
	host.innerHTML = chart.renderToSVGString();
	chart.dispose();
	return host;
}

// Chat and insight authors set the sparkline color, and non-interactive sparklines insert the SVG as HTML.
describe('getSparklineVizConfig color', () => {
	it.each(['line', 'area', 'bar'] as const)('keeps a %s color from adding elements', (type) => {
		const host = renderStaticSvg(type, 'red"><img src=x data-evi3343=1><x a="');
		expect(host.querySelector('[data-evi3343]')).toBeNull();
		expect(host.querySelector('img')).toBeNull();
	});

	it.each(['#22c55e', 'steelblue', 'rgb(255, 0, 0)'])('still draws with %s', (color) => {
		const host = renderStaticSvg('line', color);
		expect(host.querySelector(`path[stroke="${color}"]`)).not.toBeNull();
	});
});
