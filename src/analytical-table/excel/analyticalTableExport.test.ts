import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { buildAnalyticalTableModel, type AnalyticalSnapshot } from "..";
import { buildExcelSheetData, createExcelMatrixWorkbookBlob, type TableExcelColumnDescriptor } from "../../excel";

import { resolveAnalyticalTableExcelExport, type AnalyticalTableExcelHierarchy } from "./index";

type Original = Readonly<{ label: string }>;
const date = new Date(2026, 11, 8);
const snapshot: AnalyticalSnapshot<Original> = {
	rows: Object.freeze([
		Object.freeze({
			id: "first",
			original: { label: "Первая запись" },
			values: Object.freeze({ identity: 1001, unit: "Отдел", amount: 1234.5, percent: 50.25, date, text: "00123" })
		}),
		{
			id: "child",
			parentId: "first",
			original: { label: "Детализация" },
			values: { identity: 1002, amount: null, percent: undefined }
		},
		{ id: "second", original: { label: "Вторая запись" }, values: { identity: 1003, unit: "Отдел", amount: 2000, percent: 75 } }
	])
};
const model = buildAnalyticalTableModel({
	snapshot,
	columns: [{ id: "identity" }, { id: "amount", aggregate: "sum" }, { id: "percent" }, { id: "date" }, { id: "text" }],
	state: { grouping: [{ id: "unit", keyColumnIds: ["unit"] }] }
});
const columns: readonly TableExcelColumnDescriptor[] = Object.freeze([
	Object.freeze({ id: "identity", header: "Наименование", odataType: "long" }),
	{
		id: "percent",
		header: "Процент",
		odataType: "decimal",
		formattersPipeline: {
			version: 1,
			plan: { steps: [{ id: "typed", type: "typedValueFormat", config: { numberPresetName: "percent" } }] }
		}
	},
	{ id: "amount", header: "Сумма", odataType: "decimal" },
	{
		id: "date",
		header: "Дата",
		odataType: "datetime",
		formattersPipeline: { version: 1, plan: { steps: [{ id: "typed", type: "typedValueFormat", config: { datePresetName: "date" } }] } }
	},
	{ id: "text", header: "Код", odataType: "string" }
]);
const hierarchy: AnalyticalTableExcelHierarchy<Original> = {
	columnId: "identity",
	getLabel: (row) => row.original?.label ?? String(row.values.unit),
	totalLabel: "Итого"
};

describe("Excel-проекция аналитической таблицы", () => {
	it("сохраняет native значения и заданный порядок; маска percent не масштабирует число 0–100", () => {
		const table = resolveAnalyticalTableExcelExport({ model, columns });
		expect(table.columns.map((column) => column.id)).toEqual(["identity", "percent", "amount", "date", "text"]);
		expect(table.columns[1]).toMatchObject({ type: Number, format: "#,##0.00", width: undefined });
		expect(table.rows[1]).toEqual({ identity: 1001, percent: 50.25, amount: 1234.5, date, text: "00123" });
		const sheet = buildExcelSheetData(table);
		expect(sheet[2]?.[1]).toMatchObject({ value: 50.25, type: Number, format: "#,##0.00" });
		expect(sheet[2]?.[2]).toMatchObject({ value: 1234.5, type: Number });
		expect(sheet[2]?.[3]).toMatchObject({ value: new Date("2026-12-08T00:00:00Z"), type: Date, format: "dd.mm.yyyy" });
		expect(sheet[2]?.[4]).toMatchObject({ value: "00123", type: String });
		expect(snapshot.rows[0].values.identity).toBe(1001);
	});

	it("выгружает свёрнутых детей, текстовые подписи дерева и готовые итоги, не мутируя модель", () => {
		const table = resolveAnalyticalTableExcelExport({ model, columns, hierarchy, includeGrandTotals: true });
		expect(model.visibleRows).toHaveLength(1);
		expect(table.rows.map((row) => row.identity)).toEqual(["Отдел", "Первая запись", "Детализация", "Вторая запись", "Итого"]);
		expect(table.columns[0]).toMatchObject({ type: String, format: undefined });
		expect(table.cellStyles?.map((styles) => styles.identity?.indent)).toEqual([0, 1, 2, 1, undefined]);
		expect(table.cellStyles?.[0].amount).toEqual({ fontWeight: "bold" });
		expect(table.cellStyles?.[1].identity).toEqual({ fontWeight: "bold", indent: 1 });
		expect(table.cellStyles?.[2].identity).toEqual({ indent: 2 });
		expect(table.rows.at(-1)?.amount).toBe(3234.5);
		expect(model.rowById.get("first")?.values.identity).toBe(1001);
		expect(columns[0].odataType).toBe("long");
	});

	it("не превращает null, undefined и отсутствующие raw-поля в ноль", () => {
		const table = resolveAnalyticalTableExcelExport({ model, columns });
		expect(table.rows[2]).toMatchObject({ amount: null, percent: undefined, date: undefined, text: undefined });
		expect(buildExcelSheetData(table)[3]?.slice(1)).toEqual([
			expect.objectContaining({ value: undefined }),
			expect.objectContaining({ value: undefined }),
			expect.objectContaining({ value: undefined }),
			expect.objectContaining({ value: undefined })
		]);
	});

	it("передаёт ratio-percent как маску Excel без изменения исходной доли", () => {
		const table = resolveAnalyticalTableExcelExport({
			model: buildAnalyticalTableModel({
				snapshot: { rows: [{ id: "ratio", values: { share: 0.125 } }] },
				columns: [{ id: "share" }]
			}),
			columns: [
				{
					id: "share",
					header: "Доля",
					odataType: "decimal",
					formattersPipeline: {
						version: 1,
						plan: { steps: [{ id: "typed", type: "typedValueFormat", config: { numberPresetName: "ratio-percent" } }] }
					}
				}
			]
		});
		expect(table.columns[0]).toMatchObject({ type: Number, format: "#,##0.00%" });
		expect(table.rows[0].share).toBe(0.125);
	});

	it("сохраняет служебные поля values вне model.columns и не добавляет отключённый итог", () => {
		const table = resolveAnalyticalTableExcelExport({ model, columns: [{ id: "unit", header: "Отделение" }] });
		expect(table.rows[1].unit).toBe("Отдел");
		expect(table.rows).toHaveLength(model.flatRows.length);
		const noTotals = { ...model, grandTotals: null };
		expect(resolveAnalyticalTableExcelExport({ model: noTotals, columns, includeGrandTotals: true }).rows).toHaveLength(
			model.flatRows.length
		);
	});

	it("следует готовой фильтрации и сортировке модели", () => {
		const filteredModel = buildAnalyticalTableModel({
			snapshot: { rows: [10, 20, 30].map((amount) => ({ id: String(amount), values: { amount } })) },
			columns: [{ id: "amount", aggregate: "sum" }],
			state: { filters: [{ id: "amount", operator: "gt", value: 15 }], sorting: [{ id: "amount", desc: true }] }
		});
		const table = resolveAnalyticalTableExcelExport({
			model: filteredModel,
			columns: [{ id: "amount", header: "Сумма", odataType: "decimal" }],
			includeGrandTotals: true
		});
		expect(table.rows.map((row) => row.amount)).toEqual([30, 20, 50]);
	});

	it("отклоняет повторяющиеся колонки и подпись дерева без назначенной колонки", () => {
		expect(() => resolveAnalyticalTableExcelExport({ model, columns: [columns[0], columns[0]] })).toThrow("уникальны");
		expect(() => resolveAnalyticalTableExcelExport({ model, columns: columns.slice(1), hierarchy })).toThrow(
			"Колонка иерархии отсутствует"
		);
	});

	it("существующий writer создаёт XLSX с числами, Excel-масками, текстом и отступами", async () => {
		const table = resolveAnalyticalTableExcelExport({ model, columns, hierarchy, includeGrandTotals: true });
		const sheet = buildExcelSheetData({
			...table,
			getCellStyle: ({ rowIndex, column }) => table.cellStyles?.[rowIndex]?.[column.id]
		});
		const blob = await createExcelMatrixWorkbookBlob({ sheets: [{ name: "Аналитика", rows: sheet }] });
		const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
		const xml = strFromU8(files["xl/worksheets/sheet1.xml"]);
		const styles = strFromU8(files["xl/styles.xml"]);
		const strings = strFromU8(files["xl/sharedStrings.xml"]);
		expect(xml).toMatch(/<c\b[^>]*r="B3"[^>]*><v>50\.25<\/v><\/c>/);
		expect(xml).toMatch(/<c\b[^>]*r="C3"[^>]*><v>1234\.5<\/v><\/c>/);
		// 8 декабря 2026 года в Excel — целый день 46364. Маска даты скрыла бы дробную часть сдвинутого времени.
		expect(xml).toMatch(/<c\b[^>]*r="D3"[^>]*><v>46364<\/v><\/c>/);
		expect(xml).toMatch(/<c\b[^>]*r="C6"[^>]*><v>3234\.5<\/v><\/c>/);
		expect(styles).toContain('formatCode="#,##0.00"');
		expect(styles).toContain('formatCode="dd.mm.yyyy"');
		expect(styles).toContain('indent="2"');
		expect(strings).toContain("00123");
		expect(strings).toContain("Первая запись");
		expect(strings).toContain("Итого");
	});
});
