<script lang="ts">
	import { VariableProcessor } from '../../../filter-variables/VariableProcessor';
	import { getPageFiltersContext } from '../../../page-filters-context';
	import { getInlineQueriesContext } from '../../common/inline-queries';
	import { createResolvers } from '../../common/use-variable-processing';
	import type { UserComponentProps } from '../../types';
	import { getRepeatContext } from '../repeat/repeat-context';
	import { createHighlighter, parseRecord, type JsonValue } from './json-record';
	import { schema } from './schema';

	let props: UserComponentProps<typeof schema> = $props();
	const pageFilters = getPageFiltersContext();
	const repeatFilters = getRepeatContext()?.filters;
	const inlineQueries = getInlineQueriesContext();
	const variableProcessor = $derived.by(() => {
		const filters = [repeatFilters, pageFilters].filter(
			(context): context is NonNullable<typeof context> => context !== undefined
		);
		if (filters.length === 0 || !inlineQueries) return null;
		return new VariableProcessor(filters, inlineQueries);
	});
	const { resolveText } = $derived(createResolvers(variableProcessor));
	const raw = $derived(resolveText(props.value));
	const record = $derived(parseRecord(raw));
	const highlight = $derived(
		createHighlighter(props.highlights.filter((value): value is string => typeof value === 'string'))
	);
</script>

{#snippet node(value: JsonValue, depth: number)}
	{#if value !== null && typeof value === 'object'}
		<details open={depth === 0}>
			<summary class="text-muted-foreground cursor-pointer">
				{Array.isArray(value) ? '[' + value.length + ']' : '{' + Object.keys(value).length + '}'}
			</summary>
			<dl class="border-border ms-1.5 mt-1 space-y-1 border-s ps-3">
				{#each Object.entries(value) as [key, child] (key)}
					<div>
						<dt class="font-semibold [overflow-wrap:anywhere]">{key}</dt>
						<dd class="ms-2">{@render node(child, depth + 1)}</dd>
					</div>
				{/each}
			</dl>
		</details>
	{:else if typeof value === 'string'}
		<span class="whitespace-pre-wrap [overflow-wrap:anywhere]">{#each highlight(value) as part}{#if part.highlighted}<mark class="rounded-sm bg-amber-200 px-0.5 text-amber-950 dark:bg-amber-900 dark:text-amber-100">{part.text}</mark>{:else}{part.text}{/if}{/each}</span>
	{:else}
		<span>{JSON.stringify(value)}</span>
	{/if}
{/snippet}

<div class="border-border space-y-3 rounded-md border p-3 text-sm">
	{#if record !== undefined}
		<div class="font-mono">
			{@render node(record, 0)}
		</div>
	{:else}
		<p>Unable to parse JSON.</p>
	{/if}
	<details>
		<summary class="text-muted-foreground cursor-pointer">Raw JSON</summary>
		<pre class="bg-muted mt-2 rounded-sm p-2 font-mono whitespace-pre-wrap [overflow-wrap:anywhere]">{raw}</pre>
	</details>
</div>
