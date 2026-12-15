import { z } from 'zod';

const ISO_639_1 = [
	'aa',
	'ab',
	'ae',
	'af',
	'ak',
	'am',
	'an',
	'ar',
	'as',
	'av',
	'ay',
	'az',
	'ba',
	'be',
	'bg',
	'bh',
	'bi',
	'bm',
	'bn',
	'bo',
	'br',
	'bs',
	'ca',
	'ce',
	'ch',
	'co',
	'cr',
	'cs',
	'cu',
	'cv',
	'cy',
	'da',
	'de',
	'dv',
	'dz',
	'ee',
	'el',
	'en',
	'eo',
	'es',
	'et',
	'eu',
	'fa',
	'ff',
	'fi',
	'fj',
	'fo',
	'fr',
	'fy',
	'ga',
	'gd',
	'gl',
	'gn',
	'gu',
	'gv',
	'ha',
	'he',
	'hi',
	'ho',
	'hr',
	'ht',
	'hu',
	'hy',
	'hz',
	'ia',
	'id',
	'ie',
	'ig',
	'ii',
	'ik',
	'io',
	'is',
	'it',
	'iu',
	'ja',
	'jv',
	'ka',
	'kg',
	'ki',
	'kj',
	'kk',
	'kl',
	'km',
	'kn',
	'ko',
	'kr',
	'ks',
	'ku',
	'kv',
	'kw',
	'ky',
	'la',
	'lb',
	'lg',
	'li',
	'ln',
	'lo',
	'lt',
	'lu',
	'lv',
	'mg',
	'mh',
	'mi',
	'mk',
	'ml',
	'mn',
	'mr',
	'ms',
	'mt',
	'my',
	'na',
	'nb',
	'nd',
	'ne',
	'ng',
	'nl',
	'nn',
	'no',
	'nr',
	'nv',
	'ny',
	'oc',
	'oj',
	'om',
	'or',
	'os',
	'pa',
	'pi',
	'pl',
	'ps',
	'pt',
	'qu',
	'rm',
	'rn',
	'ro',
	'ru',
	'rw',
	'sa',
	'sc',
	'sd',
	'se',
	'sg',
	'si',
	'sk',
	'sl',
	'sm',
	'sn',
	'so',
	'sq',
	'sr',
	'ss',
	'st',
	'su',
	'sv',
	'sw',
	'ta',
	'te',
	'tg',
	'th',
	'ti',
	'tk',
	'tl',
	'tn',
	'to',
	'tr',
	'ts',
	'tt',
	'tw',
	'ty',
	'ug',
	'uk',
	'ur',
	'uz',
	've',
	'vi',
	'vo',
	'wa',
	'wo',
	'xh',
	'yi',
	'yo',
	'za',
	'zh',
	'zu'
] as const;

export { ISO_639_1 };

export const languageCodeSchema = z.enum(ISO_639_1, {
	error: (issue) => {
		if (issue.code === 'invalid_value') {
			return 'is not a valid language code (use ISO 639-1 codes https://en.wikipedia.org/wiki/List_of_ISO_639_language_codes)';
		}
		return issue.message ?? 'invalid';
	}
});

type TranslationPrimitiveValue_Input = string | number | boolean;
type TranslationValue_Input =
	| TranslationPrimitiveValue_Input
	| { [key: string]: TranslationValue_Input };

type TranslationValue = string | { [key: string]: TranslationValue };
const translationValueSchema: z.ZodType<TranslationValue, TranslationValue_Input> = z.lazy(() =>
	z.union([
		z.union([z.string(), z.number(), z.boolean()]).transform((val) => val.toString()),
		z.record(z.string(), translationValueSchema)
	])
);

export const translationMapSchema = z.record(z.string(), translationValueSchema);
// Zod v4 reports unknown keys of an enum-keyed record as a generic
// `Unrecognized key "…"` issue, dropping the language-code error above. Validate
// keys explicitly so users keep the per-key ISO 639-1 message from Zod v3.
export const translationsYamlSchema = z
	.record(z.string(), translationMapSchema)
	.superRefine((value, ctx) => {
		for (const key of Object.keys(value)) {
			const result = languageCodeSchema.safeParse(key);
			if (!result.success) {
				ctx.addIssue({ code: 'custom', path: [key], message: result.error.issues[0].message });
			}
		}
	});

export type TranslationMap = z.infer<typeof translationMapSchema>;
// Map of language codes to their translation maps: { en: { greeting: "Hello" }, es: { greeting: "Hola" } }
export type TranslationsMap = Record<string, TranslationMap>;
