<script lang="ts">
	import type { UserComponentProps } from '../../types';
	import type { DataPoint } from '../../types';
	import { schema } from './schema';
	import { getComponentWrapperContext } from '../../common/component-wrapper-context';
	import { type SQLProps } from '../../common/sql-options';

	import { getQueryInfoContext } from '../../../query-info-context.svelte';

	import {
		generatePivotData,
		sortPivotRows,
		prepareDataForDisplay,
		generateSimpleTable,
		generateSelectedColumnTable,
		GROUPED_DIM_MARKER,
		type ColumnMetaItem
	} from '../../common/pivot-utils';
	import ComponentTitle from '../../common/ComponentTitle.svelte';
	import PivotLimitWarning from '../../common/PivotLimitWarning.svelte';
	import { getLocaleContext } from '../../../locale/locale.context.svelte';
	import TablePagination from './TablePagination.svelte';
	import TableScrollStatus from './TableScrollStatus.svelte';
	import { RowWindow } from './row-window.svelte';
	import { ColumnWindow } from './column-window.svelte';
	import { planFrozenRows } from './table-frozen-rows';
	import { findWidestValues } from './table-widest-values';

	import { cn } from '../../../shadcn/utils';
	import type { SparklineColumnProps } from '../../common/build-sparklines';
	import ChevronRight from 'lucide-svelte/icons/chevron-right';
	import LoaderCircle from 'lucide-svelte/icons/loader-circle';
	import DeltaDisplay from '../delta/DeltaDisplay.svelte';
	import TableSearchInput from './TableSearchInput.svelte';
	import TableFullscreenButton from './TableFullscreenButton.svelte';
	import TableDownloadButton from './TableDownloadButton.svelte';
	import TableFullscreenModal from './TableFullscreenModal.svelte';
	import TableLoadingSkeleton from './TableLoadingSkeleton.svelte';
	import TableNoResults from './TableNoResults.svelte';
	import TableHeader from './TableHeader.svelte';
	import SparklineTableCell from './SparklineTableCell.svelte';
	import {
		calculateColorStyles,
		calculateColorStylesFromHex,
		calculateVizRanges,
		calculateFormatRanges,
		buildColorVizScale,
		createBarLayout,
		type ColorStylesResult
	} from './table-viz';
	import { getThemeContext } from '../../../theme/theme.context.svelte';
	import { getLogoUrl } from '../../../shims/logo-url';
	import GlobalComparisonTooltip from '../../common/comparison-tooltips/GlobalComparisonTooltip.svelte';
	import {
		type CollapsibleRow,
		getSubtotalGroupKey,
		initializeCollapsedGroups,
		isRowVisible,
		isEmptyDimCell,
		getIndentAmount,
		computeRowMetadata
	} from './table-collapsible';
	import { getCellEmphasis, getRowClasses, type CellEmphasis } from './table-styles';
	import {
		getCellHref,
		getColorVizBorders,
		getCellDisplayFormat,
		getDynamicFormat,
		hasColorViz as cellHasColorViz
	} from './table-cell-display';
	import { useComparisonTooltip } from '../../common/comparison-tooltips/useComparisonTooltip';
	import {
		ComparisonTooltip,
		setComparisonTooltipContext
	} from '../../common/comparison-tooltips/ComparisonTooltip.svelte';
	import { createRenderTask, waitForFonts } from '../../../readiness';
	import { tick, untrack, onDestroy } from 'svelte';
	import { getPrintModeContext } from '../../../print-mode.context';
	import { TableModel } from './TableModel.svelte';
	import { getModelContext } from '../../model-context.svelte';
	import { buildTableExcelExportHandler, buildTableExcelSheet } from './table-export';
	import type { ExcelSheet } from '../../../shims/excel/workbook';
	import type { ExcelFont } from '../../../shims/excel/font';
	import { resolveExcelPalette } from '../../../shims/excel/palette';
	import { browser } from '../../../shims/env';
	import { logger } from '../../../shims/logger';
	import { getPageSettingsContext } from '../../../page-settings.context';
	import { getRendererContext } from '../../Renderer/renderer-context';
	import {
		transformInternalLink,
		mergeCurrentSearchParams
	} from '../../common/transform-internal-link';
	import { page } from '$app/state';
	import { sanitizeHtmlCell } from './sanitize-html-cell';
	import {
		isMultiSelectEvent,
		releaseOnUnmount
	} from '../../../cross-filter/cross-filter-binding.svelte';
	const localeContext = getLocaleContext();
	const formatValue = $derived(localeContext.formatValue);

	// Define the props type
	type Props = UserComponentProps<typeof schema> & SQLProps;

	// Setup query infrastructure
	const { getComponentId, setError, setCustomExportHandler, setCrossFilter, getExportSelections } =
		getComponentWrapperContext();
	const componentId = $derived(getComponentId());
	const queryInfoContext = getQueryInfoContext();
	const printing = getPrintModeContext();
	const rendererContext = getRendererContext();

	const model = getModelContext({ expected: TableModel });
	setCrossFilter?.(model.crossFilter);
	model.printing = printing;
	releaseOnUnmount(model.crossFilter);
	const query = model.query;
	const projectSettings = $derived(model.projectSettings);

	const props: Props = $props();

	// === VARIABLE INTERPOLATION ===
	// Use interpolated props from model (handles variables automatically)
	const title = $derived(model.resolvedTitle);
	const subtitle = $derived(model.resolvedSubtitle);
	const info = $derived(model.resolvedInfo);
	const info_link = $derived(model.resolvedInfo_link);
	const info_link_title = $derived(model.resolvedInfo_link_title);
	const total_label = $derived(model.resolvedTotalLabel ?? localeContext.t('common.total'));

	const search = $derived(props.search);
	const page_size = $derived(model.pageSizeOverride ?? props.page_size);
	const measures_first = $derived(props.measures_first);
	const show_total_row = $derived(props.show_total_row);
	const show_subtotal_rows = $derived(props.show_subtotal_rows);
	const show_total_column = $derived(props.show_total_column);
	const show_subtotal_columns = $derived(props.show_subtotal_columns);
	const format_titles = $derived(props.format_titles);
	const wrap_titles = $derived(props.wrap_titles);
	const wrap = $derived(props.wrap);
	// Theme provides the default for these layout toggles when the table doesn't
	// set the attribute itself (mirrors how charts read chart.gridlines).
	const themeContext = getThemeContext();
	const row_shading = $derived(
		props.row_shading ?? themeContext.activeTheme.table?.rowShading ?? false
	);
	const row_lines = $derived(props.row_lines ?? themeContext.activeTheme.table?.rowLines ?? true);
	const link = $derived(props.link);
	const show_link_column = $derived(props.show_link_column);
	const freeze_columns = $derived(props.freeze_columns ?? 0);
	const repeat_values = $derived(props.repeat_values);

	// ==================== COLLAPSIBLE TABLE: Props ====================
	// See table-collapsible.ts for core logic (visibility, indentation, etc.)
	const collapsible = $derived(props.collapsible);
	// Default collapsed to true when collapsible is enabled
	const collapsed = $derived(props.collapsed ?? (collapsible ? true : false));
	// Force subtotal_position to 'top' when collapsible is enabled (required for collapse/expand to work)
	// Otherwise use user's setting or default to 'bottom'
	const subtotal_position = $derived(collapsible ? 'top' : (props.subtotal_position ?? 'bottom'));
	const total_position = $derived(props.total_position ?? 'bottom');
	const children = $derived(props.children);
	const infiniteScroll = $derived(model.infiniteScroll);
	const max_height = $derived(props.max_height ?? 480);
	/** Scrolling through more rows than are loaded at once: they arrive as they come into view. */
	const loadsInChunks = $derived(infiniteScroll && model.serverSidePaginated);

	// ==================== COLLAPSIBLE TABLE: State ====================
	// Track which groups the user has TOGGLED from the default state
	// - When collapsed=true (default collapsed): toggled groups are EXPANDED
	// - When collapsed=false (default expanded): toggled groups are COLLAPSED
	// This set persists across data changes, preserving user interactions
	let userToggledGroups = $state<Set<string>>(new Set());

	// === FROZEN COLUMNS ===
	// Track column widths for calculating frozen column left offsets
	let columnWidths = $state<number[]>([]);
	let mainTableContainer = $state<HTMLDivElement | null>(null);
	let tableRef = $state<HTMLTableElement | null>(null);

	$effect(() => {
		tableRef = mainTableContainer?.querySelector('table') ?? null;
	});

	// Calculate cumulative left offsets for frozen columns
	const frozenColumnOffsets = $derived.by(() => {
		const offsets: number[] = [];
		let cumulative = 0;
		for (let i = 0; i < freeze_columns; i++) {
			offsets.push(cumulative);
			cumulative += columnWidths[i] ?? 0;
		}
		return offsets;
	});

	// Measure column widths from the header (a body row can leave columns out)
	function measureColumnWidths() {
		if (!tableRef) return;
		const cells = tableRef.querySelectorAll('thead tr:last-child > th');
		const widths: number[] = [];
		cells.forEach((cell) => {
			widths.push(cell.getBoundingClientRect().width);
		});
		// Only update if we got valid widths
		if (widths.length > 0 && widths.some((w) => w > 0)) {
			columnWidths = widths;
		}
	}

	// Update column widths when table data changes
	$effect(() => {
		void displayPivotData.columns;
		if (tableRef && freeze_columns > 0 && hasData) {
			// Set up ResizeObserver for dynamic width changes
			const resizeObserver = new ResizeObserver(() => {
				measureColumnWidths();
			});
			resizeObserver.observe(tableRef);

			// Initial measurement after DOM updates
			const table = tableRef;
			let active = true;
			tick().then(() => {
				if (!active) return;
				measureColumnWidths();
				// A column can change width while the table keeps its own, such as when its logos load
				const headers = table.querySelectorAll('thead tr:last-child > th');
				for (const header of [...headers].slice(0, freeze_columns)) resizeObserver.observe(header);
			});

			return () => {
				active = false;
				resizeObserver.disconnect();
			};
		}
	});

	// Set up comparison tooltip context
	const comparisonTooltip = new ComparisonTooltip();
	setComparisonTooltipContext(comparisonTooltip);

	// Combined validation check (table + children) - children errors come through validationErrors
	// TODO how to include this in TableModel?
	// const hasValidationErrors = $derived(hasBlockingErrors());

	// Reset page when count changes and current page is out of bounds
	$effect(() => {
		if (effectiveCount !== undefined && model.page > 0) {
			const maxPages = Math.ceil(effectiveCount / page_size);
			if (model.page >= maxPages) {
				model.page = Math.max(0, maxPages - 1);
			}
		}
	});

	// Reset page when search term changes - only run when search is enabled
	$effect(() => {
		if (search && model.searchTerm.trim()) {
			model.page = 0;
		}
	});

	$effect(() => {
		return queryInfoContext?.registerQuery(
			componentId,
			'table',
			query,
			title,
			browser ? buildExcelSheet : undefined
		);
	});

	type TableRow = DataPoint & { __hideCell?: Record<string, boolean> };
	const rows = $derived(
		(loadsInChunks ? model.rowChunks.rows : (query.result?.rows ?? [])) as TableRow[]
	);
	const columns = $derived(query.result?.columns ?? []);
	// Read columnLimitExceeded as derived to stay in sync with rows during reactive cascades
	const columnLimitExceeded = $derived(query.columnLimitExceeded);

	// Track pivot limit state across paginations (debugInfo resets on page change)
	let pivotRowLimitExceeded = $state(false);
	let pivotEstimatedColumns = $state<number | undefined>();
	$effect(() => {
		if (query.debugInfo?.checkType === 'pivot') {
			pivotRowLimitExceeded = query.debugInfo.paginationDecision === 'server';
			pivotEstimatedColumns = query.debugInfo.estimatedColumns;
		}
	});

	const columnTypes = $derived.by(() => {
		const typeMap = new Map<string, string>();

		columns.forEach((col) => {
			typeMap.set(col.name, col.jsType);
		});

		return typeMap;
	});

	const pivotData = $derived.by(() => {
		const passThroughSet = new Set(model.passThroughMeasures);

		// Create pivotConfig inside the derivation so columnTypes is current
		const pivotConfig = {
			dimensions: model.dimensions,
			pivots: model.pivots,
			measures: model.measures.filter((m) => !passThroughSet.has(m)),
			passThroughMeasures: model.passThroughMeasures,
			measuresFirst: measures_first,
			subtotals: model.needsSubtotals,
			showTotalRow: show_total_row,
			showSubtotalRows: show_subtotal_rows,
			showTotalColumn: show_total_column,
			showSubtotalColumns: show_subtotal_columns,
			totalLabel: total_label,
			columnTypes, // This will now be the current columnTypes when pivot data is generated
			unifiedColumns: model.allUnifiedColumns, // Pass unified columns directly
			collapsible,
			firstDayOfWeek: projectSettings.first_day_of_week,
			language: localeContext.language
		};

		let result;
		// Only generate pivot data if we have both rows and column types
		// This prevents the first call with empty columnTypes from creating incorrect metadata
		if (rows.length === 0 || columnTypes.size === 0) {
			// Return empty result while waiting for data and types
			result = {
				columns: [],
				rows: [],
				dimensions: model.dimensions,
				headerLevels: [],
				columnMeta: [],
				tableType: 'pivot' as const,
				config: {
					dimensions: model.dimensions,
					pivots: model.pivots,
					measures: model.measures,
					measuresFirst: measures_first,
					subtotals: model.needsSubtotals,
					showTotalRow: show_total_row,
					showSubtotalRows: show_subtotal_rows,
					showTotalColumn: show_total_column,
					showSubtotalColumns: show_subtotal_columns,
					totalLabel: total_label
				}
			};
		} else if (model.usePivotTableFunction) {
			// Check if column limit was exceeded server-side
			// If so, the SQL already treated pivots as dimensions
			// Use local derived to stay in sync with rows during reactive cascades

			if (columnLimitExceeded) {
				// Column limit exceeded - pivots were converted to dimensions in SQL
				// Adjust the pivot config to match: move pivots to dimensions
				const adjustedPivotConfig = {
					...pivotConfig,
					dimensions: [...pivotConfig.dimensions, ...pivotConfig.pivots],
					pivots: [] // No pivots - all converted to dimensions
				};
				result = generatePivotData(rows, adjustedPivotConfig);

				// Store the effective dimension count for rendering logic
				result.config.dimensions = adjustedPivotConfig.dimensions;
			} else if (query.paginationForced) {
				// Server-side pagination - can't pivot client-side
				result = generateSelectedColumnTable(rows, columnTypes, model.allUnifiedColumns, [
					...model.dimensions,
					...model.pivots,
					...model.measures
				]);
			} else {
				result = generatePivotData(rows, pivotConfig);
			}
		} else {
			result = generateSimpleTable(rows, columnTypes);
		}

		return result;
	});

	// Whether repeated dimension values render as one merged cell (rowspan), as they do with subtotals.
	const mergesRepeatedValues = $derived(
		!model.serverSidePaginated && model.needsSubtotals && model.measures.length > 0 && !collapsible
	);

	function buildExcelSheet(font: ExcelFont): ExcelSheet {
		// Rows loaded further down leave a gap that the sheet would hide, so export up to the first gap
		const loaded = <T,>(all: T[]) =>
			loadsInChunks ? all.slice(0, model.rowChunks.unbrokenCount) : all;
		const data = { ...sortedPivotData, rows: loaded(sortedPivotData.rows) };
		return buildTableExcelSheet(data, {
			font,
			title,
			subtitle,
			rawRows: loaded(rows),
			palette: resolveExcelPalette(themeContext.themes.light, { cardMode: pageSettings().cards }),
			rowShading: row_shading,
			rowLines: row_lines,
			wrap,
			wrapTitles: wrap_titles,
			formatTitles: format_titles,
			freezeColumns: freeze_columns,
			grouping: isCollapsibleActive
				? { kind: 'collapsible', collapsedGroups: effectiveCollapsedGroups }
				: mergesRepeatedValues
					? { kind: 'merged', repeatValues: Boolean(repeat_values) }
					: undefined,
			hiddenColumns: link && shouldHideLinkColumn ? new Set([link]) : undefined,
			downIsGood: pageSettings().down_is_good,
			firstDayOfWeek: projectSettings.first_day_of_week,
			translate: localeContext.t,
			formatValue: localeContext.formatValue,
			resolveLink: (href) => {
				const url = transformInternalLink(href, rendererContext.context, page.params, {
					hrefIncludesProjectSlug: false
				});
				try {
					return new URL(url, window.location.href).href;
				} catch {
					return undefined;
				}
			}
		});
	}

	const customTableExportHandler = $derived.by(() => {
		if (!browser) return undefined;
		return buildTableExcelExportHandler({
			getSheet: buildExcelSheet,
			getNotice: () => {
				if (!loadsInChunks) return undefined;
				const { unbrokenCount, total } = model.rowChunks;
				if (unbrokenCount === total) return undefined;
				const count = (value: number) => localeContext.formatValue(value, 'num0');
				return total === undefined
					? localeContext.t('table.exported_first', { shown: count(unbrokenCount) })
					: localeContext.t('table.exported_first_of', {
							shown: count(unbrokenCount),
							total: count(total)
						});
			},
			title
		});
	});

	$effect(() => {
		setCustomExportHandler?.(customTableExportHandler);
		return () => setCustomExportHandler?.(undefined);
	});

	// Add sort state without defaults
	let sortColumn = $state<string | undefined>(undefined);
	let sortDirection = $state<'desc' | 'asc' | undefined>(undefined);

	// Track if sorting has been manually set by user
	let userHasSorted = $state(false);

	// Track the current prop-driven sort to detect changes
	let lastPropSort = $state<{ column: string; direction: 'asc' | 'desc' } | null>(null);

	// Initialize and react to sorting from column metadata
	$effect(() => {
		if (displayPivotData.columnMeta.length > 0) {
			// Find the best column with a sort prop in column metadata
			// Prefer total columns over regular columns for pivoted measures
			const sortableColumns = displayPivotData.columnMeta.filter((col) => col.sort);

			const sortableColumn =
				sortableColumns.length > 0
					? sortableColumns.find((col) => col.render_type === 'column_total') || sortableColumns[0]
					: undefined;

			const currentPropSort =
				sortableColumn && (sortableColumn.sort === 'asc' || sortableColumn.sort === 'desc')
					? { column: sortableColumn.key, direction: sortableColumn.sort }
					: null;

			// Check if the prop-driven sort has changed using a cleaner comparison
			const propSortChanged =
				!lastPropSort !== !currentPropSort ||
				(lastPropSort &&
					currentPropSort &&
					(lastPropSort.column !== currentPropSort.column ||
						lastPropSort.direction !== currentPropSort.direction));

			// Update last prop sort and reset user interaction if props changed
			if (propSortChanged) {
				lastPropSort = currentPropSort;
				userHasSorted = false;
			}

			// Apply prop-driven sort if user hasn't manually sorted
			if (!userHasSorted && currentPropSort) {
				if (model.serverSidePaginated) {
					// For paginated mode, set the order state
					model.order =
						currentPropSort.direction === 'desc'
							? `${currentPropSort.column} DESC`
							: currentPropSort.column;
				} else {
					// For pivot mode, set sort column and direction
					sortColumn = currentPropSort.column;
					sortDirection = currentPropSort.direction;
				}
			}
		}
	});

	// Create sorted data using the sort state
	const sortedPivotData = $derived.by(() => {
		try {
			const result = sortPivotRows(
				pivotData,
				// The server sorts a table it pages: sorting the loaded rows again would shuffle them
				model.serverSidePaginated ? undefined : sortColumn,
				sortDirection,
				model.needsSubtotals,
				subtotal_position,
				total_position
			);
			return result;
		} catch (error) {
			logger.error(error, 'Sort failed');
			return pivotData;
		}
	});

	// ==================== COLLAPSIBLE TABLE: Effective Collapsed State ====================
	// Split into two derivations for performance:
	// 1. allGroupKeys - O(n) scan, only recomputes when data changes
	// 2. effectiveCollapsedGroups - O(k) set operations, recomputes on toggle clicks
	// This avoids rescanning all rows on every expand/collapse interaction

	// Derive all group keys from the data (only recomputes when sortedPivotData changes)
	const allGroupKeys = $derived.by(() => {
		if (!collapsible || !sortedPivotData?.rows?.length) {
			return new Set<string>();
		}
		return initializeCollapsedGroups(sortedPivotData.rows as CollapsibleRow[]);
	});

	// Compute effective collapsed groups by applying user overrides to allGroupKeys
	// This is O(k) where k = size of userToggledGroups, not O(n) rows
	const effectiveCollapsedGroups = $derived.by(() => {
		if (allGroupKeys.size === 0) {
			return new Set<string>();
		}

		if (collapsed) {
			// Default is collapsed: effective collapsed = all keys - user toggled (expanded)
			const result = new Set(allGroupKeys);
			for (const key of userToggledGroups) {
				result.delete(key);
			}
			return result;
		} else {
			// Default is expanded: effective collapsed = user toggled (collapsed) ∩ current keys
			const result = new Set<string>();
			for (const key of userToggledGroups) {
				if (allGroupKeys.has(key)) {
					result.add(key);
				}
			}
			return result;
		}
	});

	// Simple helper to check if link column should be hidden
	const shouldHideLinkColumn = $derived.by(() => {
		const hasExplicitColumns =
			model.dimensions.length > 0 || model.measures.length > 0 || model.pivots.length > 0;
		return Boolean(link && !show_link_column && !hasExplicitColumns);
	});

	// Apply client-side pagination and finalize table data
	const displayPivotData = $derived.by(() => {
		const data = sortedPivotData;
		const rawRowCount = query.count ?? 0;

		// Determine if client-side pagination is needed
		// Skip pagination when collapsible is enabled - collapse/expand manages visibility instead -
		// and when the table scrolls through all of its rows
		const userWantsPagination = page_size !== undefined;
		const needsClientPagination =
			(userWantsPagination || rawRowCount > 200) &&
			!model.serverSidePaginated &&
			!query.paginationForced &&
			!collapsible &&
			!infiniteScroll;

		// Apply client-side pagination if required and calculate rowspans for merging cells
		const displayResult = prepareDataForDisplay(data, {
			serverSidePaginated: model.serverSidePaginated,
			needsSubtotals: model.needsSubtotals,
			page: model.page,
			pageSize: page_size,
			applyClientSidePagination: needsClientPagination,
			totalPosition: total_position
		});
		return displayResult;
	});

	// Compute unified sort state for header display
	const currentSort = $derived.by(() => {
		if (model.serverSidePaginated) {
			// Extract from SQL order string
			if (model.order) {
				const [column, direction] = model.order.split(' ');
				return {
					column: column,
					direction: (direction === 'DESC' ? 'desc' : 'asc') as 'asc' | 'desc'
				};
			}
		} else {
			// Use client-side sort state
			if (sortColumn) {
				return {
					column: sortColumn,
					direction: (sortDirection || 'desc') as 'asc' | 'desc'
				};
			}
		}
		return null;
	});

	// Modify handleHeaderClick to handle both modes
	// Implements 3-state toggle: DESC → ASC → clear
	function handleHeaderClick(columnId: string) {
		// Mark that user has manually sorted - prevents prop-based sorting from overriding
		userHasSorted = true;

		if (model.serverSidePaginated) {
			// In paginated mode, update SQL order and reset page
			if (model.order?.includes(columnId)) {
				// Toggle direction if already sorting by this column: DESC → ASC → clear
				if (model.order.includes(' DESC')) {
					// Currently DESC, switch to ASC
					model.order = columnId;
				} else {
					// Currently ASC, clear the sort
					model.order = undefined;
				}
			} else {
				// Start with descending sort
				model.order = `${columnId} DESC`;
			}
			model.page = 0;
		} else {
			// In pivoted mode, use existing client-side sorting
			// Implements 3-state toggle: DESC → ASC → clear
			if (sortColumn === columnId) {
				if (sortDirection === 'desc') {
					// Currently DESC, switch to ASC
					sortDirection = 'asc';
				} else {
					// Currently ASC, clear the sort
					sortColumn = undefined;
					sortDirection = undefined;
				}
			} else {
				sortColumn = columnId;
				sortDirection = 'desc';
			}
		}
	}

	const loading = $derived(query.loading);
	const error = $derived(query.error);

	// Track error state
	$effect(() => {
		setError(error ?? undefined);
	});

	// Minimal readiness integration for table: when query done and DOM updated
	const markRenderComplete = createRenderTask('table');
	$effect(() => {
		if (!loading) {
			Promise.resolve()
				.then(() => tick())
				.then(() => (printing ? waitForFonts() : Promise.resolve()))
				.finally(() => markRenderComplete());
		}
	});
	onDestroy(() => markRenderComplete());

	const hasMergedCells = $derived.by(() => tableCells.some(({ isMerged }) => isMerged));

	/**
	 * How many rows a cell covers, or 0 when a cell above covers it.
	 * Example: "Apple" in three consecutive rows gives 3, 0, 0.
	 */
	function cellRowspan(
		rowIndex: number,
		{ tableColumnIndex: columnIndex, isMerged }: TableCell,
		rowWindow?: RowWindow
	): number {
		if (!isMerged) return 1;
		const spanAt = (index: number) =>
			visibleRows[index].__skipCell?.[columnIndex]
				? 0
				: (visibleRows[index].__rowspans?.[columnIndex] ?? 1);
		if (!rowWindow) return spanAt(rowIndex);

		// Only part of a merged cell may be drawn: the first drawn row takes over from the rows above
		const { start, end } = rowWindow.range;
		if (rowIndex < start || rowIndex >= end) return 1;
		let owner = rowIndex;
		if (rowIndex === start) while (spanAt(owner) === 0) owner--;
		const span = spanAt(owner);
		return span === 0 ? 0 : Math.min(owner + span, end) - rowIndex;
	}

	// Check if collapsible mode is active (requires subtotals and dimensions)
	const isCollapsibleActive = $derived(
		collapsible && model.needsSubtotals && model.dimensions.length > 0 && !model.serverSidePaginated
	);

	// ==================== COLLAPSIBLE TABLE: Toggle & Visibility ====================
	// Core functions (getSubtotalGroupKey, isRowVisible) imported from table-collapsible.ts

	// Toggle collapse state for a group
	// Toggles the group's presence in userToggledGroups:
	// - If in set: user toggled it before → now reverting to default → remove from set
	// - If not in set: group is at default → now toggling away from default → add to set
	function toggleGroupCollapse(groupKey: string) {
		const newSet = new Set(userToggledGroups);
		if (newSet.has(groupKey)) {
			newSet.delete(groupKey);
		} else {
			newSet.add(groupKey);
		}
		userToggledGroups = newSet;
	}

	// Filter rows based on collapse state
	type TableRowData = (typeof displayPivotData.rows)[number];
	const visibleRows = $derived.by(() => {
		if (!isCollapsibleActive) return displayPivotData.rows;
		return displayPivotData.rows.filter((row) =>
			isRowVisible(row as CollapsibleRow, effectiveCollapsedGroups)
		);
	});

	// ==================== COLLAPSIBLE TABLE: Pre-computed Metadata ====================
	// Compute row metadata once (O(n)) instead of per-row in render loop (O(n²))
	const rowMetadata = $derived.by(() => {
		if (!isCollapsibleActive) return null;
		const numDims = pivotData.config.dimensions?.length ?? 0;
		return computeRowMetadata(visibleRows as CollapsibleRow[], numDims, displayPivotData.columns);
	});

	/**
	 * What cells of a column have in common, worked out once instead of for every cell. It also keeps
	 * cells from depending on state of the whole table, which costs time whenever cells come and go.
	 */
	const tableCells = $derived.by(() => {
		const metaByKey = new Map(displayPivotData.columnMeta.map((meta) => [meta.key, meta]));
		const sparklines = model.allUnifiedColumns.filter(({ viz }) => viz === 'sparkline');
		const dimensionCount = pivotData.config.dimensions?.length ?? 0;
		// Pivots converted to dimensions count as dimensions here
		const mergeableCount = mergesRepeatedValues
			? (pivotData.config.dimensions?.length ?? model.dimensions.length)
			: 0;
		return displayPivotData.columns.map((col, tableColumnIndex) => {
			const cellColumnMeta = metaByKey.get(col);
			const align = cellColumnMeta?.align ?? 'left';
			const textAlign =
				align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left';
			const isFrozen = tableColumnIndex < freeze_columns;
			const isHidden = col === link && shouldHideLinkColumn;
			const isDimension = tableColumnIndex < dimensionCount;
			const isMerged =
				tableColumnIndex < mergeableCount && !(cellColumnMeta?.repeat_values ?? repeat_values);
			const hasSparkline = sparklines.some(({ alias }) => col.includes(alias));
			const range = vizRanges.get(col) ?? { min: 0, max: 0 };
			const ownClasses = cn(
				// Text wrapping behavior
				(cellColumnMeta?.wrap ?? wrap) ? '' : 'whitespace-nowrap',
				// Vertical padding (reduced for sparkline columns)
				hasSparkline ? 'pb-0.5' : 'py-1',
				// Horizontal padding (varies by column position)
				tableColumnIndex === 0 ? 'pr-3 pl-1' : 'pl-1.5 pr-3',
				textAlign,
				isHidden && 'hidden'
			);
			const textClasses = (raised: boolean) =>
				cn(
					'relative inline align-middle',
					// Only apply z-10 when there are background visualizations that need to be layered beneath the text
					raised && 'z-10',
					textAlign,
					cellColumnMeta?.viz === 'bar' && cellColumnMeta.bar_options?.hide_labels && 'opacity-0',
					// Cursor for comparison tooltips
					cellColumnMeta?.comparison?.compare_vs ? 'cursor-help' : ''
				);

			/** Shows its formatted value and nothing else. */
			const isPlainText =
				!hasSparkline &&
				cellColumnMeta?.viz !== 'delta' &&
				!cellColumnMeta?.html &&
				!cellColumnMeta?.image &&
				!cellColumnMeta?.logo;

			// A column has a handful of looks (plain, shaded, total, ...), shared by thousands of cells
			const classesByLook = new Map<string, string>();
			const classFor = (emphasis: CellEmphasis | null, ...look: string[]): string => {
				const key = [emphasis, ...look].join('|');
				let classes = classesByLook.get(key);
				if (classes === undefined) {
					const [lines, frozenBackground, merged] = look;
					classes = cn(
						'relative align-middle',
						lines,
						// Frozen cells need solid backgrounds to prevent content showing through
						isFrozen && 'sticky',
						frozenBackground,
						// Row type styling (totals, subtotals, etc.) — theme-driven via
						// --theme-table-* vars (defaults match the old solid colors).
						emphasis === 'total' &&
							'border-t border-foreground/40 dark:border-foreground/40 bg-(--theme-table-total-bg) font-semibold',
						emphasis === 'subtotal' &&
							'border-t border-foreground/40 dark:border-foreground/40 bg-(--theme-table-subtotal-bg) font-semibold',
						emphasis === 'pivot' && 'bg-(--theme-table-pivot-bg) font-semibold',
						emphasis === 'pivot' &&
							cellColumnMeta?.render_type === 'column_subtotal' &&
							'dark:border-r-(--theme-table-row-border)',
						merged,
						ownClasses
					);
					classesByLook.set(key, classes);
				}
				return classes;
			};

			return {
				col,
				tableColumnIndex,
				cellColumnMeta,
				isFrozen,
				isHidden,
				isDimension,
				isMerged,
				hasSparkline,
				sparklineVizConfig: sparklines.find(({ alias }) => alias === (cellColumnMeta?.alias || col))
					?.sparklineVizConfig as SparklineColumnProps | undefined,
				range,
				colorScale: vizColorScales.get(col),
				formatRange: formatRanges.get(col),
				barLayout: cellColumnMeta?.viz === 'bar' && createBarLayout(cellColumnMeta, range),
				classFor,
				textClassPlain: textClasses(cellColumnMeta?.viz === 'bar'),
				textClassOverColor: textClasses(true),
				isPlainText,
				/**
				 * Whether its cells can be left out while out of view: the header alone keeps the column
				 * as wide as it is, and no row gets shorter without them.
				 */
				canSkip:
					(isPlainText || cellColumnMeta?.viz === 'delta') &&
					!(cellColumnMeta?.wrap ?? wrap) &&
					!isFrozen &&
					!isHidden &&
					!isMerged &&
					!(isCollapsibleActive && isDimension)
			};
		});
	});
	const shownCells = $derived(tableCells.filter(({ isHidden }) => !isHidden));
	type TableCell = (typeof tableCells)[number];

	function emphasisOf(row: TableRowData, { tableColumnIndex, cellColumnMeta }: TableCell) {
		return getCellEmphasis(
			row.render_type,
			row.subtotal_level ?? 1,
			tableColumnIndex,
			cellColumnMeta?.render_type
		);
	}

	function cellClass(
		row: TableRowData,
		cell: TableCell,
		look: { lines: string; shaded: boolean; merged: boolean; inScroller: boolean }
	): string {
		const isTotalOrSubtotal = row.render_type === 'row_total' || row.render_type === 'row_subtotal';
		const frozenBackground =
			!cell.isFrozen || isTotalOrSubtotal
				? ''
				: look.shaded && !look.merged
					? 'bg-muted'
					: 'bg-background';
		// Merged cells cover the shading of the rows they span. In a scroller one can be taller than
		// the view, so its label starts at the top, where it can stay below the header.
		const merged = !look.merged
			? ''
			: cn(!cell.isFrozen && 'bg-background', look.inScroller && 'align-top');
		return cell.classFor(emphasisOf(row, cell), look.lines, frozenBackground, merged);
	}

	function cellStyle(
		row: TableRowData,
		cell: TableCell,
		look: {
			rowColorStyles: ColorStylesResult | null;
			merged: boolean;
			nextRow: () => TableRowData | undefined;
			inScroller: boolean;
		}
	): string {
		const { col, tableColumnIndex, cellColumnMeta } = cell;
		let style = '';
		if (cell.isFrozen) {
			const zIndex = (look.merged ? 12 : 10) + (freeze_columns - tableColumnIndex);
			style = `left: ${frozenColumnOffsets[tableColumnIndex] ?? 0}px; z-index: ${zIndex};`;
			if (tableColumnIndex === freeze_columns - 1) {
				style += ' box-shadow: 2px 0 4px -2px rgba(0, 0, 0, 0.15);';
			}
		} else if (freeze_columns > 0) {
			style = 'z-index: 1;';
		}

		const colors = cellHasColorViz(cellColumnMeta, row, row[col])
			? calculateColorStyles(
					cellColumnMeta,
					col,
					row,
					cell.range,
					defaultColorScale,
					cell.colorScale
				) || look.rowColorStyles
			: look.rowColorStyles;
		if (colors) {
			const emphasis = emphasisOf(row, cell);
			const nextRowType = look.nextRow()?.render_type;
			const borders = getColorVizBorders(colors, {
				nextRowIsTotal: nextRowType === 'row_total' || nextRowType === 'row_subtotal',
				emphasis,
				collapsible: Boolean(collapsible)
			});
			style += `background-color: ${colors.backgroundColor}; color: ${colors.color};`;
			if (look.inScroller) {
				const top = borders.top ?? (emphasis ? undefined : colors.borderBottomColor);
				if (top) style += ` border-top-color: ${top};`;
			} else {
				if (borders.bottom) style += ` border-bottom: 1px solid ${borders.bottom};`;
				if (borders.top) style += ` border-top: 1px solid ${borders.top};`;
			}
		} else if (cellColumnMeta?.red_negatives && Number(row[col]) < 0) {
			style += 'color: var(--theme-negative, rgb(220 38 38));';
		}
		return style;
	}

	function textClass(
		row: TableRowData,
		{ col, cellColumnMeta, textClassPlain, textClassOverColor }: TableCell,
		rowColorStyles: ColorStylesResult | null
	): string {
		return rowColorStyles || cellHasColorViz(cellColumnMeta, row, row[col])
			? textClassOverColor
			: textClassPlain;
	}

	function textStyle(
		row: TableRowData,
		{ tableColumnIndex, isDimension }: TableCell
	): string | undefined {
		if (!isDimension || !isCollapsibleActive) return undefined;
		const dimensionCount = pivotData.config.dimensions?.length ?? 0;
		const indent = getIndentAmount(row as CollapsibleRow, tableColumnIndex, dimensionCount);
		return indent > 0 ? `padding-left: ${indent}rem` : undefined;
	}

	/** Dimension values that a cell leaves out because a group's own row or merged cell shows them. */
	function isBlankCell(
		row: TableRowData,
		{ col, tableColumnIndex, isMerged }: TableCell,
		parentSubtotalLevel: number,
		isHeldAway: () => boolean | undefined
	): boolean {
		// The merged cell of the group a frozen subtotal belongs to already shows the value
		if (isMerged && row.__skipCell?.[tableColumnIndex] && isHeldAway()) return true;
		if (
			isCollapsibleActive &&
			isEmptyDimCell(
				row as CollapsibleRow,
				tableColumnIndex,
				pivotData.config.dimensions?.length ?? 0,
				parentSubtotalLevel,
				displayPivotData.columns
			)
		) {
			return true;
		}
		// Leave grouped-out dimension values blank
		return row[col] === null && row.__dimKey?.split('|~|')[tableColumnIndex] === GROUPED_DIM_MARKER;
	}

	function cellHref(row: TableRowData, { cellColumnMeta }: TableCell): string | null {
		if (!cellColumnMeta?.link || row.render_type !== 'cell_data') return null;
		const href = getCellHref(cellColumnMeta, row);
		if (!href) return null;
		return transformInternalLink(String(href), rendererContext.context, page.params, {
			hrefIncludesProjectSlug: false
		});
	}

	function followCellLink(event: MouseEvent, href: string) {
		const merged = mergeCurrentSearchParams(href);
		if (merged !== href && event.currentTarget instanceof HTMLAnchorElement) {
			event.currentTarget.href = merged;
		}
	}

	/** Lets expanding or collapsing a group add or remove its rows without redrawing the others. */
	function rowKey(index: number): string | number {
		if (!isCollapsibleActive || index < 0) return index;
		const row = visibleRows[index] as CollapsibleRow;
		return `${row.render_type}:${row.subtotal_level ?? ''}:${row.__dimKey}`;
	}

	// Add ready state derived from loading and data
	const hasData = $derived(rows.length > 0);
	const showNoResults = $derived(!hasData && !loading);

	// ==================== INFINITE SCROLL ====================
	const rowCount = $derived(loadsInChunks ? model.rowChunks.reach : visibleRows.length);
	const grandTotalCount = $derived(
		visibleRows.filter((row) => row.render_type === 'row_total').length
	);

	function rowAt(index: number) {
		if (!loadsInChunks) return visibleRows[index];
		const position = model.rowChunks.positionOf(index);
		return position === undefined ? undefined : visibleRows[position];
	}

	const frozenPlan = $derived(
		planFrozenRows(visibleRows, {
			totals: props.freeze_total_row ?? true,
			subtotals: props.freeze_subtotal_rows ?? true,
			subtotalEdge: subtotal_position
		})
	);

	type TableView = { rows: RowWindow; columns: ColumnWindow<TableCell> };

	function createView(): TableView {
		const rows = new RowWindow({ count: () => rowCount, keyAt: rowKey, plan: () => frozenPlan });
		const columns = new ColumnWindow<TableCell>({
			columns: () => tableCells,
			canSkip: (cell) => cell.canSkip,
			// Short tables draw everything, so the browser's own find still reaches all of it
			enabled: () => rows.partial && !rows.printing
		});
		return { rows, columns };
	}

	// The page and the fullscreen view each scroll on their own
	const inlineView = createView();
	const fullscreenView = createView();

	function setPrinting(value: boolean) {
		if (!infiniteScroll) return;
		inlineView.rows.setPrinting(value);
		fullscreenView.rows.setPrinting(value);
	}

	// New filters, search or order bring different rows: start at the top again
	$effect(() => {
		void [query.sql, sortColumn, sortDirection];
		untrack(() => {
			inlineView.rows.reset();
			fullscreenView.rows.reset();
		});
	});

	$effect(() => {
		if (!loadsInChunks) return;
		const { start, end } = (showFullscreenModal ? fullscreenView : inlineView).rows.range;
		model.rowChunks.want(start, end - 1);
	});

	// Keep the previous rows up while new ones load, unless they belong to different columns
	const keepsRowsWhileLoading = $derived(
		infiniteScroll &&
			hasData &&
			[...model.dimensions, ...model.pivots, ...model.measures].every((column) =>
				columnTypes.has(column)
			)
	);

	const widestText = $derived.by(() => {
		if (!infiniteScroll) return undefined;
		const lastDimension = (pivotData.config.dimensions?.length ?? 0) - 1;
		return new Map(
			tableCells
				.filter(({ cellColumnMeta, hasSparkline }) => !hasSparkline && !cellColumnMeta?.html)
				.map((cell) => {
					const { col, tableColumnIndex, cellColumnMeta } = cell;
					const isBold = getCellEmphasis(
						undefined,
						1,
						tableColumnIndex,
						cellColumnMeta?.render_type
					);
					const isIndented = isCollapsibleActive && tableColumnIndex < lastDimension;
					// Rows of collapsed groups count too, so opening a group doesn't move the columns
					const rows = pivotData.rows as TableRowData[];
					const withText = rows.filter((row) => !hidesText(row, cell));
					const widest = findWidestValues(withText, col, (row) => formatCell(row, cell));
					if (withText.length < rows.length) widest.push({ text: '', bold: false });
					return [
						col,
						widest.map(({ text, bold }) => ({
							text,
							class: cn(
								bold || isBold ? 'font-semibold' : 'font-normal',
								(cellColumnMeta?.wrap ?? wrap) ? '' : 'whitespace-nowrap'
							),
							before: [isIndented && '2rem', !bold && getMediaWidth(cellColumnMeta)]
								.filter(Boolean)
								.join(' + ')
						}))
					];
				})
		);
	});

	function handleGroupClick(groupKey: string, rowIndex: number, rowWindow?: RowWindow) {
		const scrollToGroup = rowWindow?.restingPlace(rowIndex);
		toggleGroupCollapse(groupKey);
		if (scrollToGroup) tick().then(scrollToGroup);
	}

	// Check if we're using client-side pagination
	const clientSidePaginated = $derived('__clientPaginationCount' in displayPivotData);
	const effectiveCount = $derived(
		clientSidePaginated && '__clientPaginationCount' in displayPivotData
			? (displayPivotData.__clientPaginationCount as number)
			: query.count
	);

	const showPagination = $derived(
		hasData &&
			!infiniteScroll &&
			(model.serverSidePaginated || clientSidePaginated) &&
			(typeof effectiveCount === 'undefined' || effectiveCount > page_size)
	);

	const pageSettings = getPageSettingsContext();

	// Get background-adjusted color scale for the active mode
	// First color is replaced with appropriate background (card or base) for visual integration
	const defaultColorScale = $derived.by(() => {
		const isCardMode = pageSettings().cards;
		return themeContext.getBackgroundAdjustedColorScale(isCardMode);
	});

	// Pre-calculate visualization ranges for efficiency - calculate once per column instead of per cell
	// Handles both bar and color visualizations
	const vizRanges = $derived.by(() => {
		return calculateVizRanges({
			columnMeta: displayPivotData.columnMeta,
			sortedRows: sortedPivotData.rows,
			rawRows: rows
		});
	});

	// Build the continuous color-viz gradient once per column (min/max/midpoint
	// aware) instead of rebuilding a chroma scale for every cell.
	const vizColorScales = $derived.by(() => {
		const scales = new Map<string, ReturnType<typeof buildColorVizScale>>();
		for (const colMeta of displayPivotData.columnMeta) {
			if (colMeta.viz !== 'color') continue;
			const range = vizRanges.get(colMeta.key);
			if (!range) continue;
			scales.set(colMeta.key, buildColorVizScale(colMeta, range, defaultColorScale));
		}
		return scales;
	});

	// Pre-calculate format ranges for columns with auto-scalable formats (usd, num, eur, etc.)
	// This ensures consistent unit scaling (k, M, B) and decimal precision within a column
	const formatRanges = $derived.by(() => {
		return calculateFormatRanges({
			columnMeta: displayPivotData.columnMeta,
			sortedRows: sortedPivotData.rows
		});
	});

	const LOGO_HEIGHTS: Record<string, string> = {
		sm: '1em',
		base: '1.25em',
		lg: '1.75em',
		xl: '2.5em'
	};

	function getLogoHeight(columnMeta: ColumnMetaItem | undefined): string {
		return LOGO_HEIGHTS[columnMeta?.logo_options?.size ?? 'base'] ?? LOGO_HEIGHTS.base;
	}

	/** Room taken by the logo or image in front of a column's text, margin included. */
	function getMediaWidth(columnMeta: ColumnMetaItem | undefined): string | undefined {
		// Logos are square
		if (columnMeta?.logo && getLogoUrl('evidence.dev', 'light')) {
			return `${getLogoHeight(columnMeta)} + 0.25rem`;
		}
		// The arrow and the space next to it
		if (columnMeta?.viz === 'delta' && columnMeta.delta_options?.show_symbol !== false) {
			return '12px';
		}
		const imageWidth = columnMeta?.image ? columnMeta.image_options?.width : undefined;
		return imageWidth ? `${imageWidth}px + 0.25rem` : undefined;
	}

	function logoDomainOf(row: TableRowData, { cellColumnMeta }: TableCell): unknown {
		if (!cellColumnMeta?.logo || row.render_type !== 'cell_data') return null;
		return row[`__logo_${cellColumnMeta.alias}`] ?? row[cellColumnMeta.logo];
	}

	function imageUrlOf(row: TableRowData, { cellColumnMeta }: TableCell): unknown {
		if (!cellColumnMeta?.image || row.render_type !== 'cell_data') return null;
		return row[`__image_${cellColumnMeta.alias}`] ?? row[cellColumnMeta.image];
	}

	/** Whether a cell shows a logo or image in place of its text. */
	function hidesText(row: TableRowData, cell: TableCell): boolean {
		const { logo_options, image_options } = cell.cellColumnMeta ?? {};
		if (!logo_options?.hide_label && !image_options?.hide_label) return false;
		const domain = logoDomainOf(row, cell);
		if (domain && getLogoUrl(String(domain), 'light')) return Boolean(logo_options?.hide_label);
		return Boolean(imageUrlOf(row, cell) && image_options?.hide_label);
	}

	function displayableValue(value: unknown): string | number | Date | undefined {
		return typeof value === 'string' ||
			typeof value === 'number' ||
			value instanceof Date ||
			value === undefined
			? value
			: String(value);
	}

	function formatCell(
		row: TableRowData,
		{ col, cellColumnMeta: columnMeta, formatRange }: TableCell
	): string {
		if (columnMeta?.link_label) return columnMeta.link_label;
		const raw = row[col];
		return (
			formatValue(
				displayableValue(raw),
				getCellDisplayFormat(columnMeta, row),
				raw === undefined ? '-' : typeof raw === 'object' ? JSON.stringify(raw) : String(raw),
				formatRange,
				columnMeta?.type,
				projectSettings.first_day_of_week
			) || ''
		);
	}

	// Handle row clicks when link is enabled
	function handleRowClick(row: Record<string, unknown>) {
		if (!link || !row[link]) return;

		const url = transformInternalLink(String(row[link]), rendererContext.context, page.params, {
			hrefIncludesProjectSlug: false
		});
		// Merge current page's filter params for cross-page persistence
		const mergedUrl = mergeCurrentSearchParams(url);
		if (mergedUrl.trim()) {
			window.open(mergedUrl, '_self');
		}
	}

	// === CROSS-FILTER ===
	const crossFilter = model.crossFilter;
	$effect(() => crossFilter.register());
	// A row link already owns the click; selection would navigate away before it could show.
	const rowsHighlightable = $derived(crossFilter.canSelect && !link);
	// A table of only inexact columns still highlights a peer's selection; it just has nothing to click.
	const rowsSelectable = $derived(rowsHighlightable && crossFilter.clickColumns.length > 0);

	function handleRowSelect(row: Record<string, unknown>, event: MouseEvent) {
		if (!rowsSelectable) return;
		if (window.getSelection()?.toString()) return;
		crossFilter.toggle(row, { multi: isMultiSelectEvent(event) });
	}

	// Shift-click adds a row; left alone it extends a text selection, which handleRowSelect reads as copying.
	function preventShiftTextSelection(event: MouseEvent) {
		if (event.shiftKey) event.preventDefault();
	}

	function isRowSelected(row: Record<string, unknown>): boolean {
		return crossFilter.hasPeerSelection && crossFilter.isSelected(row);
	}

	// Use the shared comparison tooltip composable
	const { createTooltipHandlers } = useComparisonTooltip();

	// === DOWNLOAD ===
	let downloading = $state(false);

	async function handleDownload() {
		if (!customTableExportHandler || loading) return;
		downloading = true;
		try {
			await customTableExportHandler({ selections: getExportSelections?.() ?? [] });
		} finally {
			downloading = false;
		}
	}

	// === FULLSCREEN MODAL ===
	let showFullscreenModal = $state(false);
	const ROW_HEIGHT_PX = 28;
	const MODAL_OVERHEAD_PX = 140;

	function openFullscreen() {
		if (browser) {
			model.pageSizeOverride = Math.max(
				1,
				Math.floor((window.innerHeight - MODAL_OVERHEAD_PX) / ROW_HEIGHT_PX)
			);
		}
		showFullscreenModal = true;
		model.page = 0;
	}

	function closeFullscreen() {
		showFullscreenModal = false;
		model.pageSizeOverride = undefined;
		model.page = 0;
	}
</script>

{#snippet tableContent(view?: TableView, inFullscreen = false)}
	{#if view}
		{@const { rows: rowWindow, columns: columnWindow } = view}
		<div class={cn('relative mb-1 flex w-full flex-col', inFullscreen && 'min-h-0 flex-1')}>
			<!-- A scrolling area must be focusable to be scrolled by keyboard -->
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div
				class="row-scroller focus-visible:outline-ring isolate min-h-0 w-full overflow-auto focus-visible:outline-2"
				style:max-height={inFullscreen ? undefined : `min(${max_height}px, 70dvh)`}
				style:scroll-padding={rowWindow.scrollPadding}
				tabindex={rowWindow.scrollable ? 0 : undefined}
				role={rowWindow.scrollable ? 'region' : undefined}
				aria-label={rowWindow.scrollable
					? (title ?? localeContext.t('table.dialog_title'))
					: undefined}
				{@attach rowWindow.attach}
				{@attach columnWindow.attach}
			>
				{@render tableElement(view)}
			</div>
			{@render loadingSpinner()}
		</div>
	{:else}
		<!-- Table scroll container -->
		<div
			class={cn(
				'relative mb-1 w-full flex-1',
				printing ? 'overflow-visible' : 'h-full min-h-0 overflow-auto'
			)}
		>
			{@render tableElement()}
			{@render loadingSpinner()}
		</div>
	{/if}
{/snippet}

{#snippet loadingSpinner()}
	{#if loading || (loadsInChunks && model.rowChunks.loading)}
		<div class="absolute top-1 right-2">
			<LoaderCircle class="text-muted-foreground h-4 w-4 animate-spin [animation-duration:1s]" />
		</div>
	{/if}
{/snippet}

{#snippet tableElement(view?: TableView)}
	{@const rowWindow = view?.rows}
	<table
		class={cn(
			'm-0 w-full rounded-md text-xs tabular-nums transition-opacity',
			// Collapsed borders belong to the table, so they would scroll away from frozen rows
			rowWindow && 'border-separate border-spacing-0',
			hasData && query.loading && 'opacity-50'
		)}
		aria-rowcount={rowWindow?.partial
			? loadsInChunks && model.rowChunks.total === undefined
				? -1
				: displayPivotData.headerLevels.length + rowWindow.count
			: undefined}
	>
		{#if (!loading || keepsRowsWhileLoading) && !showNoResults}
			<TableHeader
				headerLevels={displayPivotData.headerLevels}
				columnMeta={displayPivotData.columnMeta}
				columns={displayPivotData.columns}
				config={displayPivotData.config}
				{measures_first}
				{wrap_titles}
				{format_titles}
				{link}
				{shouldHideLinkColumn}
				{currentSort}
				onHeaderClick={handleHeaderClick}
				{freeze_columns}
				{frozenColumnOffsets}
				sticky={Boolean(rowWindow)}
				raised={rowWindow?.scrolled}
				widestText={rowWindow && widestText}
			/>
			<tbody>
				{#if view && rowWindow}
					{#each rowWindow.drawn as rowIndex (rowKey(rowIndex))}
						{@const row = rowIndex < 0 ? undefined : rowAt(rowIndex)}
						{#if rowIndex < 0}
							<!-- Undrawn rows: lines at the usual height, so scrolling fast never shows a blank area -->
							<tr aria-hidden="true">
								<td
									class="row-gap p-0"
									colspan={shownCells.length + (link ? 1 : 0)}
									style:height="{rowWindow.gapHeight(rowIndex)}px"
									style:--row-height="{rowWindow.rowHeight}px"
								></td>
							</tr>
						{:else if row}
							{@render tableRow(row, rowIndex, view)}
						{:else}
							<!-- Not loaded yet -->
							<tr style:height="{rowWindow.rowHeight}px">
								{#each view.columns.drawn as cell (cell.tableColumnIndex)}
									{#if 'gap' in cell}
										<td colspan={cell.gap}></td>
									{:else if !cell.isHidden}
										<td class="px-1.5 align-middle">
											<span class="bg-muted block h-2.5 w-2/3 rounded"></span>
										</td>
									{/if}
								{/each}
								{#if link}<td></td>{/if}
							</tr>
						{/if}
					{/each}
				{:else}
					{#each visibleRows as row, rowIndex (rowKey(rowIndex))}
						{@render tableRow(row, rowIndex)}
					{/each}
				{/if}
			</tbody>
		{:else if loading}
			<!-- Placeholder rows during loading -->
			<TableLoadingSkeleton
				rowCount={Math.min(page_size ?? 10, 10)}
				rowLines={row_lines}
				rowShading={row_shading}
				hasLink={!!link}
			/>
		{:else}
			<!-- No results state -->
			<TableNoResults
				message={crossFilter.filtered && !error ? 'No data for this selection' : undefined}
			/>
		{/if}
	</table>
{/snippet}

{#snippet tableRow(row: TableRowData, rowIndex: number, view?: TableView)}
	{@const isDataRow = row.render_type === 'cell_data' || row.render_type === undefined}
	{@const hasRowLink = link && row[link]}
	{@const stickyStyle = view?.rows.stickyStyle(rowIndex)}
	<!-- Frozen rows only take their lines with them if cells draw them. Every row draws one, visible or
		not, so that all rows are equally tall. -->
	{@const lines = !view
		? ''
		: !row_lines || isCollapsibleActive
			? 'border-t border-transparent'
			: rowIndex === rowCount - 1
				? 'border-y border-(--theme-table-row-border)'
				: 'border-t border-(--theme-table-row-border)'}
	{@const drawnCells = view?.columns.drawn ?? tableCells}
	{@const rowCells = hasMergedCells
		? drawnCells.filter((cell) => 'gap' in cell || cellRowspan(rowIndex, cell, view?.rows) > 0)
		: drawnCells}
	{@const parentSubtotalLevel = rowMetadata?.[rowIndex]?.parentSubtotalLevel ?? 1}
	{@const subtotalGroupKey = isCollapsibleActive
		? getSubtotalGroupKey(row as CollapsibleRow)
		: null}
	<!-- Row conditional colors -->
	{@const rowColorStyles =
		isDataRow && row['__row_conditional_colors']
			? calculateColorStylesFromHex(String(row['__row_conditional_colors']))
			: null}
	{@const shaded = Boolean(row_shading && isDataRow && !rowColorStyles && rowIndex % 2 === 1)}
	<!-- Cross-filter: selectable data rows highlight their own selection and dim the rest -->
	{@const rowHighlightable = rowsHighlightable && isDataRow}
	{@const rowSelectable = rowsSelectable && isDataRow}
	{@const rowSelected = rowHighlightable && isRowSelected(row)}
	{@const rowDimmed = rowHighlightable && crossFilter.hasPeerSelection && !rowSelected}
	<tr
		class={cn(
			isCollapsibleActive
				? getRowClasses({
						rowLines: row_lines,
						rowShaded: shaded,
						isCollapsibleActive,
						isCollapsibleSubtotal: subtotalGroupKey !== null,
						isDataRow,
						hasRowLink: Boolean(hasRowLink),
						isTotal: row.render_type === 'row_total',
						totalPosition: total_position
					})
				: cn(
						row_lines && !view ? 'border-b border-(--theme-table-row-border)' : 'border-0',
						shaded ? 'bg-muted' : '',
						'transition-colors',
						hasRowLink ? 'cursor-pointer hover:bg-(--theme-table-hover)' : ''
					),
			rowSelectable && 'cursor-pointer hover:bg-(--theme-table-hover)',
			rowSelected && 'bg-primary/10 hover:bg-primary/15',
			rowDimmed && 'opacity-50',
			stickyStyle && 'bg-background sticky'
		)}
		style={stickyStyle}
		data-row={view && rowIndex}
		aria-rowindex={view?.rows.partial
			? displayPivotData.headerLevels.length + rowIndex + 1
			: undefined}
		aria-selected={rowHighlightable ? rowSelected : undefined}
		onmousedown={rowSelectable ? preventShiftTextSelection : undefined}
		onclick={subtotalGroupKey !== null
			? () => handleGroupClick(subtotalGroupKey, rowIndex, view?.rows)
			: hasRowLink
				? () => handleRowClick(row)
				: rowSelectable
					? (e) => handleRowSelect(row, e)
					: undefined}
	>
		<!-- Cells read `rowIndex` and the window only where they need them, hence the functions: both change
			for many rows at once, and every cell that read them would be worked out again. -->
		{#each rowCells as cell (cell.tableColumnIndex)}
			{#if 'gap' in cell}
				<!-- Columns out of view, looking like the first of them -->
				<td
					class={cellClass(row, cell.column, {
						lines,
						shaded,
						merged: false,
						inScroller: true
					})}
					colspan={cell.gap}
				></td>
			{:else}
				{@const { col } = cell}
				{@const rowspan = cell.isMerged ? cellRowspan(rowIndex, cell, view?.rows) : 1}
				<td
					class={cellClass(row, cell, {
						lines,
						shaded,
						merged: rowspan > 1,
						inScroller: Boolean(view)
					})}
					{rowspan}
					style={cellStyle(row, cell, {
						rowColorStyles,
						merged: rowspan > 1,
						nextRow: () => rowAt(rowIndex + 1),
						inScroller: Boolean(view)
					})}
				>
					{#if cell.isDimension && isBlankCell( row, cell, parentSubtotalLevel, () => view?.rows.isHeldAway(rowIndex) )}
						<!-- Another row or cell shows this value -->
					{:else if row.render_type !== 'cell_data' && (row.__hideCell as Record<string, boolean> | undefined)?.[col]}
						{#if !collapsible}<span class="text-muted-foreground opacity-70">–</span>{/if}
					{:else if row[col] === null}
						<!-- Regular null values show "null" -->
						<span class="text-muted-foreground opacity-70">–</span>
					{:else if rowspan > 1 && view}
						<div class="sticky" style:top={view.rows.labelTop}>
							{@render cellContent(row, cell, subtotalGroupKey, rowColorStyles)}
						</div>
					{:else}
						{@render cellContent(row, cell, subtotalGroupKey, rowColorStyles)}
					{/if}
				</td>
			{/if}
		{/each}
		<!-- Add chevron column for tables with row links - always render cell for alignment -->
		{#if link}
			{@const chevronRowClasses = cn(
				'whitespace-nowrap py-1 pr-1.5 pl-2 w-8 text-center align-middle',
				lines,
				// Row type styling for chevron column - matches cell styling
				row.render_type === 'row_total'
					? 'border-t border-foreground/40 dark:border-foreground/40 bg-(--theme-table-total-bg)'
					: row.render_type === 'row_subtotal'
						? 'border-t border-foreground/40 dark:border-foreground/40 bg-(--theme-table-subtotal-bg)'
						: ''
			)}
			<td class={chevronRowClasses}>
				{#if hasRowLink}
					<ChevronRight class="text-muted-foreground inline-block h-4 w-4" />
				{/if}
			</td>
		{/if}
	</tr>
{/snippet}

{#snippet cellContent(
	row: TableRowData,
	cell: TableCell,
	subtotalGroupKey: string | null,
	rowColorStyles: ColorStylesResult | null
)}
	{@const href = cellHref(row, cell)}
	{#if href}
		<a
			{href}
			target={cell.cellColumnMeta?.link_new_tab ? '_blank' : undefined}
			rel={cell.cellColumnMeta?.link_new_tab ? 'noopener noreferrer' : undefined}
			class="text-(--theme-table-link) no-underline hover:opacity-80"
			onclick={(e) => followCellLink(e, href)}
		>
			{@render labelledCell(row, cell, subtotalGroupKey, rowColorStyles)}
		</a>
	{:else}
		{@render labelledCell(row, cell, subtotalGroupKey, rowColorStyles)}
	{/if}
{/snippet}

{#snippet labelledCell(
	row: TableRowData,
	cell: TableCell,
	subtotalGroupKey: string | null,
	rowColorStyles: ColorStylesResult | null
)}
	{#if cell.barLayout}
		{@const layout = cell.barLayout(row)}
		{#if layout?.zeroLine}
			<div class="bg-border absolute top-0 bottom-0 z-10 w-px" style={layout.zeroLine}></div>
		{/if}
		{#if layout?.bar}
			<div class={layout.bar.class} style={layout.bar.style}></div>
		{/if}
	{/if}

	<!-- Collapse/expand chevron for subtotal rows - appears in the subtotal's dimension column -->
	{#if subtotalGroupKey !== null && cell.tableColumnIndex === (row.subtotal_level ?? 1) - 1}
		<ChevronRight
			class="text-muted-foreground -mt-px mr-0.5 inline-block h-3.5 w-3.5 align-middle transition-transform duration-200 ease-in-out {effectiveCollapsedGroups.has(
				subtotalGroupKey
			)
				? ''
				: 'rotate-90'}"
		/>
	{/if}

	{#if cell.cellColumnMeta?.comparison}
		{@const { col, cellColumnMeta } = cell}
		{@const comparison = cell.cellColumnMeta.comparison}
		<span
			class={textClass(row, cell, rowColorStyles)}
			style={textStyle(row, cell)}
			{...createTooltipHandlers(
				comparison,
				row,
				rows,
				model.dimensions,
				model.pivots,
				comparison.id, // Pass comparison ID from metadata
				cellColumnMeta.alias,
				col,
				measures_first,
				getDynamicFormat(cellColumnMeta, row) || cellColumnMeta.fmt // user's format for customFormat parameter
			)}
		>
			{@render cellValue(row, cell)}
		</span>
	{:else if cell.isPlainText}
		<span class={textClass(row, cell, rowColorStyles)} style={textStyle(row, cell)}
			>{formatCell(row, cell)}</span
		>
	{:else}
		<span class={textClass(row, cell, rowColorStyles)} style={textStyle(row, cell)}
			>{@render cellValue(row, cell)}</span
		>
	{/if}
{/snippet}

{#snippet cellValue(row: TableRowData, cell: TableCell)}
	{@const { col, cellColumnMeta, sparklineVizConfig } = cell}
	{@const value = displayableValue(row[col])}
	{@const imageUrl = imageUrlOf(row, cell)}
	{@const logoDomain = logoDomainOf(row, cell)}
	{@const logoGrayscale = cellColumnMeta?.logo_options?.grayscale ?? false}
	{@const logoLightUrl = logoDomain
		? getLogoUrl(String(logoDomain), 'light', 'monogram', logoGrayscale)
		: null}
	{@const logoDarkUrl = logoDomain
		? getLogoUrl(String(logoDomain), 'dark', 'monogram', logoGrayscale)
		: null}
	{#if sparklineVizConfig}
		<SparklineTableCell {value} {sparklineVizConfig} />
	{:else if cellColumnMeta?.viz === 'delta'}
		<DeltaDisplay
			{value}
			fmt={getCellDisplayFormat(cellColumnMeta, row)}
			className="text-xs"
			downIsGood={cellColumnMeta.delta_options?.down_is_good}
			showSymbol={cellColumnMeta.delta_options?.show_symbol}
			symbolPosition={cellColumnMeta.delta_options?.symbol_position}
			neutralRange={cellColumnMeta.delta_options?.neutral_range ?? [0, 0]}
		/>
	{:else if cellColumnMeta?.html && typeof value === 'string' && row.render_type === 'cell_data'}
		{@html sanitizeHtmlCell(value)}
	{:else if logoDomain && logoLightUrl && logoDarkUrl}
		{@const logoHeight = getLogoHeight(cellColumnMeta)}
		<img
			src={logoLightUrl}
			alt={String(logoDomain)}
			style="height: {logoHeight}; width: auto;"
			class="mr-1 inline-block max-w-none -translate-y-[0.1em] align-middle dark:hidden"
		/>
		<img
			src={logoDarkUrl}
			alt={String(logoDomain)}
			style="height: {logoHeight}; width: auto;"
			class="mr-1 hidden max-w-none -translate-y-[0.1em] align-middle dark:inline-block"
		/>
		{#if !cellColumnMeta?.logo_options?.hide_label}
			<span class="align-middle">{formatCell(row, cell)}</span>
		{/if}
	{:else if imageUrl}
		{@const imageOptions = cellColumnMeta?.image_options}
		<!-- A percentage max-width makes a column ignore the image when it works out its own width, so
			only images without a size of their own shrink to fit -->
		<img
			src={String(imageUrl)}
			alt={imageOptions?.alt ?? ''}
			style="height: {imageOptions?.height
				? `${imageOptions.height}px`
				: 'auto'}; width: {imageOptions?.width
				? `${imageOptions.width}px`
				: 'auto'}; vertical-align: middle;"
			class={[
				'mr-1 inline h-auto rounded-none border-1',
				imageOptions?.width || imageOptions?.height ? 'max-w-none' : 'max-w-full'
			]}
		/>
		{#if !imageOptions?.hide_label}
			<span class="align-middle">{formatCell(row, cell)}</span>
		{/if}
	{:else}
		{formatCell(row, cell)}
	{/if}
{/snippet}

<svelte:window onbeforeprint={() => setPrinting(true)} onafterprint={() => setPrinting(false)} />

<!-- prettier-ignore -->
<div class={cn("relative flex w-full flex-col", !printing && 'h-full', query.loading && 'pointer-events-none select-none')}>
	{#if title || subtitle}
		<ComponentTitle {title} {subtitle} {info} {info_link} {info_link_title} />
	{/if}

	<!-- Pivot Limit Warning - only shown in editor -->
	<PivotLimitWarning
		rowLimitExceeded={pivotRowLimitExceeded}
		columnLimitExceeded={query.columnLimitExceeded}
		estimatedColumns={pivotEstimatedColumns}
		hasPivots={model.pivots.length > 0}
		hasSubtotals={model.needsSubtotals}
	/>

	<!-- Debug Panel (commented out for production) -->
	<!-- {#if query.debugInfo}
		<details class="mb-4 rounded border border-gray-300 bg-gray-50 p-3 text-xs dark:border-gray-600 dark:bg-gray-800">
			<summary class="cursor-pointer font-semibold text-gray-700 dark:text-gray-300">
				🔍 Query Decision Debug
			</summary>
			<div class="mt-2 space-y-2 text-gray-600 dark:text-gray-400">
				<div class="flex items-center justify-between border-b pb-2">
					<div><strong>Check Type:</strong> {query.debugInfo.checkType}</div>
					<div class="rounded bg-blue-100 px-2 py-1 font-semibold text-blue-800 dark:bg-blue-900 dark:text-blue-200">
						{query.queryCount} {query.queryCount === 1 ? 'query' : 'queries'}
					</div>
				</div>
				{#if query.debugInfo.checkType === 'pivot'}
					<div class="border-l-2 border-blue-400 pl-2">
						<div class="font-semibold text-blue-600 dark:text-blue-400">Step 1: Row Count Check</div>
						<div class="ml-2 space-y-1">
							<div><strong>User Limit:</strong> {query.debugInfo.userLimit ?? 'none'}</div>
							<div><strong>Raw Row Check (>100k):</strong> {query.debugInfo.pivotCheckExceedsLowerBound ? 'FAIL ❌' : 'PASS ✅'}</div>
							<div><strong>→ Pagination:</strong> 
								<span class="font-semibold {query.debugInfo.paginationDecision === 'client' ? 'text-green-600 dark:text-green-400' : 'text-yellow-600 dark:text-yellow-400'}">
									{query.debugInfo.paginationDecision === 'client' ? 'CLIENT-SIDE ✅' : 'SERVER-SIDE ❌'}
								</span>
							</div>
						</div>
					</div>
					{#if query.debugInfo.paginationDecision === 'client'}
						<div class="border-l-2 border-purple-400 pl-2">
							<div class="font-semibold text-purple-600 dark:text-purple-400">Step 2: Column Count Check</div>
							<div class="ml-2 space-y-1">
								<div><strong>Column Check (>100):</strong> {query.debugInfo.pivotCheckExceedsColumnLimit ? 'FAIL ❌' : 'PASS ✅'}</div>
								<div><strong>→ Rendering:</strong> 
									<span class="font-semibold">
										{query.debugInfo.renderingDecision === 'pivots_as_dimensions' ? 'Pivots as Dimensions' : 'Normal Pivoting'}
									</span>
								</div>
							</div>
						</div>
					{:else}
						<div class="border-l-2 border-gray-400 pl-2 text-gray-500">
							<div class="font-semibold">Step 2: Skipped</div>
							<div class="ml-2 text-xs italic">Server-side pagination prevents pivoting/subtotals</div>
						</div>
					{/if}
				{:else if query.debugInfo.checkType === 'non-pivot'}
					<div><strong>Rows Returned:</strong> {query.debugInfo.rowsReturned}</div>
				{/if}
				<div class="border-t pt-2 text-base">
					<strong>Final Decision:</strong> 
					<span class="font-semibold {query.debugInfo.finalDecision === 'client' ? 'text-green-600 dark:text-green-400' : 'text-yellow-600 dark:text-yellow-400'}">
						{query.debugInfo.finalDecision === 'client' ? 'CLIENT-SIDE' : 'SERVER-SIDE'} pagination
					</span>
				</div>
			</div>
		</details>
	{/if} -->

	{@render searchInput()}

	<div bind:this={mainTableContainer}>
		{#if infiniteScroll}
			{@render tableContent(inlineView)}
		{:else}
			{@render tableContent()}
		{/if}
	</div>

	{@render footer(false)}

</div>
<!-- Global comparison tooltip -->
<GlobalComparisonTooltip />

{#if showFullscreenModal}
	<TableFullscreenModal
		open={showFullscreenModal}
		onClose={closeFullscreen}
		{title}
		{subtitle}
		{info}
		{info_link}
		{info_link_title}
		fill={infiniteScroll}
	>
		<PivotLimitWarning
			rowLimitExceeded={pivotRowLimitExceeded}
			columnLimitExceeded={query.columnLimitExceeded}
			estimatedColumns={pivotEstimatedColumns}
			hasPivots={model.pivots.length > 0}
			hasSubtotals={model.needsSubtotals}
		/>
		{@render searchInput()}
		{#if infiniteScroll}
			{@render tableContent(fullscreenView, true)}
		{:else}
			{@render tableContent(undefined, true)}
		{/if}
		{@render footer(true)}
	</TableFullscreenModal>
{/if}

{#snippet searchInput()}
	{#if search}
		<TableSearchInput
			searchTerm={model.searchTerm}
			onSearchChange={(value) => (model.searchTerm = value)}
			onClear={() => {
				model.searchTerm = '';
				model.page = 0;
			}}
		/>
	{/if}
{/snippet}

{#snippet footer(inFullscreen: boolean)}
	<div class="flex items-center">
		<div class="flex-1">
			{#if showPagination}
				<TablePagination
					bind:page={model.page}
					pageSize={page_size}
					totalRows={effectiveCount}
					loading={query.loading}
				/>
			{:else if infiniteScroll && hasData}
				{@const rowWindow = (inFullscreen ? fullscreenView : inlineView).rows}
				{@const totalsAbove = total_position === 'top' ? grandTotalCount : 0}
				{#if rowWindow.scrollable}
					<TableScrollStatus
						first={Math.max(1, rowWindow.firstVisible - totalsAbove + 1)}
						last={Math.min(rowWindow.lastVisible - totalsAbove + 1, rowCount - grandTotalCount)}
						total={loadsInChunks ? model.rowChunks.total : rowCount - grandTotalCount}
						limit={rowWindow.count - grandTotalCount}
						scrolled={rowWindow.scrolled}
						failed={loadsInChunks && model.rowChunks.failed}
						onBackToTop={() => rowWindow.scrollToTop()}
						onRetry={() => model.rowChunks.retry()}
					/>
				{/if}
			{/if}
		</div>
		{#if !printing && hasData}
			<div class="flex shrink-0 items-center">
				<TableDownloadButton onclick={handleDownload} loading={downloading || loading} />
				<TableFullscreenButton
					onclick={inFullscreen ? closeFullscreen : openFullscreen}
					expanded={inFullscreen}
				/>
			</div>
		{/if}
	</div>
{/snippet}

<!-- {#if hasData}
	<div class="mt-4 space-y-4 rounded-lg border bg-gray-50 p-4 font-mono text-xs dark:bg-gray-900">
		<div class="mb-4 text-lg font-semibold text-gray-900 dark:text-gray-100">
			🔍 Layer-by-Layer Debug Output
		</div>

		<details>
			<summary class="mb-2 cursor-pointer text-sm font-semibold text-gray-900 dark:text-gray-100">
				Layer 1A: Table Props ({dimensionsProp.length + measuresProp.length + pivotsProp.length} props)
			</summary>
			<div class="mb-2 text-xs text-gray-600 dark:text-gray-400">
				<strong>Why:</strong> Raw user input - simple string arrays from table props<br />
				<strong>Input:</strong> Table component props<br />
				<strong>Output:</strong>
				{dimensionsProp.length} dimensions, {measuresProp.length} measures, {pivotsProp.length} pivots
				→ Raw prop arrays
			</div>
			<pre
				class="max-h-96 overflow-auto rounded bg-white p-2 text-gray-900 dark:bg-gray-800 dark:text-gray-100">{JSON.stringify(
					{
						dimensionsProp: dimensionsProp,
						measuresProp: measuresProp,
						pivotsProp: pivotsProp
					},
					null,
					2
				)}</pre>
		</details>

		<details>
			<summary class="mb-2 cursor-pointer text-sm font-semibold text-gray-900 dark:text-gray-100">
				Layer 1B: Child Components ({unifiedColumns.size} components)
			</summary>
			<div class="mb-2 text-xs text-gray-600 dark:text-gray-400">
				<strong>Why:</strong> Declarative component configs with rich display options (formatting,
				comparisons, etc.)<br />
				<strong>Input:</strong> Measure, Dimension, Pivot child components<br />
				<strong>Output:</strong>
				{unifiedColumns.size} component definitions → Raw unifiedColumns Map contents
			</div>
			<pre
				class="max-h-96 overflow-auto rounded bg-white p-2 text-gray-900 dark:bg-gray-800 dark:text-gray-100">{JSON.stringify(
					Object.fromEntries(unifiedColumns.entries()),
					null,
					2
				)}</pre>
		</details>

		<details>
			<summary class="mb-2 cursor-pointer text-sm font-semibold text-gray-900 dark:text-gray-100">
				Layer 2: Column Unification - Initial ({allUnifiedColumns.length} columns)
			</summary>
			<div class="mb-2 text-xs text-gray-600 dark:text-gray-400">
				<strong>Why:</strong> Merge props + children into consistent format for downstream
				processing<br />
				<strong>Input:</strong>
				{dimensionsProp.length + measuresProp.length + pivotsProp.length} props + {unifiedColumns.size}
				child components<br />
				<strong>Output:</strong>
				{allUnifiedColumns.length} unified columns → Raw allUnifiedColumns array
			</div>
			<pre
				class="max-h-96 overflow-auto rounded bg-white p-2 text-gray-900 dark:bg-gray-800 dark:text-gray-100">{JSON.stringify(
					allUnifiedColumns,
					null,
					2
				)}</pre>
		</details>

		<details>
			<summary class="mb-2 cursor-pointer text-sm font-semibold text-gray-900 dark:text-gray-100">
				Layer 3: Query Config Generation
			</summary>
			<div class="mb-2 text-xs text-gray-600 dark:text-gray-400">
				<strong>Why:</strong> Translate unified columns into SQL configuration (base query +
				comparison fragments)<br />
				<strong>Input:</strong>
				{allUnifiedColumns.length} enhanced columns<br />
				<strong>Output:</strong> SQL config with {comparisonQueryConfigs.length} comparisons, {sparklineQueryConfigs.length}
				sparklines
			</div>
			<pre
				class="max-h-96 overflow-auto rounded bg-white p-2 text-gray-900 dark:bg-gray-800 dark:text-gray-100">{JSON.stringify(
					{
						tableExpression: finalTableExpression,
						columns: {
							dimensions: dimensions,
							measures: measures,
							pivots: pivots
						},
						comparisonConfigs: comparisonQueryConfigs,
						sparklineConfigs: sparklineQueryConfigs,
						queryOptions: {
							subtotals: subtotals,
							where: where,
							having: having,
							order: order ?? orderProp,
							limit: limit,
							page_size: serverSidePaginated ? page_size : undefined
						}
					},
					null,
					2
				)}</pre>
		</details>

		<details>
			<summary class="mb-2 cursor-pointer text-sm font-semibold text-gray-900 dark:text-gray-100">
				Layer 4: Query Execution ({rows.length} rows, {columns.length} columns)
			</summary>
			<div class="mb-2 text-xs text-gray-600 dark:text-gray-400">
				<strong>Why:</strong> Execute SQL and return raw data - pure data retrieval, no business
				logic<br />
				<strong>Input:</strong> SQL query configuration<br />
				<strong>Output:</strong>
				{rows.length} rows × {columns.length} columns → Raw SQL results
			</div>
			<div class="space-y-2">
				<div>
					<strong>Query Result Structure:</strong>
					<pre
						class="max-h-48 overflow-auto rounded bg-white p-2 text-gray-900 dark:bg-gray-800 dark:text-gray-100">{JSON.stringify(
							{
								rowCount: rows.length,
								columnCount: columns.length,
								columnNames: columns.map((col) => col.name),
								columnTypes: columns.map((col) => ({ name: col.name, type: col.jsType })),
								sampleRows: rows.slice(0, 5)
							},
							null,
							2
						)}</pre>
				</div>
			</div>
		</details>

		<details>
			<summary class="mb-2 cursor-pointer text-sm font-semibold text-gray-900 dark:text-gray-100">
				Layer 5A: Pivot Processing
			</summary>
			<div class="mb-2 text-xs text-gray-600 dark:text-gray-400">
				<strong>Why:</strong> Core pivoting logic - transform flat data into pivot structure with
				headers/subtotals<br />
				<strong>Input:</strong>
				{rows.length} raw data rows + column metadata<br />
				<strong>Output:</strong>
				{pivotData.rows.length} processed rows → Raw pivotData object
			</div>
			<pre
				class="max-h-96 overflow-auto rounded bg-white p-2 text-gray-900 dark:bg-gray-800 dark:text-gray-100">{JSON.stringify(
					{
						...pivotData,
						rows: pivotData.rows.slice(0, 5),
						totalRowCount: pivotData.rows.length
					},
					null,
					2
				)}</pre>
		</details>

		<details>
			<summary class="mb-2 cursor-pointer text-sm font-semibold text-gray-900 dark:text-gray-100">
				Layer 5B: Prepare Data for Display
			</summary>
			<div class="mb-2 text-xs text-gray-600 dark:text-gray-400">
				<strong>Why:</strong> Apply display policies (hide temporal comparisons in totals), client
				pagination, sorting - post-processing<br />
				<strong>Input:</strong>
				{pivotData.rows.length} initial pivot rows<br />
				<strong>Output:</strong>
				{displayPivotData.rows.length} final rows with policies applied → Raw displayPivotData object
			</div>
			<pre
				class="max-h-96 overflow-auto rounded bg-white p-2 text-gray-900 dark:bg-gray-800 dark:text-gray-100">{JSON.stringify(
					{
						...displayPivotData,
						rows: displayPivotData.rows,
						totalRowCount: displayPivotData.rows.length
					},
					null,
					2
				)}</pre>
		</details>

		<details>
			<summary class="mb-2 cursor-pointer text-sm font-semibold text-gray-900 dark:text-gray-100">
				Layer 6: Rendering Objects
			</summary>
			<div class="mb-2 text-xs text-gray-600 dark:text-gray-400">
				<strong>Why:</strong> Final objects used during HTML rendering (visualization ranges,
				sorting state, cell logic)<br />
				<strong>Input:</strong>
				{displayPivotData.rows.length} final pivot rows<br />
				<strong>Output:</strong> Rendering utilities → Raw rendering objects used by table template
			</div>
			<pre
				class="max-h-96 overflow-auto rounded bg-white p-2 text-gray-900 dark:bg-gray-800 dark:text-gray-100">{JSON.stringify(
					{
						vizRanges: Object.fromEntries(vizRanges.entries()),
						currentSort: currentSort,
						shouldRenderCellFunction: 'Function that determines cell rendering (rowspan logic)',
						renderingContext: {
							totalRows: displayPivotData.rows.length,
							totalColumns: displayPivotData.columns.length,
							hasPivots: pivots.length > 0,
							hasSubtotals: subtotals,
							isPaginated: serverSidePaginated
						}
					},
					null,
					2
				)}</pre>
		</details>
	</div>
{/if} -->

<div class="hidden">
	{@render children?.()}
</div>

<style>
	/*
	 * Scrollbars that hide until used give no sign that a table has more rows than it shows.
	 * Browsers ignore the styles below while the standard properties are set, as base.css does.
	 */
	@supports selector(::-webkit-scrollbar) {
		.row-scroller {
			scrollbar-width: auto;
			scrollbar-color: auto;
		}
	}

	.row-scroller::-webkit-scrollbar {
		width: 8px;
		height: 8px;
	}

	.row-scroller::-webkit-scrollbar-thumb {
		background: rgb(125 125 125 / 0.45);
		border-radius: 8px;
	}

	.row-scroller::-webkit-scrollbar-thumb:hover {
		background: rgb(125 125 125 / 0.7);
	}

	.row-scroller::-webkit-scrollbar-corner {
		background: transparent;
	}

	/* The table keeps its own place when rows above it turn out taller than expected (row-window). */
	.row-scroller {
		overflow-anchor: none;
	}

	@media print {
		.row-scroller {
			max-height: none !important;
			overflow: visible;
		}

		.row-scroller :global(thead) {
			position: static;
			box-shadow: none;
		}
	}

	.row-gap {
		background-image: linear-gradient(to top, var(--theme-table-row-border) 1px, transparent 1px);
		background-size: 100% var(--row-height);
	}
</style>
