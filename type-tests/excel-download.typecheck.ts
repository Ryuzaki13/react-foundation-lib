import {
	type DownloadExcelFileArgs,
	type DownloadExcelWorkbookArgs,
	type DownloadResolvedExcelTableArgs,
	type DownloadResolvedExcelWorkbookArgs,
	type ResolvedExcelTable
} from "../src/excel";

const table: ResolvedExcelTable = { columns: [], rows: [] };
const signal = new AbortController().signal;
const download: DownloadExcelFileArgs = { fileName: "report.xlsx", columns: table.columns, rows: table.rows, signal };
const workbook: DownloadExcelWorkbookArgs = { fileName: "report.xlsx", sheets: [], signal };
const resolved: DownloadResolvedExcelTableArgs = { fileName: "report.xlsx", table, signal };
const resolvedWorkbook: DownloadResolvedExcelWorkbookArgs = { fileName: "report.xlsx", sheets: [{ name: "Лист", table }], signal };
void [download, workbook, resolved, resolvedWorkbook];
