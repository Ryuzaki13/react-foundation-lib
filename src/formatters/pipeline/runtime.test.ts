import { beforeEach, describe, expect, it } from "vitest";

import { configureTableFormulaRegistry, createTableFormulaRegistry } from "../../formulas";
import { configureRowBasedFormatterRegistry, createRowBasedFormatterRegistry } from "../rowBased";

import { formatTypedCellValue } from "./execute";
import { compileFormattersPipelineRuntime, compileFormattersPipelineRuntimeFields, formatPipelineDisplayValue } from "./runtime";
import { type FormattersPipelineRowKind, type FormattersPipelineRuntimeField } from "./types";

beforeEach(() => {
	configureTableFormulaRegistry(
		createTableFormulaRegistry([
			{
				id: "sum",
				name: "Сумма",
				description: "Складывает два значения.",
				fn: (context) => context.num(0) + context.num(1)
			}
		])
	);
});

function measureField(id: string, overrides?: Partial<FormattersPipelineRuntimeField>): FormattersPipelineRuntimeField {
	return {
		id,
		role: "measure",
		type: "decimal",
		...overrides
	};
}

function dimensionField(id: string, overrides?: Partial<FormattersPipelineRuntimeField>): FormattersPipelineRuntimeField {
	return {
		id,
		role: "dimension",
		type: "string",
		...overrides
	};
}

describe("compileFormattersPipelineRuntime", () => {
	it("компилирует поле с константой для обычной и итоговой строки", () => {
		const constant: { kind: "constant"; value: number } = { kind: "constant", value: 10 };
		const field = compileFormattersPipelineRuntime(
			measureField("CALC", { formulaId: "sum", formulaDependencies: ["AMOUNT", constant] })
		);
		constant.value = 100;

		for (const rowKind of ["plain", "group", "totals"] as const) {
			const cell = formatPipelineDisplayValue({ field, rawValue: undefined, rowData: { AMOUNT: 20 }, rowKind });
			expect(cell.value).toBe(formatTypedCellValue(30, field));
			expect(field.formulaExecutor?.({ AMOUNT: 20 })).toEqual({ ok: true, value: 30 });
		}
	});

	it("компилирует formula runtime для поля с валидной формулой и сохраняет identity", () => {
		const field = measureField("MARKUP", {
			formulaId: "sum",
			formulaDependencies: ["MP_BC", "NETWR"]
		});
		const compiled = compileFormattersPipelineRuntime(field);

		expect(compiled).toBe(field);
		expect(compiled.formulaExecutor).toBeTypeOf("function");
	});

	it("ставит безопасный formula executor, если формула не найдена", () => {
		const field = compileFormattersPipelineRuntime(
			measureField("MARKUP", {
				formulaId: "missing_formula",
				formulaDependencies: ["A", "B"]
			})
		);

		expect(field.formulaExecutor?.({ A: 1, B: 2 })).toEqual({
			ok: false,
			reason: "formula_not_found"
		});
	});

	it("компилирует pipeline с rowBasedOverride для generic-потребителей", () => {
		const field = compileFormattersPipelineRuntime(
			dimensionField("STATUS", {
				formattersPipeline: {
					version: 1,
					plan: {
						steps: [
							{
								id: "groupStep",
								type: "rowBasedOverride",
								config: {
									mode: "field",
									fieldKey: "STATUS"
								}
							}
						]
					}
				}
			})
		);

		expect(field.formattersPipelineExecutor).toBeTypeOf("object");
	});

	it("компилирует runtime один раз на снимок полей и переиспользует executors при форматировании", () => {
		const runtime = compileFormattersPipelineRuntimeFields({
			MARKUP: measureField("MARKUP", {
				formulaId: "sum",
				formulaDependencies: ["MP_BC", "NETWR"]
			})
		});

		const formulaExecutor = runtime.MARKUP?.formulaExecutor;
		expect(formulaExecutor).toBeTypeOf("function");

		const firstCell = formatPipelineDisplayValue({
			field: runtime.MARKUP,
			rawValue: undefined,
			rowData: {
				MP_BC: 100,
				NETWR: 160
			},
			rowKind: "plain"
		});
		const secondCell = formatPipelineDisplayValue({
			field: runtime.MARKUP,
			rawValue: undefined,
			rowData: {
				MP_BC: 80,
				NETWR: 100
			},
			rowKind: "plain"
		});

		expect(runtime.MARKUP?.formulaExecutor).toBe(formulaExecutor);
		expect(firstCell.value).not.toBe("");
		expect(secondCell.value).not.toBe("");
	});
});

describe("formatPipelineDisplayValue", () => {
	it("форматирует дробный результат формулы в разных типах строк без изменения исходных значений", () => {
		configureTableFormulaRegistry(
			createTableFormulaRegistry([
				{
					id: "ratio",
					name: "Отношение",
					description: "Проверяет передачу готовой доли из формулы в formatter pipeline.",
					fn: (context) => context.num(0) / context.num(1)
				}
			])
		);
		const field = compileFormattersPipelineRuntime(
			measureField("SHARE", {
				type: "int",
				formulaId: "ratio",
				formulaDependencies: ["AMOUNT", "TOTAL"],
				formattersPipeline: {
					version: 1,
					plan: { steps: [{ id: "ratio", type: "typedValueFormat", config: { numberPresetName: "ratio-percent" } }] }
				}
			})
		);
		const rowData = Object.freeze({ AMOUNT: 20, TOTAL: 100 });
		const rowKinds: readonly FormattersPipelineRowKind[] = ["plain", "group", "totals"];

		for (const rowKind of rowKinds) {
			const cell = formatPipelineDisplayValue({ field, rawValue: undefined, rowData, rowKind });

			expect(cell.value).toBe("20,00%");
			expect(cell.state).toBe("none");
			expect(field.formulaExecutor?.(rowData)).toEqual({ ok: true, value: 0.2 });
		}

		expect(rowData).toEqual({ AMOUNT: 20, TOTAL: 100 });
	});

	it.each([
		{ preset: "percent", expected: "0,20" },
		{ preset: "ratio-percent", expected: "20,00%" }
	])("сохраняет разный смысл числового preset $preset", ({ preset, expected }) => {
		const field = compileFormattersPipelineRuntime(
			measureField("SHARE", {
				formattersPipeline: {
					version: 1,
					plan: { steps: [{ id: "typed", type: "typedValueFormat", config: { numberPresetName: preset } }] }
				}
			})
		);
		const rowData = Object.freeze({ SHARE: 0.2 });

		const cell = formatPipelineDisplayValue({ field, rawValue: rowData.SHARE, rowData, rowKind: "plain" });

		expect(cell.value).toBe(expected);
		expect(rowData.SHARE).toBe(0.2);
	});

	it("возвращает пустое значение для purely-derived поля при ошибке формулы", () => {
		const runtime = compileFormattersPipelineRuntimeFields({
			MARKUP: measureField("MARKUP", {
				formulaId: "missing_formula",
				formulaDependencies: ["A", "B"],
				purelyDerived: true
			})
		});

		const cell = formatPipelineDisplayValue({
			field: runtime.MARKUP,
			rawValue: 123,
			rowData: {
				A: 1,
				B: 2
			},
			rowKind: "plain"
		});

		expect(cell).toEqual({
			value: "",
			state: "none",
			showIcon: false,
			showValue: true,
			iconPosition: "left",
			overflowTooltip: false
		});
	});

	it("сохраняет raw value при ошибке формулы, если поле не purely-derived", () => {
		const runtime = compileFormattersPipelineRuntimeFields({
			MARKUP: measureField("MARKUP", {
				formulaId: "missing_formula",
				formulaDependencies: ["A", "B"]
			})
		});

		const cell = formatPipelineDisplayValue({
			field: runtime.MARKUP,
			rawValue: 123,
			rowData: {
				A: 1,
				B: 2
			},
			rowKind: "plain"
		});

		expect(cell).toEqual({
			value: formatTypedCellValue(123, { role: "measure", type: "decimal" }),
			state: "none",
			showIcon: false,
			showValue: true,
			iconPosition: "left",
			overflowTooltip: false
		});
	});

	it("использует typed fallback для measure, datetime и string", () => {
		const runtime = compileFormattersPipelineRuntimeFields({
			AMOUNT: measureField("AMOUNT"),
			DATE: dimensionField("DATE", {
				type: "datetime"
			}),
			STATUS: dimensionField("STATUS")
		});

		const amountCell = formatPipelineDisplayValue({
			field: runtime.AMOUNT,
			rawValue: 1234.5,
			rowData: {},
			rowKind: "plain"
		});
		const dateCell = formatPipelineDisplayValue({
			field: runtime.DATE,
			rawValue: "2026-03-18T00:00:00.000Z",
			rowData: {},
			rowKind: "plain"
		});
		const statusCell = formatPipelineDisplayValue({
			field: runtime.STATUS,
			rawValue: "OK",
			rowData: {},
			rowKind: "plain"
		});

		expect(amountCell.value).toBe(formatTypedCellValue(1234.5, { role: "measure", type: "decimal" }));
		expect(dateCell.value).toBe(formatTypedCellValue("2026-03-18T00:00:00.000Z", { role: "dimension", type: "datetime" }));
		expect(statusCell.value).toBe("OK");
	});

	it("применяет pipeline с resolveValueState и typedValueFormat", () => {
		const runtime = compileFormattersPipelineRuntimeFields({
			STATUS: measureField("STATUS", {
				formattersPipeline: {
					version: 1,
					plan: {
						steps: [
							{
								id: "stateStep",
								type: "resolveValueState",
								config: {
									resolver: {
										kind: "threshold",
										thresholds: [100],
										states: ["success", "warning"],
										invalidState: "none"
									},
									icon: {
										enabled: true,
										showValue: true,
										position: "right"
									}
								}
							},
							{
								id: "formatStep",
								type: "typedValueFormat"
							}
						]
					}
				},
				overflowTooltip: true
			})
		});

		const cell = formatPipelineDisplayValue({
			field: runtime.STATUS,
			rawValue: 150,
			rowData: {
				STATUS: 150
			},
			rowKind: "plain"
		});

		expect(cell).toEqual({
			value: formatTypedCellValue(150, { role: "measure", type: "decimal" }),
			state: "warning",
			icon: "warning",
			showIcon: true,
			showValue: true,
			iconPosition: "right",
			overflowTooltip: true
		});
	});

	it("скрывает нулевое значение при emptyWhenZero", () => {
		const runtime = compileFormattersPipelineRuntimeFields({
			AMOUNT: measureField("AMOUNT", {
				emptyWhenZero: true
			})
		});

		const cell = formatPipelineDisplayValue({
			field: runtime.AMOUNT,
			rawValue: 0,
			rowData: {},
			rowKind: "plain"
		});

		expect(cell).toEqual({
			value: "",
			state: "none",
			showIcon: false,
			showValue: true,
			iconPosition: "left",
			overflowTooltip: false
		});
	});

	it("не скрывает ненулевое значение при emptyWhenZero", () => {
		const runtime = compileFormattersPipelineRuntimeFields({
			AMOUNT: measureField("AMOUNT", {
				emptyWhenZero: true
			})
		});

		const cell = formatPipelineDisplayValue({
			field: runtime.AMOUNT,
			rawValue: 42,
			rowData: {},
			rowKind: "plain"
		});

		expect(cell).toEqual({
			value: formatTypedCellValue(42, { role: "measure", type: "decimal" }),
			state: "none",
			showIcon: false,
			showValue: true,
			iconPosition: "left",
			overflowTooltip: false
		});
	});

	it.each([
		{ replacement: "Итого по группе", expected: "Итого по группе" },
		{ replacement: "00123", expected: "00123" },
		{ replacement: 42, expected: "42" },
		{ replacement: 0, expected: "0" },
		{ replacement: false, expected: "false" },
		{ replacement: "", expected: "" },
		{ replacement: null, expected: "42,0" }
	])("отличает подстановку $replacement в группе от возврата к исходному числу", ({ replacement, expected }) => {
		const field = compileFormattersPipelineRuntime(
			measureField("AMOUNT", {
				formattersPipeline: {
					version: 1,
					plan: { steps: [{ id: "label", type: "rowBasedOverride", config: { mode: "field", fieldKey: "LABEL" } }] }
				}
			})
		);

		const cell = formatPipelineDisplayValue({ field, rawValue: 42, rowData: { LABEL: replacement }, rowKind: "group" });

		expect(cell.value).toBe(expected);
	});

	it("в колонке даты показывает подпись группы и оставляет ячейку пустой без подписи и fallback", () => {
		const field = compileFormattersPipelineRuntime(
			dimensionField("DATE", {
				type: "datetime",
				formattersPipeline: {
					version: 1,
					plan: {
						steps: [
							{ id: "label", type: "rowBasedOverride", config: { mode: "field", fieldKey: "LABEL", fallbackToRaw: false } }
						]
					}
				}
			})
		);
		const rawValue = "2026-12-16";

		const group = formatPipelineDisplayValue({ field, rawValue, rowData: { LABEL: "За год" }, rowKind: "group" });
		const missing = formatPipelineDisplayValue({ field, rawValue, rowData: {}, rowKind: "group" });

		expect(group.value).toBe("За год");
		expect(missing.value).toBe("");
	});

	it("сохраняет результат формулы без формата колонки только в группе и учитывает fallback каждой строки", ({ onTestFinished }) => {
		configureRowBasedFormatterRegistry(
			createRowBasedFormatterRegistry([
				{
					id: "read-amount",
					name: "Сумма строки",
					description: "Читает сумму из зависимого поля строки.",
					fn: (context) => context.value(0)
				}
			])
		);
		onTestFinished(() => configureRowBasedFormatterRegistry(createRowBasedFormatterRegistry([])));

		const field = compileFormattersPipelineRuntime(
			measureField("AMOUNT", {
				formattersPipeline: {
					version: 1,
					plan: {
						steps: [
							{
								id: "amount",
								type: "rowBasedOverride",
								config: { mode: "formula", formulaId: "read-amount", dependencyIds: ["total"] }
							}
						]
					}
				}
			})
		);
		const rowData = Object.freeze({ amount: 10, total: 99 });
		const args = { field, rawValue: rowData.amount, rowData };
		const unreadableRow = {
			get total(): never {
				throw new Error("Не удалось прочитать сумму");
			}
		};

		expect(formatPipelineDisplayValue({ ...args, rowKind: "group" }).value).toBe("99");
		expect(formatPipelineDisplayValue({ ...args, rowKind: "group", rowData: {} }).value).toBe("10,0");
		expect(formatPipelineDisplayValue({ ...args, rowKind: "group", rowData: unreadableRow }).value).toBe("10,0");

		for (const rowKind of ["plain", "tree", "totals"] as const) {
			expect(formatPipelineDisplayValue({ ...args, rowKind }).value).toBe("99,0");
		}
	});

	it("применяет состояние и явный типизированный формат после групповой подстановки", () => {
		const field = compileFormattersPipelineRuntime(
			measureField("SHARE", {
				formattersPipeline: {
					version: 1,
					plan: {
						steps: [
							{ id: "share", type: "rowBasedOverride", config: { mode: "field", fieldKey: "GROUP_SHARE" } },
							{
								id: "state",
								type: "resolveValueState",
								config: {
									resolver: { kind: "threshold", thresholds: [0.5], states: ["warning", "success"] },
									icon: { enabled: true }
								}
							},
							{ id: "ratio", type: "typedValueFormat", config: { numberPresetName: "ratio-percent" } }
						]
					}
				}
			})
		);

		const cell = formatPipelineDisplayValue({ field, rawValue: 1, rowData: { GROUP_SHARE: 0.2 }, rowKind: "group" });

		expect(cell).toMatchObject({ value: "20,00%", state: "warning", showIcon: true, icon: "warning" });
	});

	it("применяет rowBasedOverride(field) для plain-строки generic-потребителя", () => {
		const runtime = compileFormattersPipelineRuntimeFields({
			STATUS: dimensionField("STATUS", {
				formattersPipeline: {
					version: 1,
					plan: {
						steps: [
							{
								id: "groupStep",
								type: "rowBasedOverride",
								config: {
									mode: "field",
									fieldKey: "STATUS_LABEL"
								}
							}
						]
					}
				}
			})
		});

		const cell = formatPipelineDisplayValue({
			field: runtime.STATUS,
			rawValue: "RAW",
			rowData: {
				STATUS_LABEL: "PLAIN_LABEL"
			},
			rowKind: "plain"
		});

		expect(cell).toEqual({
			value: "PLAIN_LABEL",
			state: "none",
			showIcon: false,
			showValue: true,
			iconPosition: "left",
			overflowTooltip: false
		});
	});

	it("не применяет rowBasedOverride для totals-контекста", () => {
		const runtime = compileFormattersPipelineRuntimeFields({
			STATUS: dimensionField("STATUS", {
				formattersPipeline: {
					version: 1,
					plan: {
						steps: [
							{
								id: "groupStep",
								type: "rowBasedOverride",
								config: {
									mode: "field",
									fieldKey: "STATUS_LABEL"
								}
							}
						]
					}
				}
			})
		});

		const cell = formatPipelineDisplayValue({
			field: runtime.STATUS,
			rawValue: "RAW",
			rowData: {
				STATUS_LABEL: "TOTALS_LABEL"
			},
			rowKind: "totals"
		});

		expect(cell).toEqual({
			value: "RAW",
			state: "none",
			showIcon: false,
			showValue: true,
			iconPosition: "left",
			overflowTooltip: false
		});
	});
});
