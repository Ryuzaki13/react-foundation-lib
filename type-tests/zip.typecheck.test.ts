import {
	createZipBlob,
	writeZip,
	ZipLimitError,
	type CreateZipBlobOptions,
	type ZipFile,
	type ZipEntrySource,
	type ZipStreamEntry,
	type ZipWriteResult
} from "../src/zip";

const files: readonly ZipFile[] = [{ blob: new Blob([]), filename: "a.txt" }];
const options: CreateZipBlobOptions = { compression: "deflate", signal: new AbortController().signal };
const create: (files: readonly ZipFile[], options?: CreateZipBlobOptions) => Promise<Blob> = createZipBlob;
const result: Promise<Blob> = create(files, options);

// @ts-expect-error Имя записи обязательно, даже если Blob является File.
const withoutFilename: ZipFile = { blob: new File([], "a.txt") };
// @ts-expect-error Транспорт и чтение URL остаются у вызывающего сценария.
const withUrl: ZipFile = { blob: "https://example.com/a.txt", filename: "a.txt" };
// @ts-expect-error Публичный контракт скрывает уровни и внутренние опции fflate.
const unsupported: CreateZipBlobOptions = { compression: "gzip" };
// @ts-expect-error Контракт не допускает изменения имени записи.
files[0].filename = "b.txt";

void [result, withoutFilename, withUrl, unsupported];

const streamEntry: ZipStreamEntry = {
	filename: "a.txt",
	size: 1,
	compression: "store",
	open: ({ signal, maxInputChunkBytes }) => {
		signal.throwIfAborted();
		return new ReadableStream<Uint8Array<ArrayBuffer>>({
			start(controller) {
				controller.enqueue(new Uint8Array(Math.min(1, maxInputChunkBytes)));
				controller.close();
			}
		});
	}
};
const entries: ZipEntrySource = async function* ({ signal }) {
	signal.throwIfAborted();
	yield streamEntry;
};
const streamingResult: Promise<ZipWriteResult> = writeZip(entries, new WritableStream<Uint8Array<ArrayBuffer>>(), {
	limits: { maxBufferedBytes: 2 * 1024 * 1024 }
});
const limitError: RangeError = new ZipLimitError("maxEntries", 1, 2);

// @ts-expect-error Потоковый контракт требует ленивое открытие источника.
const eagerEntry: ZipStreamEntry = { filename: "a", blob: new Blob([]) };
// @ts-expect-error Сетевой URL не является содержимым файла.
const urlEntry: ZipStreamEntry = { filename: "a", open: () => "https://example.com/a" };
// @ts-expect-error Приёмник принимает байты, а не строки.
writeZip(entries, new WritableStream<string>());
// @ts-expect-error Список задаётся фабрикой, получающей сигнал всей операции.
writeZip([streamEntry], new WritableStream());

void [streamingResult, limitError, eagerEntry, urlEntry];
