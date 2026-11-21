/** Контекст одной операции; сигнал отменяется также при ошибке источника или приёмника. */
export type ZipStreamContext = {
	readonly signal: AbortSignal;
	readonly maxInputChunkBytes: number;
};

export type ZipStreamSource = Blob | ReadableStream<Uint8Array<ArrayBuffer>>;

/** Описание файла не должно запускать получение содержимого до вызова open. */
export type ZipStreamEntry = {
	readonly filename: string;
	/** Точный размер несжатого содержимого, если известен; проверяется при чтении. */
	readonly size?: number;
	readonly compression?: "store" | "deflate";
	readonly open: (context: ZipStreamContext) => ZipStreamSource | Promise<ZipStreamSource>;
};

export type ZipEntrySource = (context: ZipStreamContext) => Iterable<ZipStreamEntry> | AsyncIterable<ZipStreamEntry>;

/** Байтовые бюджеты ограничивают ресурсы модуля, а не общую память браузера. */
export type WriteZipLimits = {
	readonly maxInputChunkBytes: number;
	readonly maxBufferedBytes: number;
	readonly maxFooterBytes: number;
	readonly maxEntries: number;
	readonly maxFileBytes: number;
	readonly maxArchiveBytes: number;
};

export type WriteZipOptions = {
	readonly signal?: AbortSignal;
	readonly compression?: "store" | "deflate";
	readonly limits?: Partial<WriteZipLimits>;
};

/** Успех означает запись всего ZIP и успешное закрытие приёмника. */
export type ZipWriteResult = {
	readonly fileCount: number;
	readonly inputBytes: number;
	readonly archiveBytes: number;
};
