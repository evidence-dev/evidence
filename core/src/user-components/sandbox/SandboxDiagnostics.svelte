<script lang="ts">
	import TriangleAlert from 'lucide-svelte/icons/triangle-alert';
	import type { ComponentErrorSource } from '../sandbox-runtime-errors-context.svelte';
	import { dev } from '../../shims/env';

	type Props = {
		source: ComponentErrorSource | undefined;
		/** The renderer's surface; `undefined` is the CLI, where only the dev server shows diagnostics. */
		surface: 'edit' | 'preview' | 'published' | undefined;
	};

	const { source, surface }: Props = $props();

	// Authoring surfaces only: the editor, its working preview and the CLI dev server. A reader never sees this.
	const authoring = $derived(
		surface === 'edit' || surface === 'preview' || (surface === undefined && dev)
	);

	// One line per distinct message: a warning repeated per render is still one thing to fix.
	const messages = $derived.by(() => {
		const seen = new Map<string, 'error' | 'warn'>();
		for (const entry of source?.entries ?? []) {
			if (!seen.has(entry.message) || entry.level === 'error') seen.set(entry.message, entry.level);
		}
		return [...seen].map(([message, level]) => ({ message, level }));
	});

	let expanded = $state(false);
</script>

{#if authoring && messages.length > 0}
	<div
		class="mt-1 rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-[11px] leading-tight text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
		data-sandbox-diagnostics={messages.length}
		role="status"
	>
		<button
			type="button"
			class="flex w-full items-start gap-2 text-left"
			aria-expanded={expanded}
			onclick={() => (expanded = !expanded)}
		>
			<TriangleAlert class="mt-px h-3 w-3 shrink-0" />
			<span class="min-w-0 flex-1 {expanded ? '' : 'truncate'}">{messages[0].message}</span>
			{#if messages.length > 1}
				<span class="shrink-0 font-medium"
					>{expanded ? 'less' : `+${messages.length - 1} more`}</span
				>
			{/if}
		</button>
		{#if expanded && messages.length > 1}
			<ul class="mt-1.5 space-y-1 pl-5">
				{#each messages.slice(1) as { message } (message)}
					<li>{message}</li>
				{/each}
			</ul>
		{/if}
	</div>
{/if}
