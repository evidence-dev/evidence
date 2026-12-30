/** Returns the previous value while the new one is equal, so nothing downstream redraws. */
export function keepUnlessChanged<T>(compute: () => T): () => T {
	let previous: { value: T; key: string } | undefined;
	return () => {
		const value = compute();
		const key = JSON.stringify(value);
		if (previous?.key !== key) previous = { value, key };
		return previous.value;
	};
}
