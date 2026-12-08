import { buildAnalyticalTableModel } from "../src/analytical-table";
import {
	resolveAnalyticalTableExcelExport,
	type AnalyticalTableExcelHierarchy,
	type ResolveAnalyticalTableExcelExportOptions
} from "../src/analytical-table/excel";
import { type ResolvedExcelTable, type TableExcelColumnDescriptor } from "../src/excel";

const model = buildAnalyticalTableModel({
	snapshot: { rows: [{ id: "first", original: { label: "Запись" }, values: { identity: 1 } }] },
	columns: [{ id: "identity" }]
});
const columns: readonly TableExcelColumnDescriptor[] = [{ id: "identity", header: "Наименование" }];
const hierarchy: AnalyticalTableExcelHierarchy<{ label: string }> = {
	columnId: "identity",
	getLabel: (row) => row.original?.label ?? row.id
};
const options: ResolveAnalyticalTableExcelExportOptions<{ label: string }> = { model, columns, hierarchy };
const table: ResolvedExcelTable = resolveAnalyticalTableExcelExport(options);
void table;

// @ts-expect-error Параметры адаптера не позволяют заменять исходную модель.
options.model = model;
// @ts-expect-error Порядок входных колонок принадлежит вызывающему сценарию.
options.columns.push({ id: "next", header: "Следующая" });
// @ts-expect-error Callback получает исходный DTO с сохранённым типом label.
const wrong: AnalyticalTableExcelHierarchy<{ label: string }> = { columnId: "identity", getLabel: (row) => row.original?.missing ?? "" };
void wrong;
