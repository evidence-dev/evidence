import { dateBucketEnd, dateBucketStartBefore } from './date-bucket';
import {
	compareScalars,
	normalizeCrossFilterScalar,
	type CrossFilterGrain,
	type CrossFilterRange
} from './cross-filter-values';

export type AxisSpan = {
	from: unknown;
	to: unknown;
	exclusiveEnd?: boolean;
	bucket?: CrossFilterGrain;
};

/** Span covering a set of marks; growing a brush stays two bounds in the URL rather than a list of marks. */
export function axisSpanOf(
	raws: readonly unknown[],
	grain: CrossFilterGrain | undefined
): AxisSpan | undefined {
	const ordered = raws
		.map((raw) => ({ raw, scalar: normalizeCrossFilterScalar(raw) }))
		.filter(
			(m): m is { raw: unknown; scalar: string | number } =>
				typeof m.scalar === 'string' || typeof m.scalar === 'number'
		)
		.sort((a, b) => compareScalars(a.scalar, b.scalar));
	const first = ordered[0];
	const last = ordered[ordered.length - 1];
	if (!first || !last) return undefined;

	const bucketEnd = grain ? dateBucketEnd(last.raw, grain) : undefined;
	return bucketEnd !== undefined && grain
		? { from: first.raw, to: bucketEnd, exclusiveEnd: true, bucket: grain }
		: { from: first.raw, to: last.raw };
}

// Marks are drawn centred on bucket starts, so a bucketed window shifts back half a bucket to bracket them.
export function rangeWindowBounds(
	range: CrossFilterRange,
	grain: CrossFilterGrain | undefined,
	toAxis: (value: unknown) => number | undefined
): [number, number] | undefined {
	const lo = toAxis(range.from);
	const hi = toAxis(range.to);
	if (lo === undefined || hi === undefined) return undefined;
	if (!range.exclusiveEnd || !grain) return [lo, hi];
	const firstEnd = toAxis(dateBucketEnd(range.from, grain));
	const lastStart = toAxis(dateBucketStartBefore(range.to, grain));
	if (firstEnd === undefined || lastStart === undefined) return [lo, hi];
	return [lo - (firstEnd - lo) / 2, hi - (hi - lastStart) / 2];
}
