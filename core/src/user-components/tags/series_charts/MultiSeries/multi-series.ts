import isString from 'lodash/isString';

/** The `y` / `y2` values a `*_chart` renders one series child for, in render order. */
export function multiSeriesYs(props: { y?: unknown; y2?: unknown }): {
	y1: string[];
	y2: string[];
} {
	return {
		y1: Array.isArray(props.y) ? props.y.filter(isString) : [props.y as string],
		y2: Array.isArray(props.y2) ? props.y2.filter(isString) : props.y2 ? [props.y2 as string] : []
	};
}
