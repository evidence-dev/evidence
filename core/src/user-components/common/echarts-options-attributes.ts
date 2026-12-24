import type { EChartsOption } from 'echarts';
import merge from 'lodash/merge';
import type { UserComponentAttribute } from '../types';
import { sanitizeHtmlCell } from '../tags/table/sanitize-html-cell';
import { sanitizeUrl } from './transform-internal-link';
import { ZodAttribute } from './zod-attribute';
import { setZodMetadata } from './zod-metadata';
import { z } from 'zod';

/**
 * Raw ECharts escape hatches for standalone (single-series) charts —
 * radar, treemap, chord, and similar. Spread both into a schema's
 * `attributes` and deep-merge them in the component:
 *
 *   options = merge({}, computedOptions, props.echarts_options ?? {})
 *   // and merge props.echarts_series_options into each series entry
 *
 * The series-chart family (line/bar/area/…) has its own per-series
 * variant; these are the chart-wide equivalents for charts with a single
 * `series` array.
 */
export const ECHARTS_OPTIONS_ATTRIBUTE = {
	echarts_options: {
		type: ZodAttribute.create(
			setZodMetadata(z.record(z.string(), z.unknown()).optional(), {
				blockExample: `\`\`\`
echarts_options={
    tooltip={ position="top" }
    graphic=[{ type="text" }]
}
\`\`\``
			})
		),
		required: false,
		description:
			"Raw [ECharts options](https://echarts.apache.org/en/option.html) deep-merged over the chart's final configuration. Use for anything the structured props do not expose — `graphic`, `visualMap`, tooltip styling, and so on. Partial overrides win key-by-key without clobbering Studio's computed siblings. For overrides scoped to the data series, use `echarts_series_options`.",
		affectsQuery: false
	}
} as const satisfies Record<string, UserComponentAttribute>;

export const ECHARTS_SERIES_OPTIONS_ATTRIBUTE = {
	echarts_series_options: {
		type: ZodAttribute.create(
			setZodMetadata(z.record(z.string(), z.unknown()).optional(), {
				blockExample: `\`\`\`
echarts_series_options={
    itemStyle={ borderRadius=8 }
}
\`\`\``
			})
		),
		required: false,
		description:
			'Raw [ECharts series options](https://echarts.apache.org/en/option.html#series) deep-merged into the chart series. Use for series-level styling the structured props do not expose.',
		affectsQuery: false
	}
} as const satisfies Record<string, UserComponentAttribute>;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

function mapOneOrMany(
	value: unknown,
	fn: (item: Record<string, unknown>) => Record<string, unknown>
): unknown {
	if (Array.isArray(value)) {
		let changed = false;
		const next = value.map((item) => {
			if (!isPlainRecord(item)) return item;
			const updated = fn(item);
			if (updated !== item) changed = true;
			return updated;
		});
		return changed ? next : value;
	}
	if (isPlainRecord(value)) return fn(value);
	return value;
}

function sanitizeTooltipValue(value: unknown): unknown {
	if (typeof value === 'string') return sanitizeHtmlCell(value);
	return mapOneOrMany(value, (tooltip) => {
		let next = tooltip;
		if (typeof tooltip.formatter === 'string') {
			const clean = sanitizeHtmlCell(tooltip.formatter);
			if (clean !== tooltip.formatter) next = { ...next, formatter: clean };
		}
		if (typeof tooltip.content === 'string') {
			const clean = sanitizeHtmlCell(tooltip.content);
			if (clean !== tooltip.content)
				next = { ...(next === tooltip ? tooltip : next), content: clean };
		}
		return next;
	});
}

function sanitizeLinks(node: Record<string, unknown>): Record<string, unknown> {
	let next = node;
	if (typeof node.link === 'string') {
		const clean = sanitizeUrl(node.link);
		if (clean !== node.link) next = { ...next, link: clean };
	}
	if (typeof node.sublink === 'string') {
		const clean = sanitizeUrl(node.sublink);
		if (clean !== node.sublink) next = { ...(next === node ? node : next), sublink: clean };
	}
	return next;
}

function sanitizeDataItems(items: unknown): unknown {
	if (!Array.isArray(items)) return items;
	let changed = false;
	const next = items.map((item) => {
		if (!isPlainRecord(item)) return item;
		let updated = sanitizeLinks(item);
		if ('tooltip' in updated) {
			const cleanTooltip = sanitizeTooltipValue(updated.tooltip);
			if (cleanTooltip !== updated.tooltip) {
				updated = { ...(updated === item ? item : updated), tooltip: cleanTooltip };
			}
		}
		if (Array.isArray(updated.children)) {
			const cleanChildren = sanitizeDataItems(updated.children);
			if (cleanChildren !== updated.children) {
				updated = { ...(updated === item ? item : updated), children: cleanChildren };
			}
		}
		if (updated !== item) changed = true;
		return updated;
	});
	return changed ? next : items;
}

function sanitizeMark(mark: unknown): unknown {
	return mapOneOrMany(mark, (entry) => {
		let next = entry;
		if ('tooltip' in next) {
			const cleanTooltip = sanitizeTooltipValue(next.tooltip);
			if (cleanTooltip !== next.tooltip) next = { ...next, tooltip: cleanTooltip };
		}
		if ('data' in next) {
			const cleanData = sanitizeDataItems(next.data);
			if (cleanData !== next.data) next = { ...(next === entry ? entry : next), data: cleanData };
		}
		return next;
	});
}

function sanitizeGraphicElements(elements: unknown): unknown {
	if (!Array.isArray(elements)) return elements;
	let changed = false;
	const next = elements.map((el) => {
		if (!isPlainRecord(el)) return el;
		let updated = sanitizeLinks(el);
		if ('tooltip' in updated) {
			const cleanTooltip = sanitizeTooltipValue(updated.tooltip);
			if (cleanTooltip !== updated.tooltip) {
				updated = { ...(updated === el ? el : updated), tooltip: cleanTooltip };
			}
		}
		if (Array.isArray(updated.children)) {
			const cleanChildren = sanitizeGraphicElements(updated.children);
			if (cleanChildren !== updated.children) {
				updated = { ...(updated === el ? el : updated), children: cleanChildren };
			}
		}
		if (updated !== el) changed = true;
		return updated;
	});
	return changed ? next : elements;
}

function sanitizeGraphic(graphic: unknown): unknown {
	if (Array.isArray(graphic)) return sanitizeGraphicElements(graphic);
	if (isPlainRecord(graphic)) {
		let next = sanitizeLinks(graphic);
		if ('tooltip' in next) {
			const cleanTooltip = sanitizeTooltipValue(next.tooltip);
			if (cleanTooltip !== next.tooltip) {
				next = { ...(next === graphic ? graphic : next), tooltip: cleanTooltip };
			}
		}
		if (Array.isArray(next.elements)) {
			const cleanElements = sanitizeGraphicElements(next.elements);
			if (cleanElements !== next.elements) {
				next = { ...(next === graphic ? graphic : next), elements: cleanElements };
			}
		}
		if (Array.isArray(next.children)) {
			const cleanChildren = sanitizeGraphicElements(next.children);
			if (cleanChildren !== next.children) {
				next = { ...(next === graphic ? graphic : next), children: cleanChildren };
			}
		}
		return next;
	}
	return graphic;
}

function sanitizeFeatureTitle(title: unknown): unknown {
	if (typeof title === 'string') return sanitizeHtmlCell(title);
	if (isPlainRecord(title)) {
		let next = title;
		for (const [key, val] of Object.entries(title)) {
			if (typeof val === 'string') {
				const clean = sanitizeHtmlCell(val);
				if (clean !== val) {
					if (next === title) next = { ...title };
					next[key] = clean;
				}
			}
		}
		return next;
	}
	return title;
}

function sanitizeAttributeLabel(value: string): string {
	return sanitizeHtmlCell(value)
		.replaceAll('<', '')
		.replaceAll('>', '')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;');
}

function sanitizeToolbox(toolbox: unknown): unknown {
	return mapOneOrMany(toolbox, (tb) => {
		let next = tb;
		if ('tooltip' in next) {
			const cleanTooltip = sanitizeTooltipValue(next.tooltip);
			if (cleanTooltip !== next.tooltip) next = { ...next, tooltip: cleanTooltip };
		}
		if (isPlainRecord(next.feature)) {
			const feature = next.feature;
			let nextFeature = feature;
			for (const [featureKey, featureVal] of Object.entries(feature)) {
				if (!isPlainRecord(featureVal)) continue;
				let nextItem = featureVal;
				if ('title' in nextItem) {
					const cleanTitle = sanitizeFeatureTitle(nextItem.title);
					if (cleanTitle !== nextItem.title) {
						nextItem = { ...nextItem, title: cleanTitle };
					}
				}
				if ('tooltip' in nextItem) {
					const cleanTooltip = sanitizeTooltipValue(nextItem.tooltip);
					if (cleanTooltip !== nextItem.tooltip) {
						nextItem = {
							...(nextItem === featureVal ? featureVal : nextItem),
							tooltip: cleanTooltip
						};
					}
				}
				if (featureKey === 'dataView' && Array.isArray(nextItem.lang)) {
					const dvLang = nextItem.lang;
					const cleanLang = dvLang.map((l) => (typeof l === 'string' ? sanitizeHtmlCell(l) : l));
					if (cleanLang.some((l, i) => l !== dvLang[i])) {
						nextItem = {
							...(nextItem === featureVal ? featureVal : nextItem),
							lang: cleanLang
						};
					}
				}
				if (featureKey === 'saveAsImage' && Array.isArray(nextItem.lang)) {
					const saiLang = nextItem.lang;
					const cleanLang = saiLang.map((l) =>
						typeof l === 'string' ? sanitizeAttributeLabel(l) : l
					);
					if (cleanLang.some((l, i) => l !== saiLang[i])) {
						nextItem = {
							...(nextItem === featureVal ? featureVal : nextItem),
							lang: cleanLang
						};
					}
				}
				if (nextItem !== featureVal) {
					if (nextFeature === feature) nextFeature = { ...feature };
					nextFeature[featureKey] = nextItem;
				}
			}
			if (nextFeature !== feature) {
				next = { ...(next === tb ? tb : next), feature: nextFeature };
			}
		}
		return next;
	});
}

// Leaves function formatters untouched so Studio's own chart formatters keep working.
export function sanitizeEchartsSeriesOption<T extends Record<string, unknown>>(series: T): T {
	if (!isPlainRecord(series)) return series;
	let next: Record<string, unknown> = sanitizeLinks(series);
	const setKey = (key: string, value: unknown) => {
		if (value !== next[key]) {
			if (next === series) next = { ...series };
			next[key] = value;
		}
	};

	if ('tooltip' in next) setKey('tooltip', sanitizeTooltipValue(next.tooltip));
	if ('data' in next) setKey('data', sanitizeDataItems(next.data));
	if ('nodes' in next) setKey('nodes', sanitizeDataItems(next.nodes));
	if ('links' in next) setKey('links', sanitizeDataItems(next.links));
	if ('edges' in next) setKey('edges', sanitizeDataItems(next.edges));
	if ('markPoint' in next) setKey('markPoint', sanitizeMark(next.markPoint));
	if ('markLine' in next) setKey('markLine', sanitizeMark(next.markLine));
	if ('markArea' in next) setKey('markArea', sanitizeMark(next.markArea));

	return next as T;
}

const COMPONENT_TOOLTIP_KEYS = [
	'legend',
	'grid',
	'xAxis',
	'yAxis',
	'polar',
	'radiusAxis',
	'angleAxis',
	'radar',
	'dataZoom',
	'visualMap',
	'timeline',
	'calendar',
	'singleAxis',
	'parallel'
] as const;

// Returns the input reference when unchanged so downstream equality checks stay cheap.
export function sanitizeEchartsOptions<T extends Record<string, unknown>>(options: T): T {
	if (!isPlainRecord(options)) return options;
	let next: Record<string, unknown> = sanitizeLinks(options);
	const setKey = (key: string, value: unknown) => {
		if (value !== next[key]) {
			if (next === options) next = { ...options };
			next[key] = value;
		}
	};

	if ('tooltip' in next) setKey('tooltip', sanitizeTooltipValue(next.tooltip));
	if ('title' in next) setKey('title', mapOneOrMany(next.title, sanitizeLinks));
	if ('toolbox' in next) setKey('toolbox', sanitizeToolbox(next.toolbox));
	if ('graphic' in next) setKey('graphic', sanitizeGraphic(next.graphic));

	for (const key of COMPONENT_TOOLTIP_KEYS) {
		if (key in next) {
			setKey(
				key,
				mapOneOrMany(next[key], (comp) => {
					let updated = sanitizeLinks(comp);
					if ('tooltip' in updated) {
						const cleanTooltip = sanitizeTooltipValue(updated.tooltip);
						if (cleanTooltip !== updated.tooltip) {
							updated = { ...(updated === comp ? comp : updated), tooltip: cleanTooltip };
						}
					}
					if (key === 'legend' && 'data' in updated) {
						const cleanData = sanitizeDataItems(updated.data);
						if (cleanData !== updated.data) {
							updated = { ...(updated === comp ? comp : updated), data: cleanData };
						}
					}
					return updated;
				})
			);
		}
	}

	if ('series' in next) {
		setKey('series', mapOneOrMany(next.series, sanitizeEchartsSeriesOption));
	}

	if (Array.isArray(next.options)) {
		let changed = false;
		const cleanSubOptions = next.options.map((sub) => {
			if (!isPlainRecord(sub)) return sub;
			const updated = sanitizeEchartsOptions(sub);
			if (updated !== sub) changed = true;
			return updated;
		});
		if (changed) setKey('options', cleanSubOptions);
	}
	if (isPlainRecord(next.baseOption)) {
		setKey('baseOption', sanitizeEchartsOptions(next.baseOption));
	}
	if (Array.isArray(next.media)) {
		let changed = false;
		const cleanMedia = next.media.map((entry) => {
			if (!isPlainRecord(entry) || !isPlainRecord(entry.option)) return entry;
			const updatedOption = sanitizeEchartsOptions(entry.option);
			if (updatedOption === entry.option) return entry;
			changed = true;
			return { ...entry, option: updatedOption };
		});
		if (changed) setKey('media', cleanMedia);
	}

	return next as T;
}

/**
 * Deep-merge the author's raw ECharts escape hatches over a chart's
 * computed options. `echarts_series_options` merges into every entry of
 * the `series` array first; then `echarts_options` merges over the whole
 * config, so a raw override always wins last (matching the combo-chart
 * merge order). Returns a fresh object — inputs are not mutated.
 */
export function mergeEchartsOptions(
	baseOptions: EChartsOption,
	overrides: {
		echarts_options?: Record<string, unknown>;
		echarts_series_options?: Record<string, unknown>;
	}
): EChartsOption {
	const seriesOverrides = overrides.echarts_series_options
		? sanitizeEchartsSeriesOption(overrides.echarts_series_options)
		: undefined;
	const optionOverrides = overrides.echarts_options
		? sanitizeEchartsOptions(overrides.echarts_options)
		: undefined;
	const withSeries =
		seriesOverrides && Array.isArray(baseOptions.series)
			? {
					...baseOptions,
					series: baseOptions.series.map((s) => merge({}, s, seriesOverrides))
				}
			: baseOptions;

	return sanitizeEchartsOptions(
		merge({}, withSeries, optionOverrides ?? {}) as Record<string, unknown>
	) as EChartsOption;
}
