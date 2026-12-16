import { beforeEach, describe, expect, it, vi } from "vitest";

import { downloadFileFromBlob } from "../dom";
import { createDeferredPromise } from "../promise";

import { buildExcelAutoFilterRef, buildExcelSheetData, downloadExcelFile, downloadExcelWorkbook, resolveExcelSheetNames } from "./excel";

const toFileMock = vi.hoisted(() => vi.fn());
const toBlobMock = vi.hoisted(() => vi.fn());
const writeXlsxFileMock = vi.hoisted(() =>
	vi.fn(() => ({
		toFile: toFileMock,
		toBlob: toBlobMock
	}))
);

vi.mock("write-excel-file/browser", () => ({
	default: writeXlsxFileMock
}));
vi.mock("../dom", () => ({ downloadFileFromBlob: vi.fn() }));

describe("shared/lib/excel", () => {
	beforeEach(() => {
		writeXlsxFileMock.mockClear();
		toFileMock.mockReset();
		toFileMock.mockResolvedValue(undefined);
		toBlobMock.mockReset();
		vi.mocked(downloadFileFromBlob).mockReset();
	});

	it("после отмены во время кодирования не скачивает готовый Blob", async () => {
		const controller = new AbortController();
		const pending = createDeferredPromise<Blob>();
		toBlobMock.mockReturnValueOnce(pending.promise);
		const task = downloadExcelWorkbook({
			fileName: "report.xlsx",
			signal: controller.signal,
			sheets: [{ name: "Данные", columns: [{ id: "value", header: "Значение" }], rows: [{ value: 1 }] }]
		});
		expect(toBlobMock).toHaveBeenCalledOnce();
		controller.abort();
		pending.resolve(new Blob(["xlsx"]));
		await expect(task).rejects.toMatchObject({ name: "AbortError" });
		expect(downloadFileFromBlob).not.toHaveBeenCalled();
		expect(toFileMock).not.toHaveBeenCalled();
	});

	it("скачивает Blob при активном signal и передаёт его из однолистового API", async () => {
		const controller = new AbortController();
		const blob = new Blob(["xlsx"]);
		toBlobMock.mockResolvedValueOnce(blob);
		await downloadExcelFile({
			fileName: "report.xlsx",
			signal: controller.signal,
			columns: [{ id: "value", header: "Значение" }],
			rows: [{ value: 1 }]
		});
		expect(downloadFileFromBlob).toHaveBeenCalledExactlyOnceWith("report.xlsx", blob);
		expect(toFileMock).not.toHaveBeenCalled();
	});

	it("не начинает кодирование с уже отменённым signal", async () => {
		const controller = new AbortController();
		controller.abort();
		await expect(downloadExcelWorkbook({ fileName: "report.xlsx", sheets: [], signal: controller.signal })).rejects.toMatchObject({
			name: "AbortError"
		});
		expect(writeXlsxFileMock).not.toHaveBeenCalled();
		expect(downloadFileFromBlob).not.toHaveBeenCalled();
	});

	it("формирует header с жирным шрифтом и нижней серой рамкой", () => {
		const sheetData = buildExcelSheetData({
			columns: [{ id: "AMOUNT", header: "Сумма", type: Number, format: "#,##0.0" }],
			rows: [{ AMOUNT: 123.4 }]
		});

		expect(sheetData[0]?.[0]).toMatchObject({
			type: String,
			value: "Сумма",
			fontWeight: "bold",
			bottomBorderStyle: "thin",
			bottomBorderColor: "#D9D9D9"
		});
		expect(sheetData[1]?.[0]).toMatchObject({
			type: Number,
			value: 123.4,
			format: "#,##0.0"
		});
	});

	it("считает диапазон autoFilter", () => {
		expect(buildExcelAutoFilterRef(1, 2)).toBe("A1:A2");
		expect(buildExcelAutoFilterRef(28, 10)).toBe("A1:AB10");
	});

	it("нормализует ограничения и конфликты имён листов", () => {
		expect(resolveExcelSheetNames(["Продажи/Россия", "продажи россия", "", "Очень длинное название отчёта за период 2026"])).toEqual([
			"Продажи Россия",
			"продажи россия (2)",
			"Лист 3",
			"Очень длинное название отчёта з"
		]);
	});

	it.for(["Asia/Yekaterinburg", "America/New_York"])(
		"сохраняет дату и время таблицы при экспорте в XLSX в зоне %s",
		(zone, { onTestFinished }) => {
			// В UTC прямую передачу локального Date невозможно отличить от правильной записи.
			vi.stubEnv("TZ", zone);
			onTestFinished(() => {
				vi.unstubAllEnvs();
			});

			const localDate = new Date(2026, 11, 16, 23, 30);
			const sheet = buildExcelSheetData({
				columns: [
					{ id: "DATE", header: "Дата", type: Date, format: "dd.mm.yyyy" },
					{ id: "TIME", header: "Время", format: "hh:mm" }
				],
				rows: [
					{ DATE: "/Date(1797379200000)/", TIME: localDate },
					{ DATE: "datetime'2026-03-03T18:03:50.327'" },
					{ DATE: "PT2H30M" },
					{ DATE: "ошибка", TIME: new Date(Number.NaN) }
				]
			});

			expect(sheet[1]?.[0]).toMatchObject({ value: new Date("2026-12-16T00:00:00Z"), type: Date, format: "dd.mm.yyyy" });
			expect(sheet[1]?.[1]).toMatchObject({ value: new Date("2026-12-16T23:30:00Z") });
			expect(sheet[2]?.[0]).toMatchObject({ value: new Date("2026-03-03T18:03:50.327Z") });
			expect(sheet[3]?.[0]).toMatchObject({ value: new Date("1970-01-01T02:30:00Z") });
			expect(sheet[4]).toMatchObject([{ value: undefined }, { value: undefined }]);
			expect(localDate).toEqual(new Date(2026, 11, 16, 23, 30));
		}
	);

	it("передает autoFilter feature в write-excel-file", async () => {
		await downloadExcelFile({
			fileName: "export.xlsx",
			autoFilter: true,
			columns: [
				{ id: "A", header: "A" },
				{ id: "B", header: "B" }
			],
			rows: [{ A: "1", B: "2" }]
		});

		const options = (writeXlsxFileMock.mock.calls[0] as unknown[] | undefined)?.[1] as
			| {
					features?: Array<{
						files?: {
							transform?: Record<string, { transform?: (content: string, options: unknown, properties: unknown) => string }>;
						};
					}>;
			  }
			| undefined;
		const transform = options?.features?.[0]?.files?.transform?.["xl/worksheets/sheet{id}.xml"]?.transform;

		expect(typeof transform).toBe("function");
		expect(transform?.("<worksheet><sheetData></sheetData></worksheet>", {}, { sheetIndex: 0, sheetId: "1" })).toContain(
			'<autoFilter ref="A1:B2"/>'
		);
		expect(toFileMock).toHaveBeenCalledWith("export.xlsx");
	});

	it("формирует отдельные листы и диапазоны autoFilter одной книги", async () => {
		await downloadExcelWorkbook({
			fileName: "charts.xlsx",
			sheets: [
				{
					name: "График/1",
					columns: [{ id: "DATE", header: "Дата" }],
					rows: [{ DATE: "2026-01-01" }],
					autoFilter: true
				},
				{
					name: "График 2",
					columns: [
						{ id: "DATE", header: "Дата" },
						{ id: "VALUE", header: "Значение", type: Number }
					],
					rows: [
						{ DATE: "2026-01-01", VALUE: 10 },
						{ DATE: "2026-01-02", VALUE: 20 }
					],
					autoFilter: true
				}
			]
		});

		const sheets = (writeXlsxFileMock.mock.calls[0] as unknown[] | undefined)?.[0] as
			Array<{ sheet?: string; data?: unknown[]; columns?: Array<{ width?: number }> }> | undefined;
		expect(sheets?.map((sheet) => sheet.sheet)).toEqual(["График 1", "График 2"]);
		expect(sheets?.map((sheet) => sheet.data?.length)).toEqual([2, 3]);

		const options = (writeXlsxFileMock.mock.calls[0] as unknown[] | undefined)?.[1] as
			| {
					features?: Array<{
						files?: {
							transform?: Record<
								string,
								{ transform?: (content: string, options: unknown, properties: { sheetIndex: number }) => string }
							>;
						};
					}>;
			  }
			| undefined;
		const transform = options?.features?.[0]?.files?.transform?.["xl/worksheets/sheet{id}.xml"]?.transform;
		const content = "<worksheet><sheetData></sheetData></worksheet>";

		expect(transform?.(content, {}, { sheetIndex: 0 })).toContain('<autoFilter ref="A1:A2"/>');
		expect(transform?.(content, {}, { sheetIndex: 1 })).toContain('<autoFilter ref="A1:B3"/>');
		expect(toFileMock).toHaveBeenCalledWith("charts.xlsx");
	});
});
