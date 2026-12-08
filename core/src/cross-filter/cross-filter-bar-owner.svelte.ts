// Several Renderers can share one filters context (editor panes, partials); only one pill may show per context.
type Claim = { token: symbol; priority: number; scope: unknown };

let claims: Claim[] = $state([]);

export function claimCrossFilterBar(token: symbol, priority = 0, scope?: unknown): () => void {
	claims = [...claims, { token, priority, scope }];
	return () => {
		claims = claims.filter((claim) => claim.token !== token);
	};
}

export function ownsCrossFilterBar(token: symbol): boolean {
	const own = claims.find((claim) => claim.token === token);
	if (!own) return false;
	let best: Claim | undefined;
	for (const claim of claims) {
		if (claim.scope !== own.scope) continue;
		if (!best || claim.priority > best.priority) best = claim;
	}
	return best?.token === token;
}
