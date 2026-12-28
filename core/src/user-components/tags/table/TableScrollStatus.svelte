<script lang="ts">
	import ArrowUpToLine from 'lucide-svelte/icons/arrow-up-to-line';
	import { getLocaleContext } from '../../../locale/locale.context.svelte';
	import TablePaginationButton from './TablePaginationButton.svelte';

	type Props = {
		/** First and last row in view, counted from 1. */
		first: number;
		last: number;
		/** Undefined while it isn't known. */
		total: number | undefined;
		/** Rows that can be scrolled to, when a table has more than a browser can. */
		limit: number;
		scrolled: boolean;
		failed: boolean;
		onBackToTop: () => void;
		onRetry: () => void;
	};

	const { first, last, total, limit, scrolled, failed, onBackToTop, onRetry }: Props = $props();

	const localeContext = getLocaleContext();
	const { t } = localeContext;
	const count = (value: number) => localeContext.formatValue(value, 'num0');
	const range = $derived({ start: count(first), end: count(last) });
</script>

<div class="text-muted-foreground flex min-h-6 items-center gap-1 pl-1 text-xs">
	<span>
		{total === undefined
			? t('table.rows_range_unbounded', range)
			: t('table.rows_range', { ...range, total: count(total) })}
	</span>
	{#if total !== undefined && limit < total}
		<span>· {t('table.rows_limited', { shown: count(limit), total: count(total) })}</span>
	{/if}
	{#if scrolled}
		<TablePaginationButton
			label={t('table.back_to_top')}
			Icon={ArrowUpToLine}
			onclick={onBackToTop}
		/>
	{/if}
	{#if failed}
		<span role="alert">
			{t('table.rows_failed')}
			<button type="button" class="text-foreground underline" onclick={onRetry}>
				{t('table.retry')}
			</button>
		</span>
	{/if}
</div>
