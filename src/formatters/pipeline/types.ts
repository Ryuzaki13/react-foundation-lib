import { type TableFormulaCompiledExecutor, type TableFormulaDependency, type TableFormulaRowData } from "../../formulas";
import { type ColumnRole, type ScalarMetaType } from "../../metadata/metadataTypes";
import { type State } from "../../types";
import { type VALUE_STATE_EMPTY, type VALUE_STATE_NONE } from "../../types/valueStateConstants";
import { type ThresholdDefinition } from "../valueState/types";
import { type VALUE_STATE_RESOLVER_KIND_FIXED, type VALUE_STATE_RESOLVER_KIND_THRESHOLD } from "../valueState/valueStateResolverConstants";

import {
	type FORMATTERS_PIPELINE_VERSION,
	type PIPELINE_FORMATTER_NORMALIZE_LEADING_ZEROS,
	type PIPELINE_FORMATTER_ROW_BASED_OVERRIDE,
	type PIPELINE_FORMATTER_RESOLVE_VALUE_STATE,
	type PIPELINE_FORMATTER_TYPED_VALUE_FORMAT,
	type PIPELINE_ICON_POSITION_LEFT,
	type PIPELINE_ICON_POSITION_RIGHT,
	type PIPELINE_OVERRIDE_MODE_FIELD,
	type PIPELINE_OVERRIDE_MODE_FORMULA,
	type PIPELINE_STATE_SOURCE_VALUE,
	type PIPELINE_NODE_SOURCE,
	type PIPELINE_NODE_SINK,
	type PIPELINE_ROW_KIND_PLAIN,
	type PIPELINE_ROW_KIND_TREE,
	type PIPELINE_ROW_KIND_GROUP,
	type PIPELINE_ROW_KIND_TOTALS,
	type PIPELINE_STATE_SOURCE_FORMULA
} from "./formattersPipelineConstants";

/**
 * Идентификаторы поддерживаемых форматтеров pipeline.
 */
export type FormattersPipelineFormatterId =
	| typeof PIPELINE_FORMATTER_NORMALIZE_LEADING_ZEROS
	| typeof PIPELINE_FORMATTER_ROW_BASED_OVERRIDE
	| typeof PIPELINE_FORMATTER_RESOLVE_VALUE_STATE
	| typeof PIPELINE_FORMATTER_TYPED_VALUE_FORMAT;

/**
 * Позиция иконки относительно текстового значения.
 */
export type FormattersPipelineIconPosition = typeof PIPELINE_ICON_POSITION_LEFT | typeof PIPELINE_ICON_POSITION_RIGHT;

/**
 * Настройки отображения иконки для форматтера состояния.
 */
export type FormattersPipelineValueStateIconSettings = {
	enabled?: boolean;
	showValue?: boolean;
	position?: FormattersPipelineIconPosition;
};

/**
 * Конфигурация резолвера фиксированных значений.
 */
export type FormattersPipelineFixedValueStateConfig = {
	kind: typeof VALUE_STATE_RESOLVER_KIND_FIXED;
	entries: Record<string, State>;
	fallbackState?: State;
};

/**
 * Конфигурация порогового резолвера.
 */
export type FormattersPipelineThresholdValueStateConfig = {
	kind: typeof VALUE_STATE_RESOLVER_KIND_THRESHOLD;
	thresholds: Array<number | ThresholdDefinition>;
	states: State[];
	invalidState?: State;
};

/**
 * Единый контракт конфигурации state-форматтера.
 */
export type FormattersPipelineValueStateResolverConfig =
	FormattersPipelineFixedValueStateConfig | FormattersPipelineThresholdValueStateConfig;

/**
 * Настройки форматтера `normalizeLeadingZeros`.
 */
export type FormattersPipelineNormalizeLeadingZerosConfig = {
	fixed?: number;
};

/**
 * Настройки форматтера `rowBasedOverride` (подмена по полю строки).
 */
export type FormattersPipelineRowBasedOverrideFieldConfig = {
	mode: typeof PIPELINE_OVERRIDE_MODE_FIELD;
	fieldKey: string;
	fallbackToRaw?: boolean;
};

/**
 * Настройки форматтера `rowBasedOverride` (подмена через формулу отдельного реестра).
 */
export type FormattersPipelineRowBasedOverrideFormulaConfig = {
	mode: typeof PIPELINE_OVERRIDE_MODE_FORMULA;
	formulaId: string;
	dependencyIds?: string[];
	fallbackToRaw?: boolean;
};

/**
 * Единый контракт конфигурации форматтера `rowBasedOverride`.
 */
export type FormattersPipelineRowBasedOverrideConfig =
	FormattersPipelineRowBasedOverrideFieldConfig | FormattersPipelineRowBasedOverrideFormulaConfig;

/**
 * Узел форматтера `normalizeLeadingZeros`.
 */
export type FormattersPipelineNormalizeLeadingZerosNode = {
	id: string;
	type: typeof PIPELINE_FORMATTER_NORMALIZE_LEADING_ZEROS;
	position: {
		x: number;
		y: number;
	};
	config?: FormattersPipelineNormalizeLeadingZerosConfig;
};

/**
 * Узел форматтера `rowBasedOverride`.
 */
export type FormattersPipelineRowBasedOverrideNode = {
	id: string;
	type: typeof PIPELINE_FORMATTER_ROW_BASED_OVERRIDE;
	position: {
		x: number;
		y: number;
	};
	config: FormattersPipelineRowBasedOverrideConfig;
};

/** Состояние определяется по текущему значению на входе шага. */
export type FormattersPipelineValueStateValueSource = {
	kind: typeof PIPELINE_STATE_SOURCE_VALUE;
};

/**
 * Отдельный числовой расчёт состояния из реестра table formulas.
 *
 * Порядок dependencyIds задаёт аргументы ctx.value/num(index). Результат
 * используется только для состояния и иконки, без подмены значения ячейки.
 */
export type FormattersPipelineValueStateFormulaSource = {
	kind: typeof PIPELINE_STATE_SOURCE_FORMULA;
	formulaId: string;
	dependencyIds: string[];
};

/** Источник значения, по которому определяется состояние ячейки. */
export type FormattersPipelineValueStateSource = FormattersPipelineValueStateValueSource | FormattersPipelineValueStateFormulaSource;

export type FormattersPipelineResolveValueStateConfig = {
	resolver: FormattersPipelineValueStateResolverConfig;
	icon?: FormattersPipelineValueStateIconSettings;
	/** Без отдельного источника состояние определяется по текущему значению pipeline. */
	valueSource?: FormattersPipelineValueStateSource;
};

/**
 * Узел форматтера `resolveValueState`.
 */
export type FormattersPipelineResolveValueStateNode = {
	id: string;
	type: typeof PIPELINE_FORMATTER_RESOLVE_VALUE_STATE;
	position: {
		x: number;
		y: number;
	};
	config: FormattersPipelineResolveValueStateConfig;
};

/**
 * Настройки форматтера `typedValueFormat`.
 */
export type FormattersPipelineTypedValueFormatConfig = {
	/**
	 * Имя пресета числового форматирования из `shared/lib/formatters/number/presets`.
	 *
	 * Используется для колонок, чей базовый тип определяется как `number`.
	 */
	numberPresetName?: string;

	/**
	 * Имя пресета числового форматирования из `shared/lib/formatters/date/presets`.
	 *
	 * Используется для колонок, чей базовый тип определяется как `date`.
	 */
	datePresetName?: string;
	// booleanPresetName?: string;
	// stringPresetName?: string;
};

/**
 * Узел форматтера `typedValueFormat`.
 */
export type FormattersPipelineTypedValueFormatNode = {
	id: string;
	type: typeof PIPELINE_FORMATTER_TYPED_VALUE_FORMAT;
	position: {
		x: number;
		y: number;
	};
	config?: FormattersPipelineTypedValueFormatConfig;
};

/**
 * Служебный узел входа.
 */
export type FormattersPipelineSourceNode = {
	id: string;
	type: typeof PIPELINE_NODE_SOURCE;
	position: {
		x: number;
		y: number;
	};
};

/**
 * Служебный узел выхода.
 */
export type FormattersPipelineSinkNode = {
	id: string;
	type: typeof PIPELINE_NODE_SINK;
	position: {
		x: number;
		y: number;
	};
};

/**
 * Любой узел pipeline.
 */
export type FormattersPipelineNode =
	| FormattersPipelineSourceNode
	| FormattersPipelineSinkNode
	| FormattersPipelineNormalizeLeadingZerosNode
	| FormattersPipelineRowBasedOverrideNode
	| FormattersPipelineResolveValueStateNode
	| FormattersPipelineTypedValueFormatNode;

/**
 * Ребро графа pipeline.
 */
export type FormattersPipelineEdge = {
	id: string;
	source: string;
	target: string;
};

/**
 * Полный граф pipeline (вариант хранения для редактора).
 */
export type FormattersPipelineGraph = {
	nodes: FormattersPipelineNode[];
	edges: FormattersPipelineEdge[];
	viewport?: {
		x: number;
		y: number;
		zoom: number;
	};
};

/**
 * Линейный шаг плана исполнения `normalizeLeadingZeros`.
 */
export type FormattersPipelineNormalizeLeadingZerosStep = {
	id: string;
	type: typeof PIPELINE_FORMATTER_NORMALIZE_LEADING_ZEROS;
	config?: FormattersPipelineNormalizeLeadingZerosConfig;
};

/**
 * Линейный шаг плана исполнения `rowBasedOverride`.
 */
export type FormattersPipelineRowBasedOverrideStep = {
	id: string;
	type: typeof PIPELINE_FORMATTER_ROW_BASED_OVERRIDE;
	config: FormattersPipelineRowBasedOverrideConfig;
};

/**
 * Линейный шаг плана исполнения `resolveValueState`.
 */
export type FormattersPipelineResolveValueStateStep = {
	id: string;
	type: typeof PIPELINE_FORMATTER_RESOLVE_VALUE_STATE;
	config: FormattersPipelineResolveValueStateConfig;
};

/**
 * Линейный шаг плана исполнения `typedValueFormat`.
 */
export type FormattersPipelineTypedValueFormatStep = {
	id: string;
	type: typeof PIPELINE_FORMATTER_TYPED_VALUE_FORMAT;
	config?: FormattersPipelineTypedValueFormatConfig;
};

/**
 * Любой шаг линейного плана.
 */
export type FormattersPipelineStep =
	| FormattersPipelineNormalizeLeadingZerosStep
	| FormattersPipelineRowBasedOverrideStep
	| FormattersPipelineResolveValueStateStep
	| FormattersPipelineTypedValueFormatStep;

/**
 * Облегчённый план исполнения (вариант хранения для runtime).
 */
export type FormattersPipelinePlan = {
	steps: FormattersPipelineStep[];
};

/**
 * Тип строки, в контексте которой исполняется pipeline.
 *
 * Исторически `rowBasedOverride` был придуман для analytical group-строк,
 * но generic-таблицы используют тот же шаг как row-based override.
 *
 * Для обычных, древовидных и групповых строк доступны оба режима подстановки.
 * Для общих итогов применяется только формула.
 */
export type FormattersPipelineRowKind =
	typeof PIPELINE_ROW_KIND_PLAIN | typeof PIPELINE_ROW_KIND_TREE | typeof PIPELINE_ROW_KIND_GROUP | typeof PIPELINE_ROW_KIND_TOTALS;

/**
 * Конфигурация pipeline колонки.
 *
 * Поддерживается хранение:
 * - полного графа для редактора (`graph`);
 * - облегчённого линейного плана для runtime (`plan`).
 */
export type FormattersPipelineConfig = {
	version: typeof FORMATTERS_PIPELINE_VERSION;
	graph?: FormattersPipelineGraph;
	plan?: FormattersPipelinePlan;
};

/**
 * Контекст исполнения pipeline для конкретной ячейки.
 */
export type FormattersPipelineExecutionContext = {
	value: unknown;
	rowData: Record<string, unknown>;
	/**
	 * Проекция текущей динамической ячейки для формулы состояния. Потребитель
	 * может связать исходные имена показателей с текущим периодом, сохранив
	 * исходную строку для остальных шагов pipeline.
	 */
	valueStateFormulaRowData?: Record<string, unknown>;
	rowKind: FormattersPipelineRowKind;
	/**
	 * Совместимые производные флаги для legacy-кода.
	 *
	 * Новый код должен ориентироваться на `rowKind`.
	 *
	 * @deprecated analytical-table нужно адаптировать под rowKind
	 */
	isGroupRow: boolean;
	/**
	 * Совместимые производные флаги для legacy-кода.
	 *
	 * Новый код должен ориентироваться на `rowKind`.
	 *
	 * @deprecated analytical-table нужно адаптировать под rowKind
	 */
	isTotalsRow: boolean;
	rowLevel: number;
	groupingIds: readonly string[];
	columnId: string;
};

/**
 * Иконка, которая может быть показана рядом со значением.
 */
export type FormattersPipelineValueIcon = Exclude<State, typeof VALUE_STATE_EMPTY | typeof VALUE_STATE_NONE>;

/**
 * Результат исполнения pipeline.
 */
export type FormattersPipelineExecutionResult = {
	value: unknown;
	/** Поле или формула вернули значение для этой строки, даже если оно совпало с исходным. */
	readonly rowBasedOverrideApplied?: boolean;
	state: State;
	icon?: FormattersPipelineValueIcon;
	showIcon: boolean;
	showValue: boolean;
	iconPosition: FormattersPipelineIconPosition;
	hasTypedValueFormat: boolean;
};

/**
 * Скомпилированный executor pipeline конкретной колонки.
 */
export type FormattersPipelineExecutor = {
	execute: (ctx: FormattersPipelineExecutionContext) => FormattersPipelineExecutionResult;
	hasRowBasedOverride: boolean;
	hasTypedValueFormat: boolean;
};

/**
 * Runtime-контекст колонки для типизированного форматирования.
 */
export type FormattersPipelineTypedValueContext = {
	role: ColumnRole;
	type: ScalarMetaType;
};

/**
 * Минимальный контракт поля, достаточный для runtime форматирования.
 *
 * Pipeline намеренно не знает про таблицы, графики, metadata-колонки или
 * UI-компоненты. Любой потребитель передаёт свой исходный объект, если он
 * содержит этот набор полей.
 */
export type FormattersPipelineRuntimeField = FormattersPipelineTypedValueContext & {
	/** Стабильный идентификатор поля в строке данных. */
	id: string;
	/** Сериализуемый конфиг pipeline-форматирования. */
	formattersPipeline?: FormattersPipelineConfig;
	/** Идентификатор формулы из реестра `shared/lib/formulas`. */
	formulaId?: string;
	/** Индексные зависимости формулы в порядке, в котором их читает `ctx.num(index)`. */
	formulaDependencies?: readonly TableFormulaDependency[];
	/** Признак чисто вычисляемого поля без безопасного fallback к raw value. */
	purelyDerived?: boolean;
	/** Признак, что нулевое значение после вычисления нужно скрывать как пустое. */
	emptyWhenZero?: boolean;
	/** Признак, что UI может показывать tooltip при переполнении значения. */
	overflowTooltip?: boolean;
	/** Скомпилированный executor формулы, заполняется на этапе сборки runtime. */
	formulaExecutor?: TableFormulaCompiledExecutor;
	/** Скомпилированный executor pipeline, заполняется на этапе сборки runtime. */
	formattersPipelineExecutor?: FormattersPipelineExecutor;
};

/**
 * Снимок runtime-полей по идентификаторам.
 *
 * Карта может создаваться заново, но сами поля остаются исходными объектами
 * потребителя и не пересобираются runtime-слоем.
 */
export type FormattersPipelineRuntimeFields<TField extends FormattersPipelineRuntimeField = FormattersPipelineRuntimeField> = Readonly<
	Record<string, Readonly<TField>>
>;

/**
 * Нормализованный display-result после формулы, pipeline и fallback-форматирования.
 */
export type FormattersPipelineDisplayValue = {
	/** Финальное значение, готовое к отрисовке. */
	value: unknown;
	/** Семантическое состояние значения. */
	state: State;
	/** Иконка состояния, если она нужна. */
	icon?: FormattersPipelineValueIcon;
	/** Нужно ли отрисовывать иконку. */
	showIcon: boolean;
	/** Нужно ли отрисовывать текстовое значение. */
	showValue: boolean;
	/** Позиция иконки относительно значения. */
	iconPosition: FormattersPipelineIconPosition;
	/** Разрешён ли tooltip переполнения. */
	overflowTooltip?: boolean;
};

/**
 * Аргументы вычисления display-result для одного поля.
 */
export type FormatPipelineDisplayValueArgs<TField extends FormattersPipelineRuntimeField = FormattersPipelineRuntimeField> = {
	/** Исходное runtime-поле потребителя. */
	field?: Readonly<TField>;
	/** Raw value до применения формулы и pipeline. */
	rawValue: unknown;
	/** Данные строки, доступные формуле и pipeline. */
	rowData: TableFormulaRowData;
	/** Проекция текущего периода, доступная только формуле состояния. */
	valueStateFormulaRowData?: TableFormulaRowData;
	/** Тип строки, который определяет семантику `rowBasedOverride`. */
	rowKind: FormattersPipelineRowKind;
	/** Уровень строки, если потребитель поддерживает иерархию или группировку. */
	rowLevel?: number;
	/** Идентификаторы текущей группировки, если потребитель её поддерживает. */
	groupingIds?: readonly string[];
};
