import { createTableExcelColumn, type ExcelCellStyle, type ResolvedExcelTable, type TableExcelColumnDescriptor } from "../../excel";
import { type AnalyticalModelRow, type AnalyticalTableModel } from "../types";

/** Текстовая колонка дерева задаётся явно: React-renderer не является источником Excel-значений. */
export type AnalyticalTableExcelHierarchy<TOriginal = unknown> = Readonly<{
	columnId: string;
	getLabel: (row: AnalyticalModelRow<TOriginal>) => string;
	totalLabel?: string;
}>;

export type ResolveAnalyticalTableExcelExportOptions<TOriginal = unknown> = Readonly<{
	/** Полная модель свежего снимка; загрузка и авторизация остаются у вызывающего сценария. */
	model: AnalyticalTableModel<TOriginal>;
	/** Порядок и typed pipeline экспорта. width задаётся в единицах Excel, не в CSS-пикселях. */
	columns: readonly TableExcelColumnDescriptor[];
	includeGrandTotals?: boolean;
	hierarchy?: AnalyticalTableExcelHierarchy<TOriginal>;
}>;

/**
 * Готовит все отобранные строки модели для существующего Excel writer.
 *
 * Раскрытие не ограничивает выгрузку. Значения мер и дат читаются до display-форматирования;
 * Excel-маски выбирает общий createTableExcelColumn. В частности, проценты не масштабируются.
 */
export function resolveAnalyticalTableExcelExport<T>(options: ResolveAnalyticalTableExcelExportOptions<T>): ResolvedExcelTable {
	const { model, hierarchy, includeGrandTotals = false } = options;
	const columnIds = new Set(options.columns.map((column) => column.id));
	if (columnIds.size !== options.columns.length) throw new Error("Идентификаторы столбцов Excel должны быть уникальны.");
	if (hierarchy && !columnIds.has(hierarchy.columnId)) {
		throw new Error(`Колонка иерархии отсутствует в Excel-выгрузке: ${hierarchy.columnId}`);
	}

	const columns = options.columns.map((descriptor) => {
		const column = createTableExcelColumn(descriptor);
		// Подпись может заменить числовой identity: её нельзя затем преобразовывать обратно в Number.
		return column.id === hierarchy?.columnId ? { ...column, type: String, format: undefined } : column;
	});
	const rows: ResolvedExcelTable["rows"] = [];
	const cellStyles: Record<string, ExcelCellStyle | undefined>[] = [];

	for (const row of model.flatRows) {
		rows.push(
			Object.fromEntries(
				columns.map((column) => [column.id, column.id === hierarchy?.columnId ? hierarchy.getLabel(row) : row.values[column.id]])
			)
		);
		const isSummary = row.kind === "group" || row.isExpandable;
		const summaryStyle: ExcelCellStyle | undefined = isSummary ? { fontWeight: "bold" } : undefined;
		cellStyles.push(
			Object.fromEntries(
				columns.map((column) => [
					column.id,
					column.id === hierarchy?.columnId ? { ...summaryStyle, indent: row.level } : summaryStyle
				])
			)
		);
	}

	if (includeGrandTotals && model.grandTotals) {
		const totals = model.grandTotals;
		rows.push(
			Object.fromEntries(
				columns.map((column) => [
					column.id,
					column.id === hierarchy?.columnId && hierarchy.totalLabel !== undefined ? hierarchy.totalLabel : totals[column.id]
				])
			)
		);
		cellStyles.push(Object.fromEntries(columns.map((column) => [column.id, { fontWeight: "bold" }])));
	}

	return { columns, rows, cellStyles };
}
