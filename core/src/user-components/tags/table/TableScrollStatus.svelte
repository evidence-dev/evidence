<script lang="ts">
	import ArrowUpToLine from 'lucide-svelte/icons/arrow-up-to-line';
	import { getLocaleContext } from '../../../locale/locale.context.svelte';
	import TablePaginationButton from './TablePaginationButton.svelte';

	type Props = {
		/** First and last row in view, counted from 1. */
		first: number;
		last: number;
		total: number;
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
</script>

<div class="text-muted-foreground flex min-h-6 items-center gap-1 pl-1 text-xs">
	<span
		>{t('table.rows_range', { start: count(first), end: count(last), total: count(total) })}</span
	>
	{#if limit < total}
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
