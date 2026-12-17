// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { format } from 'echarts';
import { getRenderedSeriesColor, getSeriesTypeMarker } from './series-marker';

/** Parse the marker the way the tooltip's innerHTML would. */
function render(html: string): HTMLElement {
	const host = document.createElement('div');
	host.innerHTML = html;
	return host;
}

// Chat and insight authors control series colors, and the marker lands in tooltip HTML.
describe('getSeriesTypeMarker', () => {
	const injected = 'red;"><img src=x data-evi3343=1><span style="';

	it.each(['line', 'bar', 'scatter', 'pie'])(
		'keeps a %s marker color from adding elements',
		(seriesType) => {
			const host = render(getSeriesTypeMarker(seriesType, '', undefined, injected));
			expect(host.querySelector('img')).toBeNull();
			expect(host.querySelector('[data-evi3343]')).toBeNull();
		}
	);

	it('keeps dashed and dotted line markers from adding elements', () => {
		for (const lineStyle of ['dashed', 'dotted'] as const) {
			const host = render(getSeriesTypeMarker('line', '', lineStyle, injected));
			expect(host.querySelector('img')).toBeNull();
		}
	});

	// Every color form docs/ shows for color, series_colors, color_palette and echarts colors.
	const documentedColors = [
		'red',
		'steelblue',
		'transparent',
		'#fff',
		'#1f77b4',
		'#3b82f680',
		'rgb(255,0,0)',
		'rgba(0,0,0,0.04)',
		'rgba(31, 119, 180, 0.5)',
		'hsl(210 50% 40% / 0.8)',
		'hsla(210, 50%, 40%, 0.8)',
		'oklch(0.7 0.1 200)',
		'color-mix(in srgb, red 50%, blue)',
		'var(--evidence-foreground)'
	];

	it.each(documentedColors)('renders the color %s unchanged', (color) => {
		const host = render(getSeriesTypeMarker('bar', '', undefined, color));
		expect(host.innerHTML).toContain(`background-color:${color};`);
	});

	it.each(documentedColors)('keeps the color %s from the ECharts marker', (color) => {
		const marker = format.getTooltipMarker(color) as string;
		expect(render(getSeriesTypeMarker('bar', marker)).innerHTML).toContain(
			`background-color:${color};`
		);
	});

	// Browsers dropped these unparseable colors before, so the swatch stays empty.
	it.each(["'rgba(1, 2, 3, 0.5)'", "case when sum(x) > 0 then '#22c55e' else '#ef4444' end"])(
		'draws no swatch for the unparseable color %s',
		(color) => {
			const host = render(getSeriesTypeMarker('bar', '', undefined, color));
			expect((host.querySelector('span span') as HTMLElement).style.backgroundColor).toBe(
				'transparent'
			);
		}
	);

	it('keeps a per-row color ECharts resolved from a SQL column', () => {
		const marker = format.getTooltipMarker('#22c55e') as string;
		const host = render(getSeriesTypeMarker('scatter', marker));
		expect((host.querySelector('span span') as HTMLElement).style.backgroundColor).toBe(
			'rgb(34, 197, 94)'
		);
	});

	it('uses the middle stop of a gradient color', () => {
		const color = getRenderedSeriesColor(
			{
				type: 'bar',
				color: { colorStops: [{ color: '#fff' }, { color: '#22c55e' }, { color: '#000' }] }
			},
			''
		);
		expect(getSeriesTypeMarker('bar', '', undefined, color)).toContain('background-color:#22c55e;');
	});
});
