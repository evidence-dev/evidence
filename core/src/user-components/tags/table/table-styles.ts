/**
 * Table Styling Logic
 *
 * This module contains styling logic for the table component,
 * with special handling for collapsible mode.
 *
 * Keeps styling rules centralized and testable.
 */

import { cn } from '../../../shadcn/utils';

// ============================================================================
// TYPES
// ============================================================================

export interface RowStyleConfig {
	rowLines: boolean;
	/** Whether this row is one of the shaded ones. */
	rowShaded: boolean;
	isCollapsibleActive: boolean;
	isCollapsibleSubtotal: boolean;
	isDataRow: boolean;
	hasRowLink: boolean;
	isTotal: boolean;
	totalPosition: 'top' | 'bottom';
}

// ============================================================================
// ROW STYLING
// ============================================================================

/**
 * Get CSS classes for a table row (<tr>).
 *
 * Handles:
 * - Row lines (borders between rows)
 * - Row shading (alternating colors)
 * - Clickable rows (links and collapsible subtotals)
 * - Total row top border
 */
export function getRowClasses(config: RowStyleConfig): string {
	return cn(
		// Row lines - disabled in collapsible mode (handled at cell level instead)
		config.rowLines && !config.isCollapsibleActive
			? 'border-(--theme-table-row-border) border-b'
			: 'border-0',

		// Row shading for data rows
		config.rowShaded && config.isDataRow ? 'bg-muted/50' : '',

		// Transition for hover effects
		'transition-colors',

		// Clickable row link
		config.hasRowLink ? 'hover:bg-(--theme-table-hover) cursor-pointer' : '',

		// Clickable collapsible subtotal - cursor only, no hover bg (would affect parent dimension columns)
		config.isCollapsibleSubtotal ? 'cursor-pointer' : '',

		// Total row border (only when at bottom)
		config.isTotal && config.totalPosition === 'bottom' ? 'border-t border-foreground/40' : ''
	);
}

// ============================================================================
// CELL EMPHASIS
// ============================================================================

export type CellEmphasis = 'total' | 'subtotal' | 'pivot';

export function getCellEmphasis(
	renderType: string | undefined,
	subtotalLevel: number,
	tableColumnIndex: number,
	columnRenderType: string | undefined
): CellEmphasis | null {
	if (renderType === 'row_total') return 'total';
	if (renderType === 'row_subtotal') {
		return tableColumnIndex >= subtotalLevel - 1 ? 'subtotal' : null;
	}
	if (columnRenderType === 'column_total' || columnRenderType === 'column_subtotal') {
		return 'pivot';
	}
	return null;
}
