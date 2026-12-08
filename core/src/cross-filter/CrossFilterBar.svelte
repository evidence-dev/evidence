<script lang="ts">
	import { onMount, tick } from 'svelte';
	import X from 'lucide-svelte/icons/x';
	import Filter from 'lucide-svelte/icons/filter';
	import { browser } from '../shims/env';
	import { getPageFiltersContext } from '../page-filters-context';
	import { getPrintModeContext } from '../print-mode.context';
	import { selectionKey } from './cross-filter-values';
	import { activeCrossFilters, appliedCrossFilterChips, describeChip } from './cross-filter-chips';
	import { claimCrossFilterBar, ownsCrossFilterBar } from './cross-filter-bar-owner.svelte';

	type Props = {
		/** `inline` is for a host that positions the pill itself (Studio's chat bar); it wins over the floating one. */
		placement?: 'floating' | 'inline';
	};
	let { placement = 'floating' }: Props = $props();

	let pageFilters: ReturnType<typeof getPageFiltersContext> | undefined;
	try {
		pageFilters = getPageFiltersContext();
	} catch {
		pageFilters = undefined;
	}
	const printing = getPrintModeContext();

	const token = Symbol('cross-filter-bar');
	onMount(() => claimCrossFilterBar(token, placement === 'inline' ? 1 : 0, pageFilters));
	const owns = $derived(browser && ownsCrossFilterBar(token));

	const crossFilters = $derived(activeCrossFilters(pageFilters));

	const MAX_CHIP_VALUES = 3;
	const chips = $derived(
		appliedCrossFilterChips(crossFilters).map((chip) => ({
			...chip,
			label: describeChip(chip, { maxValues: MAX_CHIP_VALUES }),
			full: describeChip(chip)
		}))
	);
	const single = $derived(chips.length === 1 ? chips[0] : undefined);
	const summary = $derived(
		single ? describeChip(single, { maxValues: 2, overflow: 'count' }) : `${chips.length} filters`
	);

	function clearAll() {
		for (const filter of crossFilters) filter.clearAll();
	}

	// Escape clears the selection, as in Tableau/Power BI — unless the user is typing.
	function onKeydown(event: KeyboardEvent) {
		if (event.key !== 'Escape' || chips.length === 0 || event.defaultPrevented) return;
		const target = event.target as HTMLElement | null;
		if (
			target &&
			(target.closest('input, textarea, select, [contenteditable]') || target.isContentEditable)
		)
			return;
		if (pinned) {
			pinned = false;
			void keepFocusInPill();
			return;
		}
		clearAll();
		// The click that made the selection left focus on the source component
		// (chart surface, map canvas); a keypress would now paint its focus ring.
		const active = document.activeElement;
		if (active instanceof HTMLElement && active.closest('[data-user-component]')) active.blur();
	}

	// Hover reveals the list; a click pins it open (touch, keyboard). The pin
	// resets when the selection is cleared so the next one starts collapsed.
	// Only a mouse hovers: a tap also fires the emulated mouseenter, and the
	// matching mouseleave never comes, which would leave the list stuck open.
	let hovering = $state(false);
	let pinned = $state(false);
	let root = $state<HTMLElement | null>(null);
	const show = $derived(owns && !printing && chips.length > 0);
	let summaryEl = $state<HTMLElement | null>(null);
	let truncated = $state(false);
	// With one selection the pill already spells out in full, the list would only repeat it.
	const expandable = $derived(truncated || !(single && single.full === summary));
	const expanded = $derived(show && expandable && (hovering || pinned));
	$effect(() => {
		if (chips.length === 0) pinned = false;
	});
	$effect(() => {
		const el = summaryEl;
		if (!el) return;
		void summary; // the text can change without the clamped box changing size
		const measure = () => (truncated = el.scrollWidth > el.clientWidth + 1);
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		return () => observer.disconnect();
	});

	// A control that vanishes under the keyboard drops focus on <body>; bring it back to the pill.
	async function keepFocusInPill() {
		const hadFocus = root?.contains(document.activeElement);
		await tick();
		if (!hadFocus || !root || root.contains(document.activeElement)) return;
		root.querySelector<HTMLElement>('button')?.focus();
	}

	function onHover(event: PointerEvent, over: boolean) {
		if (event.pointerType === 'mouse') hovering = over;
	}

	function onPointerDownOutside(event: PointerEvent) {
		if (pinned && root && !root.contains(event.target as Node)) pinned = false;
	}
</script>

<svelte:window
	onkeydown={owns ? onKeydown : undefined}
	onpointerdown={owns ? onPointerDownOutside : undefined}
/>

{#snippet summaryText()}
	<Filter class="text-muted-foreground h-4 w-4 shrink-0" aria-hidden="true" />
	<span bind:this={summaryEl} class="max-w-[min(16rem,calc(100vw-8rem))] truncate font-medium">
		{summary}
	</span>
{/snippet}

{#snippet pill()}
	<div
		bind:this={root}
		class="pointer-events-auto relative text-sm"
		role="group"
		aria-label="Cross-filter selections"
		onpointerenter={(event) => onHover(event, true)}
		onpointerleave={(event) => onHover(event, false)}
	>
		<!-- Same height, radius and button size as the report chat bar so the two read as one row. -->
		<div
			class="bg-background/95 text-foreground flex items-center gap-2 rounded-full border py-1.5 pr-1.5 pl-3.5 shadow-lg backdrop-blur-md"
		>
			{#if expandable}
				<!-- The list follows its button in the DOM so Tab walks into it, as a disclosure should. -->
				<div class="contents">
					<button
						type="button"
						class="flex h-7 min-w-0 items-center gap-2 whitespace-nowrap"
						aria-expanded={expanded}
						aria-label={single
							? `Filtered by ${summary}, show details`
							: `${summary} applied, show details`}
						title={single?.full}
						onclick={() => (pinned = !pinned)}
					>
						{@render summaryText()}
					</button>
					{#if expanded}
						<div
							class={[
								'bg-background/95 text-foreground absolute bottom-full mb-2 flex w-max max-w-[min(28rem,calc(100vw-2rem))] flex-col gap-1 rounded-xl border p-2 text-xs shadow-lg backdrop-blur-md',
								placement === 'inline' ? 'left-0' : 'left-1/2 -translate-x-1/2'
							]}
						>
							{#each chips as chip (chip.filter.id + selectionKey(chip.selection.columns))}
								<div class="bg-muted flex items-center gap-2 rounded-md py-1 pr-1 pl-2">
									<span class="min-w-0 flex-1 break-words" title={chip.full}>{chip.label}</span>
									<button
										type="button"
										class="hover:bg-foreground/10 shrink-0 rounded-full p-0.5 transition-colors"
										aria-label={`Clear selection ${chip.label}`}
										onclick={() => {
											chip.filter.clearSelection(chip.selection.columns);
											void keepFocusInPill();
										}}
									>
										<X class="h-3 w-3" />
									</button>
								</div>
							{/each}
							{#if chips.length > 1}
								<button
									type="button"
									class="text-muted-foreground hover:text-foreground self-end px-2 py-0.5 underline-offset-2 hover:underline"
									onclick={clearAll}
								>
									Clear all
								</button>
							{/if}
						</div>
					{/if}
				</div>
			{:else}
				<span class="flex h-7 min-w-0 items-center gap-2 whitespace-nowrap" title={single?.full}>
					<span class="sr-only">Filtered by</span>
					{@render summaryText()}
				</span>
			{/if}
			<button
				type="button"
				class="text-muted-foreground hover:bg-muted hover:text-foreground inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
				aria-label="Clear all selections"
				onclick={clearAll}
			>
				<X class="h-4 w-4" />
			</button>
		</div>
	</div>
{/snippet}

{#if show}
	{#if placement === 'inline'}
		<div role="status" aria-live="polite">
			{@render pill()}
		</div>
	{:else}
		<!-- Sticky, not fixed, so it rests on the report's scroll region instead of
			 the viewport. The box is as tall as the pill: on a page shorter than the
			 viewport sticky never engages, and a zero-height box would leave the
			 pill over the last component's marks. -->
		<div
			class="pointer-events-none sticky bottom-4 z-40 h-11 print:hidden"
			role="status"
			aria-live="polite"
		>
			<div class="absolute inset-x-0 bottom-0 flex justify-center">
				{@render pill()}
			</div>
		</div>
	{/if}
{/if}
