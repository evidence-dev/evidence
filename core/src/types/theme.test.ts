import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { dropRejectedValues, parseThemeFileOverrides } from './theme';
import { DEFAULT_THEME } from '../constants/default-theme';

const pair = { light: '#123456', dark: '#654321' };

const FULL_THEME = {
	...structuredClone(DEFAULT_THEME),
	sidebarFontSize: '13px',
	colors: {
		...structuredClone(DEFAULT_THEME.colors),
		inputSurface: pair,
		sidebarBackground: pair
	},
	chart: {
		...structuredClone(DEFAULT_THEME.chart),
		gridlineColor: pair,
		axisLabelColor: pair,
		baselineColor: pair,
		fontFamily: 'mono',
		barRadius: 4,
		smooth: true,
		areaGradient: true
	},
	table: {
		barColor: pair,
		subtotalBackground: pair,
		totalBackground: pair,
		rowBorderColor: pair,
		hoverColor: pair,
		linkColor: pair,
		pivotBackground: pair,
		rowLines: true,
		rowShading: true
	}
};

function leafPaths(node: unknown, path: (string | number)[] = []): (string | number)[][] {
	if (Array.isArray(node)) return [path, [...path, 0]];
	if (node && typeof node === 'object') {
		return [
			...(path.length ? [path] : []),
			...Object.entries(node).flatMap(([k, v]) => leafPaths(v, [...path, k]))
		];
	}
	return [path];
}

function setPath(root: Record<string, unknown>, path: (string | number)[], value: unknown) {
	let node = root as Record<string | number, unknown>;
	for (const key of path.slice(0, -1)) node = node[key] as Record<string | number, unknown>;
	node[path[path.length - 1]] = value;
}

function stringLeaves(node: unknown): string[] {
	if (typeof node === 'string') return [node];
	if (node && typeof node === 'object') return Object.values(node).flatMap(stringLeaves);
	return [];
}

const HOSTILE = [
	'1px}</style><p id=evi3382-marker>x</p><style>',
	';} body{background:url(https://example.com/x)}',
	'#fff',
	'red',
	13,
	-1,
	true,
	null,
	[],
	['#ffffff', '</style>'],
	{ light: '</style>', dark: 7 }
];

const SAFE_VALUE =
	/^(#[0-9a-fA-F]{6}|\d*\.?\d+(px|rem|em)|sans-serif|serif|mono|flat|subtle|elevated|flush|compact|default|comfortable)$/;

describe('parseThemeFileOverrides', () => {
	it('keeps valid colors.base when palette, scale, sizes and fonts are invalid', () => {
		const { overrides, issues } = parseThemeFileOverrides({
			colors: {
				base: { light: '#fafafa', dark: '#0b1020' },
				card: { light: '#fff</style>', dark: '#101010' }
			},
			colorPalettes: { default: { light: ['#111111', 'not-a-colour', '#333333'] } },
			colorScales: { default: { dark: ['#000000', '</style>'] } },
			sidebarFontSize: 13,
			fonts: { heading: 'Comic Sans', body: 'serif' }
		});

		expect(issues.length).toBeGreaterThan(0);
		expect(JSON.parse(JSON.stringify(overrides))).toEqual({
			colors: { base: { light: '#fafafa', dark: '#0b1020' }, card: { dark: '#101010' } },
			colorPalettes: {},
			colorScales: {},
			fonts: { body: 'serif' }
		});
	});

	it('never voids the whole file, whatever single value is invalid', () => {
		const paths = leafPaths(FULL_THEME);
		expect(paths.length).toBeGreaterThan(60);

		for (const path of paths) {
			for (const value of HOSTILE) {
				const theme = structuredClone(FULL_THEME) as Record<string, unknown>;
				setPath(theme, path, structuredClone(value));
				const { overrides } = parseThemeFileOverrides(theme);
				const at = `${path.join('.')} = ${JSON.stringify(value)}`;

				expect(overrides, at).not.toBeNull();
				expect(overrides?.baseFontSize ?? undefined, at).toBe(
					path[0] === 'baseFontSize' ? undefined : '16px'
				);
				if (!(path[0] === 'colors' && (path.length === 1 || path[1] === 'base'))) {
					expect(overrides?.colors?.base, at).toEqual(DEFAULT_THEME.colors.base);
				}
				for (const leaf of stringLeaves(overrides)) expect(leaf, at).toMatch(SAFE_VALUE);
			}
		}
	});

	it('returns null only when the file is not a theme object', () => {
		for (const raw of [['#ffffff'], '</style>', 42, true, () => 1]) {
			expect(parseThemeFileOverrides(raw).overrides, String(raw)).toBeNull();
		}
		expect(parseThemeFileOverrides(undefined).overrides).toEqual({});
		expect(parseThemeFileOverrides(null).overrides).toEqual({});
	});
});

describe('dropRejectedValues', () => {
	// No `.catch`, so every bad value reaches the pruning loop.
	const hex = z.string().regex(/^#[0-9a-f]{6}$/);
	const strict = z.object({
		base: z.object({ light: hex.optional(), dark: hex.optional() }).optional(),
		palette: z.array(hex).optional(),
		nested: z.object({ scale: z.object({ light: z.array(hex) }) }).optional()
	});

	it('drops a list with a bad entry instead of voiding valid siblings', () => {
		const { data, issues } = dropRejectedValues(strict, {
			base: { light: '#ffffff', dark: '</style>' },
			palette: ['#111111', 'not-a-colour'],
			nested: { scale: { light: ['#000000', 7] } }
		});
		expect(issues).toHaveLength(3);
		expect(data).toEqual({ base: { light: '#ffffff' } });
	});

	it('climbs to the parent while the value left behind is still rejected', () => {
		const { data } = dropRejectedValues(strict, {
			base: { light: '#ffffff' },
			nested: { scale: { light: 'not-a-list' } }
		});
		expect(data).toEqual({ base: { light: '#ffffff' } });
	});

	it('drops only the rejected top-level key when pruning runs out of rounds', () => {
		// Required twelve levels down, so climbing one level a round never reaches the top in time.
		const keys = 'abcdefghijkl'.split('');
		const deep = keys.reduceRight<z.ZodType>((inner, key) => z.object({ [key]: inner }), hex);
		const nest = (leaf: unknown) => keys.reduceRight((inner, key) => ({ [key]: inner }), leaf);
		const schema = z.object({
			deep: deep.optional(),
			other: deep.optional(),
			keep: hex.optional(),
			palette: z.array(hex).optional()
		});
		const { data } = dropRejectedValues(schema, {
			deep: nest('</style>'),
			other: nest('#222222'),
			keep: '#111111',
			palette: ['#333333']
		});
		expect(data).toEqual({ other: nest('#222222'), keep: '#111111', palette: ['#333333'] });
	});
});
