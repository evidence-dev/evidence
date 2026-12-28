<script lang="ts">
	import Info from '../info/Info.svelte';
	import { getHeaderDisplayTitle } from './table-cell-display';
	import type { HeaderCell, ColumnMetaItem } from '../../common/pivot-utils';
	import { getLocaleContext } from '../../../locale/locale.context.svelte';

	interface Props {
		headerLevels: HeaderCell[][];
		columnMeta: ColumnMetaItem[];
		columns: string[];
		config: {
			dimensions: string[];
			pivots: string[];
			measures: string[];
			measuresFirst: boolean;
			subtotals: boolean;
		};
		measures_first: boolean;
		wrap_titles: boolean;
		format_titles: boolean;
		link?: string;
		shouldHideLinkColumn: boolean;
		// Sorting props - unified interface
		currentSort: { column: string; direction: 'asc' | 'desc' } | null;
		onHeaderClick: (columnId: string) => void;
		// Frozen columns props
		freeze_columns?: number;
		frozenColumnOffsets?: number[];
		/** Keep the whole header, every level of it, in view while the rows scroll under it. */
		sticky?: boolean;
		/** Rows have scrolled under the header. */
		raised?: boolean;
		/** Text of each column's widest cells, which holds the column at its final width. */
		widestText?: Map<string, { text: string; class: string; before: string }[]>;
	}

	const props: Props = $props();
	const { t } = getLocaleContext();

	// A frozen header draws its line over the first row's, so there is one line and not two
	const bottomLine = $derived(
		props.sticky
			? ' relative after:bg-foreground/40 after:absolute after:inset-x-0 after:-bottom-px after:h-px after:content-[""]'
			: ' border-b border-foreground/40 dark:border-foreground/40'
	);

	type PlacedCell = {
		cell: HeaderCell;
		/** Index of the first column the cell covers. */
		column: number;
		colspan: number;
		isFrozen: boolean;
		/** Part of a group cut in two by the last frozen column; the label stays with the frozen part. */
		part?: 'frozen' | 'rest';
	};

	/** Every level is frozen, or the labels of other column groups would slide over frozen columns. */
	const placedLevels: PlacedCell[][] = $derived(
		props.headerLevels.map((level) => {
			const frozenColumns = props.freeze_columns ?? 0;
			let column = 0;
			return level.flatMap((cell): PlacedCell[] => {
				const start = column;
				const colspan = cell.colspan ?? 1;
				column += colspan;
				const frozen = Math.min(Math.max(frozenColumns - start, 0), colspan);
				if (frozen === 0 || frozen === colspan) {
					return [{ cell, column: start, colspan, isFrozen: frozen > 0 }];
				}
				return [
					{ cell, column: start, colspan: frozen, isFrozen: true, part: 'frozen' },
					{
						cell,
						column: start + frozen,
						colspan: colspan - frozen,
						isFrozen: false,
						part: 'rest'
					}
				];
			});
		})
	);

	// Get the left offset for a frozen column
	function getFrozenColumnLeft(columnIndex: number): number {
		return props.frozenColumnOffsets?.[columnIndex] ?? 0;
	}
</script>

<thead
	class={props.sticky
		? [
				'sticky top-0 z-60 transition-shadow',
				props.raised && 'shadow-[0_4px_6px_-4px_rgb(0_0_0/0.25)]'
			]
		: undefined}
>
	{#each placedLevels as level, levelIndex}
		{@const isBottomLevel = levelIndex === props.headerLevels.length - 1}
		<tr>
			{#each level as { cell, column, colspan, isFrozen, part }, filteredHeaderIndex}
				{@const effectiveAlign = cell.align}
				{@const displayTitle = getHeaderDisplayTitle(
					cell,
					props.columnMeta,
					props.columns,
					props.format_titles,
					t
				)}
				{@const _columnKey = props.columns[cell.startIndex]}
				{@const isLinkColumn = props.columns[cell.startIndex] === props.link}
				{@const alignClass =
					effectiveAlign === 'right'
						? 'text-right'
						: effectiveAlign === 'center'
							? 'text-center'
							: 'text-left'}
				{@const bottomBorder = isBottomLevel ? bottomLine : ''}
				{@const isColumnGroupHeader = cell.headerType === 'column_group'}
				{@const frozenLeft = isFrozen ? getFrozenColumnLeft(column) : 0}
				{@const frozenZIndex = isFrozen ? 15 + ((props.freeze_columns ?? 0) - column) : 2}
				{@const isLastFrozenColumn = isFrozen && column + colspan === props.freeze_columns}
				{@const groupLine = [
					'after:bg-foreground/40 text-center after:absolute after:bottom-[0px] after:h-px after:content-[""]',
					part === 'frozen' ? 'after:right-0' : 'after:right-[1px]',
					part === 'rest' ? 'after:left-0' : 'after:left-1'
				].join(' ')}
				<th
					class="{props.wrap_titles
						? ''
						: 'whitespace-nowrap'} text-foreground bg-background relative {props.sticky && !isFrozen
						? ''
						: 'sticky'} {props.sticky ? '' : 'top-0'} py-1 font-medium
						{isBottomLevel ? 'cursor-pointer' : ''} 
						{isFrozen ? 'left-0' : ''}
						{levelIndex < props.headerLevels.length - 1
						? 'px-3'
						: filteredHeaderIndex === 0
							? 'pr-3 pl-1'
							: 'pr-3 pl-1.5'}
						{cell.render_type === 'column_total' || cell.render_type === 'column_subtotal'
						? 'bg-(--theme-table-pivot-bg) font-semibold dark:border-t-(--theme-table-row-border) dark:border-r-(--theme-table-row-border)'
						: ''}
						{isColumnGroupHeader && displayTitle
						? `${groupLine} font-semibold`
						: levelIndex < props.headerLevels.length - 1 && displayTitle
							? groupLine
							: alignClass + bottomBorder}
						{isLinkColumn && props.shouldHideLinkColumn ? 'hidden' : ''}"
					style="{isFrozen
						? `left: ${frozenLeft}px; z-index: ${frozenZIndex};`
						: 'z-index: 2;'}{isLastFrozenColumn
						? ' box-shadow: 2px 0 4px -2px rgba(0, 0, 0, 0.15);'
						: ''}"
					onclick={isBottomLevel
						? () => props.onHeaderClick(props.columns[cell.startIndex])
						: undefined}
					{colspan}
				>
					{#if part !== 'rest'}
						<span class="inline-flex items-end gap-1">
							{displayTitle}
							{#if cell.info}
								<Info text={cell.info} link={cell.info_link} link_title={cell.info_link_title} />
							{/if}
						</span>
					{/if}
					{#if isBottomLevel}
						<span
							class="text-muted-foreground absolute right-1 bottom-1 w-2 text-center font-normal"
						>
							{#if props.currentSort && props.currentSort.column === props.columns[cell.startIndex]}
								{props.currentSort.direction === 'asc' ? '↑' : '↓'}
							{/if}
						</span>
						{#each props.widestText?.get(props.columns[cell.startIndex]) ?? [] as widest}
							<span
								class={['invisible block h-0 overflow-hidden', widest.class]}
								style:padding-left={widest.before && `calc(${widest.before})`}
								aria-hidden="true"
							>
								{widest.text}
							</span>
						{/each}
					{/if}
				</th>
			{/each}
			<!-- Add header for chevron column when table has row links -->
			{#if props.link}
				{@const chevronBottomBorder = isBottomLevel ? bottomLine : ''}
				<th
					class="{props.wrap_titles
						? ''
						: 'whitespace-nowrap'} text-foreground bg-background {props.sticky
						? ''
						: 'sticky top-0 z-2'} w-8 py-1 pr-1.5 pl-2 text-center font-medium{chevronBottomBorder}"
				>
					<!-- Empty header for chevron column -->
				</th>
			{/if}
		</tr>
	{/each}
</thead>
