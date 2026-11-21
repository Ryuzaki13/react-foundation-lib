import { Zip, ZipPassThrough } from "fflate";

import { createDeferredPromise } from "../promise";

import { disposeZipResource } from "./disposeZipResource";
import { validateZipFilename } from "./validateZipFilename";
import { waitForZipTask } from "./waitForZipTask";
import { ZipBufferBudget } from "./ZipBufferBudget";
import { ZIP_COMPRESSION_DEFLATE, ZIP_COMPRESSION_STORE, ZIP_MAIN_THREAD_BUDGET_MS, ZIP_READ_CHUNK_BYTES } from "./zipConstants";
import { ZipDeflateStream } from "./ZipDeflateStream";
import { ZipOutputWriter } from "./ZipOutputWriter";
import {
	type WriteZipLimits,
	type ZipEntrySource,
	type ZipStreamContext,
	type ZipStreamEntry,
	type ZipStreamSource,
	type ZipWriteResult
} from "./zipStreamTypes";
import { checkZipLimit } from "./zipWriteLimits";

type ZipEntryIterator = Iterator<ZipStreamEntry> | AsyncIterator<ZipStreamEntry>;
type ZipInputChunk = {
	readonly chunk: Uint8Array<ArrayBuffer>;
	readonly release: () => void;
};

/** Поздний open уже не принадлежит активной упаковке, но полученный поток нужно отменить. */
function cancelZipSource(source: ZipStreamSource, reason: unknown): void {
	disposeZipResource(() => {
		if ("cancel" in source && !source.locked) return source.cancel(reason);
	});
}

/** Владеет жизненным циклом одного архива; источники, ZIP writer и приёмник очищаются вместе. */
export class ZipWriteOperation {
	private readonly completion = createDeferredPromise<ZipWriteResult>();
	private readonly cancellation = new AbortController();
	private readonly context: ZipStreamContext;
	private readonly budget: ZipBufferBudget;
	private readonly names = new Set<string>();
	private output: ZipOutputWriter | undefined;
	private archive: Zip | undefined;
	private iterator: ZipEntryIterator | undefined;
	private reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>> | undefined;
	private blob: Blob | undefined;
	private file: ZipPassThrough | ZipDeflateStream | undefined;
	private settled = false;
	private fileCount = 0;
	private inputBytes = 0;
	private yieldDeadline = performance.now() + ZIP_MAIN_THREAD_BUDGET_MS;

	constructor(
		destination: WritableStream<Uint8Array<ArrayBuffer>>,
		private readonly limits: WriteZipLimits,
		private readonly compression: "store" | "deflate",
		private readonly externalSignal?: AbortSignal
	) {
		this.context = { signal: this.cancellation.signal, maxInputChunkBytes: limits.maxInputChunkBytes };
		this.budget = new ZipBufferBudget(limits);
		this.output = new ZipOutputWriter(destination, limits, this.budget, this.context.signal, this.fail);
		this.archive = new Zip((error, chunk, final) => {
			if (this.settled) return;
			if (error) return this.fail(error);

			try {
				this.output?.enqueue(chunk, final);
			} catch (error) {
				this.fail(error);
			}
		});
	}

	run(entries: ZipEntrySource): Promise<ZipWriteResult> {
		this.externalSignal?.addEventListener("abort", this.onAbort, { once: true });
		try {
			this.context.signal.throwIfAborted();
			// Фабрика и iterable не сохраняются в долгоживущем async frame.
			const sequence = entries(this.context);
			this.context.signal.throwIfAborted();
			const iterator = Symbol.asyncIterator in sequence ? sequence[Symbol.asyncIterator]() : sequence[Symbol.iterator]();
			if (this.context.signal.aborted) {
				disposeZipResource(() => iterator.return?.());
			} else {
				this.iterator = iterator;
				void this.write().catch(this.fail);
			}
		} catch (error) {
			this.fail(error);
		}
		return this.completion.promise;
	}

	private onAbort = (): void => this.fail(this.externalSignal?.reason);

	private fail = (reason: unknown): void => {
		if (this.settled) return;
		this.settled = true;
		this.cancellation.abort(reason);

		const reader = this.reader;
		const iterator = this.iterator;
		this.reader = undefined;
		this.iterator = undefined;
		this.blob = undefined;
		if (reader) {
			disposeZipResource(() => reader.cancel(reason));
			disposeZipResource(() => reader.releaseLock());
		}
		if (iterator) disposeZipResource(() => iterator.return?.());
		this.output?.abort(reason);
		this.cleanup();
		this.completion.reject(reason);
	};

	private cleanup(): void {
		this.externalSignal?.removeEventListener("abort", this.onAbort);
		const file = this.file;
		const archive = this.archive;
		if (file) file.ondata = () => undefined;
		this.file = undefined;
		this.archive = undefined;
		if (file instanceof ZipDeflateStream) disposeZipResource(() => file.terminate());
		if (archive) disposeZipResource(() => archive.terminate());
		this.output?.release();
		this.output = undefined;
		this.names.clear();
	}

	private async write(): Promise<void> {
		while (this.iterator) {
			await this.yieldToBrowser();
			this.context.signal.throwIfAborted();
			let item: IteratorResult<ZipStreamEntry> | undefined = await waitForZipTask(this.iterator.next(), this.context.signal);
			this.context.signal.throwIfAborted();
			if (item.done) {
				this.iterator = undefined;
				break;
			}

			const writing = this.writeEntry(item.value);
			// Запись может замыкать большой Blob; следующий зависший next не должен его удерживать.
			item = undefined;
			await writing;
			this.fileCount++;
		}

		this.context.signal.throwIfAborted();
		this.output?.beginFooter();
		this.archive?.end();
		if (!this.output) return;
		await this.output.close();
		this.context.signal.throwIfAborted();

		const result = { fileCount: this.fileCount, inputBytes: this.inputBytes, archiveBytes: this.output.archiveBytes };
		this.settled = true;
		this.cleanup();
		this.completion.resolve(result);
	}

	private async writeEntry(entry: ZipStreamEntry): Promise<void> {
		this.context.signal.throwIfAborted();
		// Снимок метаданных не меняется во время асинхронного open.
		const { filename, size, open, compression = this.compression } = entry;
		const nameBytes = validateZipFilename(filename, this.names);
		if (compression !== ZIP_COMPRESSION_STORE && compression !== ZIP_COMPRESSION_DEFLATE)
			throw new TypeError("Неизвестный режим сжатия ZIP");
		if (typeof open !== "function") throw new TypeError("ZIP ожидает функцию open");
		if (size !== undefined) {
			if (!Number.isSafeInteger(size) || size < 0) throw new RangeError("Размер ZIP-файла должен быть неотрицательным целым числом");
			checkZipLimit(this.limits, "maxFileBytes", size);
		}
		checkZipLimit(this.limits, "maxEntries", this.fileCount + 1);
		this.output?.planEntry(nameBytes, compression === ZIP_COMPRESSION_STORE ? size : undefined);
		this.names.add(filename);

		const signal = this.context.signal;
		signal.throwIfAborted();
		const source = await waitForZipTask(open(this.context), signal, (late) => cancelZipSource(late, signal.reason));
		if (signal.aborted) {
			cancelZipSource(source, signal.reason);
			signal.throwIfAborted();
		}
		let expectedSize = size;
		if ("getReader" in source) {
			this.reader = source.getReader();
			void this.reader.closed.catch(this.fail);
		} else {
			this.blob = source;
			checkZipLimit(this.limits, "maxFileBytes", source.size);
			if (size !== undefined && size !== source.size) throw new RangeError("Размер Blob не совпадает с объявленным size");
			expectedSize = source.size;
			if (compression === ZIP_COMPRESSION_STORE) this.output?.checkEntrySize(nameBytes, source.size);
		}

		const output = this.output;
		if (!output || !this.archive) return;
		const file =
			compression === ZIP_COMPRESSION_DEFLATE
				? new ZipDeflateStream(filename, this.fail, output.drain)
				: new ZipPassThrough(filename);
		this.file = file;
		output.beginEntry(nameBytes);
		this.archive.add(file);
		let fileBytes = 0;

		while (true) {
			await this.yieldToBrowser();
			await waitForZipTask(output.drain(), signal);
			signal.throwIfAborted();
			const input = await this.readChunk(fileBytes);
			if (!input) break;
			try {
				signal.throwIfAborted();
				const { chunk } = input;
				fileBytes += chunk.byteLength;
				checkZipLimit(this.limits, "maxFileBytes", fileBytes);
				if (expectedSize !== undefined && fileBytes > expectedSize) throw new RangeError("Поток ZIP превышает объявленный size");
				this.inputBytes += chunk.byteLength;

				if (file instanceof ZipDeflateStream) await waitForZipTask(file.write(chunk, false), signal);
				else file.push(chunk, false);
				await waitForZipTask(output.drain(), signal);
			} finally {
				input.release();
			}
		}

		if (expectedSize !== undefined && fileBytes !== expectedSize) throw new RangeError("Поток ZIP короче объявленного size");
		signal.throwIfAborted();
		if (file instanceof ZipDeflateStream) await waitForZipTask(file.write(new Uint8Array(), true), signal);
		else file.push(new Uint8Array(), true);
		await waitForZipTask(output.drain(), signal);
		signal.throwIfAborted();

		output.finishEntry();
		file.ondata = () => undefined;
		this.file = undefined;
		this.blob = undefined;
		this.reader?.releaseLock();
		this.reader = undefined;
	}

	private async readChunk(offset: number): Promise<ZipInputChunk | undefined> {
		const signal = this.context.signal;
		if (this.reader) {
			const result = await waitForZipTask(this.reader.read(), signal);
			if (result.done) return;
			// instanceof отвергает допустимые байты из другого realm, например iframe.
			if (
				!ArrayBuffer.isView(result.value) ||
				Object.prototype.toString.call(result.value) !== "[object Uint8Array]" ||
				Object.prototype.toString.call(result.value.buffer) !== "[object ArrayBuffer]"
			) {
				throw new TypeError("ZIP ожидает Uint8Array с обычным ArrayBuffer");
			}
			checkZipLimit(this.limits, "maxInputChunkBytes", result.value.buffer.byteLength);
			return { chunk: result.value, release: this.budget.retain(result.value) };
		}
		if (!this.blob || offset === this.blob.size) return;

		const end = Math.min(offset + ZIP_READ_CHUNK_BYTES, offset + this.limits.maxInputChunkBytes, this.blob.size);
		// Резерв предшествует выделению ArrayBuffer, в том числе при медленном чтении.
		const release = this.budget.reserve(end - offset);
		try {
			const chunk = new Uint8Array(await waitForZipTask(this.blob.slice(offset, end).arrayBuffer(), signal));
			// Передача резерва в учёт backing buffer синхронна: между возвратом
			// из readChunk и продолжением caller вход не выпадает из бюджета.
			release();
			return { chunk, release: this.budget.retain(chunk) };
		} finally {
			release();
		}
	}

	private async yieldToBrowser(): Promise<void> {
		this.context.signal.throwIfAborted();
		if (performance.now() < this.yieldDeadline) return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			await waitForZipTask(
				new Promise<void>((resolve) => {
					timer = setTimeout(resolve, 0);
				}),
				this.context.signal
			);
		} finally {
			clearTimeout(timer);
		}
		this.yieldDeadline = performance.now() + ZIP_MAIN_THREAD_BUDGET_MS;
	}
}
