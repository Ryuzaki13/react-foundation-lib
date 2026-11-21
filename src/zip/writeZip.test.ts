import { unzipSync, Zip } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createDeferredPromise } from "../promise";

import {
	writeZip,
	ZipLimitError,
	type WriteZipLimits,
	type ZipEntrySource,
	type ZipStreamContext,
	type ZipStreamEntry,
	type ZipStreamSource
} from "./index";

import { runInNewContext } from "node:vm";

const bytes = (value: string) => new TextEncoder().encode(value);

function sourceOf(chunks: readonly Uint8Array<ArrayBuffer>[]): ReadableStream<Uint8Array<ArrayBuffer>> {
	let index = 0;
	return new ReadableStream(
		{
			pull(controller) {
				if (index === chunks.length) controller.close();
				else controller.enqueue(chunks[index++]);
			}
		},
		{ highWaterMark: 0 }
	);
}

function captureArchive() {
	const parts: Uint8Array<ArrayBuffer>[] = [];
	const close = vi.fn();
	const abort = vi.fn();
	const destination = new WritableStream<Uint8Array<ArrayBuffer>>({
		write: (chunk) => {
			parts.push(chunk.slice());
		},
		close,
		abort
	});
	const read = async () => new Uint8Array(await new Blob(parts).arrayBuffer());
	return { destination, read, close, abort, parts };
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe("writeZip: содержимое и контракт", () => {
	it("принимает Uint8Array и ArrayBuffer из другого realm", async () => {
		const chunk: Uint8Array<ArrayBuffer> = runInNewContext("new Uint8Array([0, 1, 255])");
		expect(chunk instanceof Uint8Array).toBe(false);
		const capture = captureArchive();
		await writeZip(() => [{ filename: "a", open: () => sourceOf([chunk]) }], capture.destination);
		expect(unzipSync(await capture.read()).a).toEqual(Uint8Array.of(0, 1, 255));
	});
	it.each(["store", "deflate"] as const)("пишет Blob, File, поток и пустой файл: %s", async (compression) => {
		const capture = captureArchive();
		const content = bytes("Повторяющийся текст\n".repeat(10_000));
		const entries: ZipStreamEntry[] = [
			{ filename: "отчёт 🗂.txt", size: content.length, open: () => new Blob([content]) },
			{ filename: "данные.bin", open: () => sourceOf([Uint8Array.of(0, 255), Uint8Array.of(128, 1)]) },
			{ filename: "пустой.txt", open: () => new File([], "другое имя") }
		];

		const result = await writeZip(() => entries, capture.destination, { compression });
		const archive = await capture.read();
		const unpacked = unzipSync(archive);

		expect(Object.keys(unpacked)).toEqual(entries.map(({ filename }) => filename));
		expect(Buffer.compare(unpacked["отчёт 🗂.txt"], content)).toBe(0);
		expect(unpacked["данные.bin"]).toEqual(Uint8Array.of(0, 255, 128, 1));
		expect(unpacked["пустой.txt"]).toHaveLength(0);
		expect(result).toEqual({ fileCount: 3, inputBytes: content.length + 4, archiveBytes: archive.length });
		expect(capture.close).toHaveBeenCalledOnce();
		expect(capture.abort).not.toHaveBeenCalled();
		expect(capture.destination.locked).toBe(false);
	});

	it("создаёт пустой ZIP и не требует компрессор без файлов", async () => {
		vi.stubGlobal("CompressionStream", undefined);
		const capture = captureArchive();
		expect(await writeZip(() => [], capture.destination, { compression: "deflate" })).toEqual({
			fileCount: 0,
			inputBytes: 0,
			archiveBytes: 22
		});
		expect(unzipSync(await capture.read())).toEqual({});
	});

	it("поддерживает async generator и переопределение сжатия у записи", async () => {
		const capture = captureArchive();
		const formats: number[] = [];
		await writeZip(
			async function* () {
				yield { filename: "a", open: () => new Blob(["a"]) };
				yield { filename: "b", compression: "store", open: () => new Blob(["b"]) };
			},
			capture.destination,
			{ compression: "deflate" }
		);
		unzipSync(await capture.read(), {
			filter: ({ compression }) => {
				formats.push(compression);
				return true;
			}
		});
		expect(formats).toEqual([8, 0]);
	});

	it("проверяет метаданные до open, включая поздний дубликат", async () => {
		const capture = captureArchive();
		const open = vi.fn(() => new Blob([]));
		await expect(
			writeZip(
				() => [
					{ filename: "a", open },
					{ filename: "a", open }
				],
				capture.destination
			)
		).rejects.toThrow("Повторяющееся имя");
		expect(open).toHaveBeenCalledOnce();
		expect(capture.parts.length).toBeGreaterThan(0);
		expect(capture.abort).toHaveBeenCalledOnce();
		expect(capture.close).not.toHaveBeenCalled();
	});

	it.each(["../a", "a/b", "", "a\0b"])("не открывает недопустимое имя %j", async (filename) => {
		const open = vi.fn(() => new Blob([]));
		await expect(writeZip(() => [{ filename, open }], new WritableStream())).rejects.toBeInstanceOf(TypeError);
		expect(open).not.toHaveBeenCalled();
	});

	it.each([0, 2])("проверяет точный size у потока: %s", async (size) => {
		await expect(
			writeZip(() => [{ filename: "a", size, open: () => sourceOf([bytes("a")]) }], new WritableStream())
		).rejects.toBeInstanceOf(RangeError);
	});

	it("фиксирует метаданные перед ожидающим open", async () => {
		const opened = createDeferredPromise<ZipStreamSource>();
		const started = createDeferredPromise<void>();
		const entry = {
			filename: "a",
			size: 1,
			open: () => {
				started.resolve();
				return opened.promise;
			}
		};
		const capture = captureArchive();
		const result = writeZip(() => [entry], capture.destination);
		await started.promise;
		entry.filename = "b";
		entry.size = 2;
		opened.resolve(new Blob(["a"]));
		await result;
		expect(Object.keys(unzipSync(await capture.read()))).toEqual(["a"]);
	});

	it("не вызывает фабрику для уже занятого приёмника", async () => {
		const destination = new WritableStream();
		const writer = destination.getWriter();
		const entries = vi.fn(() => []);
		await expect(writeZip(entries, destination)).rejects.toBeInstanceOf(TypeError);
		expect(entries).not.toHaveBeenCalled();
		writer.releaseLock();
	});
});

describe("writeZip: backpressure и завершение", () => {
	it.each(["store", "deflate"] as const)(
		"не читает следующий chunk и не открывает следующий файл при медленной записи: %s",
		async (compression) => {
			const writing = createDeferredPromise<void>();
			const started = createDeferredPromise<void>();
			// Несжимаемый детерминированный вход быстро даёт output и не привязывает
			// тест к количеству повторений, которое решит буферизовать компрессор.
			const content = new Uint8Array(64 * 1024);
			let seed = 123456;
			for (let index = 0; index < content.length; index++) {
				seed ^= seed << 13;
				seed ^= seed >>> 17;
				seed ^= seed << 5;
				content[index] = seed;
			}
			const read = vi.fn((controller: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>>) => controller.enqueue(content));
			const source = new ReadableStream({ pull: read }, { highWaterMark: 0 });
			const next = vi.fn(() => new Blob([]));
			const controller = new AbortController();
			const destination = new WritableStream<Uint8Array<ArrayBuffer>>({
				write: () => {
					started.resolve();
					return writing.promise;
				}
			});
			const result = writeZip(
				() => [
					{ filename: "a", open: () => source },
					{ filename: "b", open: next }
				],
				destination,
				{ compression, signal: controller.signal }
			);
			await started.promise;
			const readsWhileBlocked = read.mock.calls.length;
			await new Promise((resolve) => setTimeout(resolve, 30));

			expect(read).toHaveBeenCalledTimes(readsWhileBlocked);
			expect(next).not.toHaveBeenCalled();
			controller.abort();
			await expect(result).rejects.toMatchObject({ name: "AbortError" });
			writing.resolve();
		}
	);

	it("передаёт блокировку выхода обратно компрессору", async () => {
		const writes: number[] = [];
		vi.stubGlobal(
			"CompressionStream",
			class {
				readonly readable: ReadableStream<Uint8Array<ArrayBuffer>>;
				readonly writable: WritableStream<Uint8Array<ArrayBuffer>>;
				constructor() {
					const stream = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
						transform(chunk, controller) {
							writes.push(chunk.byteLength);
							controller.enqueue(chunk);
						}
					});
					this.readable = stream.readable;
					this.writable = stream.writable;
				}
			}
		);
		const writing = createDeferredPromise<void>();
		const started = createDeferredPromise<void>();
		const source = new Blob([new Uint8Array(256 * 1024)]);
		const read = vi.spyOn(source, "slice");
		const controller = new AbortController();
		const result = writeZip(
			() => [{ filename: "a", open: () => source }],
			new WritableStream({
				write: () => {
					started.resolve();
					return writing.promise;
				}
			}),
			{ signal: controller.signal, compression: "deflate" }
		);
		await started.promise;
		await new Promise((resolve) => setTimeout(resolve, 30));
		expect(writes).toEqual([64 * 1024]);
		expect(read).toHaveBeenCalledOnce();
		controller.abort();
		await expect(result).rejects.toMatchObject({ name: "AbortError" });
		writing.resolve();
	});

	it("ожидает close приёмника; поздняя отмена после успеха ничего не меняет", async () => {
		const closing = createDeferredPromise<void>();
		const started = createDeferredPromise<void>();
		const controller = new AbortController();
		const abort = vi.fn();
		const destination = new WritableStream({
			close: () => {
				started.resolve();
				return closing.promise;
			},
			abort
		});
		const result = writeZip(() => [], destination, { signal: controller.signal });
		const resolved = vi.fn();
		void result.then(resolved);
		await started.promise;
		expect(resolved).not.toHaveBeenCalled();
		closing.resolve();
		const value = await result;
		controller.abort();
		await expect(result).resolves.toBe(value);
		expect(abort).not.toHaveBeenCalled();
	});
});

describe("writeZip: отмена и ошибки", () => {
	it.each(["next", "open"] as const)("обрабатывает отмену между доставкой результата %s и продолжением await", async (stage) => {
		const started = createDeferredPromise<void>();
		const pendingEntry = createDeferredPromise<IteratorResult<ZipStreamEntry>>();
		const pendingSource = createDeferredPromise<ZipStreamSource>();
		const controller = new AbortController();
		const cancel = vi.fn();
		const source = new ReadableStream<Uint8Array<ArrayBuffer>>({ cancel }, { highWaterMark: 0 });
		const open = vi.fn(() => {
			started.resolve();
			return pendingSource.promise;
		});
		const entry = { filename: "a", open };
		const entries: ZipEntrySource =
			stage === "open"
				? () => [entry]
				: () => ({
						[Symbol.asyncIterator]: () => ({
							next: () => {
								started.resolve();
								return pendingEntry.promise;
							}
						})
					});
		const result = writeZip(entries, new WritableStream(), { signal: controller.signal });
		await started.promise;
		if (stage === "open") pendingSource.resolve(source);
		else pendingEntry.resolve({ done: false, value: entry });
		queueMicrotask(() => controller.abort(null));
		await expect(result).rejects.toBe(null);
		if (stage === "open") expect(cancel).toHaveBeenCalledWith(null);
		else expect(open).not.toHaveBeenCalled();
	});

	it("очищает таймер уступки управления", async () => {
		vi.useFakeTimers();
		let now = 0;
		vi.spyOn(performance, "now").mockImplementation(() => (now += 10));
		const controller = new AbortController();
		const open = vi.fn(() => new Blob([]));
		const result = writeZip(() => [{ filename: "a", open }], new WritableStream(), { signal: controller.signal });
		expect(vi.getTimerCount()).toBe(1);
		controller.abort();
		await expect(result).rejects.toBe(controller.signal.reason);
		expect(vi.getTimerCount()).toBe(0);
		expect(open).not.toHaveBeenCalled();
	});

	it.each([null, undefined])("не подменяет причину отказа источника %s", async (reason) => {
		const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
			start(controller) {
				controller.error(reason);
			}
		});
		await expect(writeZip(() => [{ filename: "a", open: () => source }], new WritableStream())).rejects.toBe(reason);
	});

	it("не трогает источники и приёмник при заранее отменённом signal", async () => {
		const controller = new AbortController();
		controller.abort(null);
		const entries = vi.fn(() => []);
		const destination = new WritableStream({ abort: vi.fn() });
		const getWriter = vi.spyOn(destination, "getWriter");
		await expect(writeZip(entries, destination, { signal: controller.signal })).rejects.toBe(null);
		expect(entries).not.toHaveBeenCalled();
		expect(getWriter).not.toHaveBeenCalled();
	});

	it.each([new Error("Отмена"), null])("отменяет зависший next и вызывает return с сохранением причины %s", async (reason) => {
		const pending = createDeferredPromise<IteratorResult<ZipStreamEntry>>();
		const started = createDeferredPromise<void>();
		const returned = vi.fn(() => new Promise<IteratorResult<ZipStreamEntry>>(() => undefined));
		const open = vi.fn(() => new Blob([]));
		const controller = new AbortController();
		let context: ZipStreamContext | undefined;
		const entries: ZipEntrySource = (value) => {
			context = value;
			return {
				[Symbol.asyncIterator]: () => ({
					next: () => {
						started.resolve();
						return pending.promise;
					},
					return: returned
				})
			};
		};
		const capture = captureArchive();
		const result = writeZip(entries, capture.destination, { signal: controller.signal });
		await started.promise;
		controller.abort(reason);
		await expect(result).rejects.toBe(reason);
		expect(context?.signal.aborted).toBe(true);
		expect(returned).toHaveBeenCalledOnce();
		expect(capture.abort).toHaveBeenCalledWith(reason);
		pending.resolve({ done: false, value: { filename: "a", open } });
		await Promise.resolve();
		expect(open).not.toHaveBeenCalled();
	});

	it("отменяет поздний поток после зависшего open и обрабатывает отказ его cancel", async () => {
		const opened = createDeferredPromise<ZipStreamSource>();
		const started = createDeferredPromise<void>();
		const controller = new AbortController();
		const cancel = vi.fn(() => Promise.reject(new Error("Вторичная ошибка очистки")));
		const result = writeZip(
			() => [
				{
					filename: "a",
					open: () => {
						started.resolve();
						return opened.promise;
					}
				}
			],
			new WritableStream(),
			{ signal: controller.signal }
		);
		await started.promise;
		controller.abort(null);
		await expect(result).rejects.toBe(null);
		opened.resolve(new ReadableStream({ cancel }, { highWaterMark: 0 }));
		await vi.waitFor(() => expect(cancel).toHaveBeenCalledWith(null));
	});

	it("отменяет pending read и освобождает lock, не ожидая cancel источника", async () => {
		const started = createDeferredPromise<void>();
		const controller = new AbortController();
		const cancel = vi.fn(() => new Promise<void>(() => undefined));
		const source = new ReadableStream<Uint8Array<ArrayBuffer>>(
			{
				pull: () => {
					started.resolve();
				},
				cancel
			},
			{ highWaterMark: 0 }
		);
		const result = writeZip(() => [{ filename: "a", open: () => source }], new WritableStream(), { signal: controller.signal });
		await started.promise;
		controller.abort();
		await expect(result).rejects.toBe(controller.signal.reason);
		expect(cancel).toHaveBeenCalledWith(controller.signal.reason);
		expect(source.locked).toBe(false);
	});

	it.each(["write", "close"] as const)("быстро отменяет зависший %s и не меняет причину после его поздней ошибки", async (stage) => {
		const pending = createDeferredPromise<void>();
		const started = createDeferredPromise<void>();
		const controller = new AbortController();
		const destination = new WritableStream({
			[stage]: () => {
				started.resolve();
				return pending.promise;
			}
		});
		const result = writeZip(() => [], destination, { signal: controller.signal });
		await started.promise;
		controller.abort(null);
		await expect(result).rejects.toBe(null);
		expect(destination.locked).toBe(false);
		pending.reject(new Error("Поздний отказ приёмника"));
		await Promise.resolve();
		await expect(result).rejects.toBe(null);
	});

	it("ошибка приёмника прерывает ожидающий open и отменяет внутренний signal", async () => {
		const reason = new Error("Носитель отключён");
		const started = createDeferredPromise<ZipStreamContext>();
		const sink = createDeferredPromise<WritableStreamDefaultController>();
		const destination = new WritableStream({ start: sink.resolve });
		const result = writeZip(
			() => [
				{
					filename: "a",
					open: (context) => {
						started.resolve(context);
						return new Promise<Blob>(() => undefined);
					}
				}
			],
			destination
		);
		const context = await started.promise;
		(await sink.promise).error(reason);
		await expect(result).rejects.toBe(reason);
		expect(context.signal.aborted).toBe(true);
	});

	it.each(["factory", "next", "open", "read", "write", "close"])("сохраняет исходную ошибку на этапе %s", async (stage) => {
		const reason = new Error(stage);
		const entry: ZipStreamEntry = {
			filename: "a",
			open: () => {
				if (stage === "open") throw reason;
				return new ReadableStream<Uint8Array<ArrayBuffer>>({
					start(controller) {
						if (stage === "read") controller.error(reason);
						else {
							controller.enqueue(bytes("a"));
							controller.close();
						}
					}
				});
			}
		};
		const entries: ZipEntrySource = () => {
			if (stage === "factory") throw reason;
			if (stage === "next")
				return {
					[Symbol.iterator]: () => ({
						next: () => {
							throw reason;
						}
					})
				};
			return [entry];
		};
		const destination = new WritableStream({
			write: () => {
				if (stage === "write") throw reason;
			},
			close: () => {
				if (stage === "close") throw reason;
			},
			abort: () => {
				throw new Error("Ошибка очистки");
			}
		});
		await expect(writeZip(entries, destination)).rejects.toBe(reason);
		expect(destination.locked).toBe(false);
	});
});

describe("writeZip: бюджеты", () => {
	it("проверяет известный размер Blob для store до первого чтения", async () => {
		const blob = new Blob([new Uint8Array(20)]);
		const read = vi.spyOn(blob, "slice");
		await expect(
			writeZip(() => [{ filename: "a", open: () => blob }], new WritableStream(), {
				limits: { maxArchiveBytes: 120 }
			})
		).rejects.toMatchObject({ limit: "maxArchiveBytes", actual: 136 });
		expect(read).not.toHaveBeenCalled();
	});
	it("допускает точную границу каталога UTF-8 и размера готового ZIP", async () => {
		const capture = captureArchive();
		const result = await writeZip(() => [{ filename: "я", open: () => new Blob([]) }], capture.destination, {
			limits: { maxFooterBytes: 70, maxArchiveBytes: 118, maxEntries: undefined }
		});
		expect(result.archiveBytes).toBe(118);
		expect(Object.keys(unzipSync(await capture.read()))).toEqual(["я"]);
	});
	it.each([
		{ maxEntries: 0 },
		{ maxEntries: 0xffff },
		{ maxFileBytes: 0xffffffff },
		{ maxBufferedBytes: NaN },
		{ maxArchiveBytes: Infinity },
		{ maxFooterBytes: 21 },
		{ maxInputChunkBytes: 4 * 1024 * 1024 }
	])("проверяет limits до захвата приёмника: %j", async (limits) => {
		const destination = new WritableStream();
		const getWriter = vi.spyOn(destination, "getWriter");
		const entries = vi.fn(() => []);
		await expect(writeZip(entries, destination, { limits })).rejects.toBeInstanceOf(RangeError);
		expect(getWriter).not.toHaveBeenCalled();
		expect(entries).not.toHaveBeenCalled();
	});

	it.each(["maxEntries", "maxFooterBytes", "maxFileBytes", "maxArchiveBytes"] as const)(
		"ограничивает %s до открытия лишнего файла",
		async (limit) => {
			const values = { maxEntries: 1, maxFooterBytes: 68, maxFileBytes: 1, maxArchiveBytes: 100 };
			const open = vi.fn(() => new Blob(["aa"]));
			const entries: ZipStreamEntry[] =
				limit === "maxEntries"
					? [
							{ filename: "first", open: () => new Blob([]) },
							{ filename: "a", open }
						]
					: [{ filename: "a", size: 2, open }];
			await expect(writeZip(() => entries, new WritableStream(), { limits: { [limit]: values[limit] } })).rejects.toMatchObject({
				name: "ZipLimitError",
				limit,
				maximum: values[limit]
			});
			expect(open).not.toHaveBeenCalled();
		}
	);

	it("проверяет неизвестный размер во время чтения", async () => {
		const cancel = vi.fn();
		const source = new ReadableStream({ pull: (controller) => controller.enqueue(bytes("aaaa")), cancel }, { highWaterMark: 0 });
		await expect(
			writeZip(() => [{ filename: "a", open: () => source }], new WritableStream(), { limits: { maxFileBytes: 3 } })
		).rejects.toMatchObject({ limit: "maxFileBytes", actual: 4 });
		expect(cancel).toHaveBeenCalledOnce();
	});

	it.each([false, true])("не принимает слишком большой backing buffer: subarray=%s", async (view) => {
		const chunk = new Uint8Array(128);
		await expect(
			writeZip(() => [{ filename: "a", open: () => sourceOf([view ? chunk.subarray(0, 1) : chunk]) }], new WritableStream(), {
				limits: { maxInputChunkBytes: 64 }
			})
		).rejects.toMatchObject({ limit: "maxInputChunkBytes", maximum: 64, actual: 128 });
	});

	it("учитывает одновременно входной буфер и резерв заголовков", async () => {
		const limits: Partial<WriteZipLimits> = { maxBufferedBytes: 128, maxInputChunkBytes: 100, maxFooterBytes: 100 };
		await expect(
			writeZip(() => [{ filename: "a", open: () => sourceOf([new Uint8Array(100)]) }], new WritableStream(), { limits })
		).rejects.toMatchObject({ limit: "maxBufferedBytes", maximum: 128, actual: 147 });
	});

	it("резервирует выходной размер с каталогом до вызова Zip.end", async () => {
		const end = vi.spyOn(Zip.prototype, "end");
		await expect(
			writeZip(() => [{ filename: "a", open: () => sourceOf([new Uint8Array(20)]) }], new WritableStream(), {
				limits: { maxArchiveBytes: 120 }
			})
		).rejects.toBeInstanceOf(ZipLimitError);
		expect(end).not.toHaveBeenCalled();
	});

	it("ограничивает backing buffer выходной части компрессора", async () => {
		vi.stubGlobal(
			"CompressionStream",
			class {
				readonly readable: ReadableStream<Uint8Array<ArrayBuffer>>;
				readonly writable: WritableStream<Uint8Array<ArrayBuffer>>;
				constructor() {
					const stream = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
						transform(_chunk, controller) {
							controller.enqueue(new Uint8Array(256).subarray(0, 1));
						}
					});
					this.readable = stream.readable;
					this.writable = stream.writable;
				}
			}
		);
		const source = sourceOf([new Uint8Array(16)]);
		await expect(
			writeZip(() => [{ filename: "a", open: () => source }], new WritableStream(), {
				compression: "deflate",
				limits: { maxInputChunkBytes: 16, maxBufferedBytes: 128, maxFooterBytes: 100 }
			})
		).rejects.toMatchObject({ limit: "maxBufferedBytes", maximum: 128 });
		expect(source.locked).toBe(false);
	});

	it("пишет объём больше бюджета без накопления архива и допускает transfer приёмником", async () => {
		const limits = { maxBufferedBytes: 512, maxInputChunkBytes: 256, maxFooterBytes: 128 };
		let read = 0;
		let written = 0;
		const source = new ReadableStream<Uint8Array<ArrayBuffer>>(
			{
				pull(controller) {
					if (++read > 100) controller.close();
					else controller.enqueue(new Uint8Array(256));
				}
			},
			{ highWaterMark: 0 }
		);
		const result = await writeZip(
			() => [{ filename: "a", open: () => source }],
			new WritableStream({
				write(chunk) {
					written += chunk.byteLength;
					structuredClone(chunk.buffer, { transfer: [chunk.buffer] });
				}
			}),
			{ limits }
		);
		expect(result.inputBytes).toBe(25_600);
		expect(result.archiveBytes).toBe(written);
		expect(written).toBeGreaterThan(limits.maxBufferedBytes * 50);
	});
});
