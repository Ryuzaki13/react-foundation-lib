import { disposeZipResource } from "./disposeZipResource";
import { waitForZipTask } from "./waitForZipTask";
import { type ZipBufferBudget } from "./ZipBufferBudget";
import { ZIP_CENTRAL_DIRECTORY_ENTRY_BYTES, ZIP_DATA_DESCRIPTOR_BYTES, ZIP_END_RECORD_BYTES, ZIP_LOCAL_HEADER_BYTES } from "./zipConstants";
import { type WriteZipLimits } from "./zipStreamTypes";
import { checkZipLimit } from "./zipWriteLimits";

type PendingZipChunk = {
	readonly chunk: Uint8Array<ArrayBuffer>;
	readonly release: () => void;
};

/**
 * Преобразует синхронный callback fflate в ограниченную очередь записи.
 * drain ожидается и перед следующим входом, и самим выходом компрессора.
 */
export class ZipOutputWriter {
	private writer: WritableStreamDefaultWriter<Uint8Array<ArrayBuffer>> | undefined;
	private readonly queue: PendingZipChunk[] = [];
	private draining: Promise<void> | undefined;
	private releaseHeader: (() => void) | undefined;
	private releaseDescriptor: (() => void) | undefined;
	private releaseFooter: (() => void) | undefined;
	private footerBytes = ZIP_END_RECORD_BYTES;
	private outputBytes = 0;

	constructor(
		destination: WritableStream<Uint8Array<ArrayBuffer>>,
		private readonly limits: WriteZipLimits,
		private readonly budget: ZipBufferBudget,
		private readonly signal: AbortSignal,
		private readonly onError: (error: unknown) => void
	) {
		this.writer = destination.getWriter();
		// Ошибка приёмника должна прервать даже зависшее next/open/read.
		void this.writer.closed.catch(onError);
	}

	get archiveBytes(): number {
		return this.outputBytes;
	}

	planEntry(nameBytes: number, storedBytes = 0): void {
		const footerBytes = this.footerBytes + ZIP_CENTRAL_DIRECTORY_ENTRY_BYTES + nameBytes;
		checkZipLimit(this.limits, "maxFooterBytes", footerBytes);
		this.footerBytes = footerBytes;
		this.checkEntrySize(nameBytes, storedBytes);
	}

	checkEntrySize(nameBytes: number, storedBytes: number): void {
		checkZipLimit(
			this.limits,
			"maxArchiveBytes",
			this.outputBytes + this.footerBytes + ZIP_LOCAL_HEADER_BYTES + nameBytes + ZIP_DATA_DESCRIPTOR_BYTES + storedBytes
		);
	}

	beginEntry(nameBytes: number): void {
		// Заголовок находится внутри fflate до первого push. Дескриптор
		// резервируется на весь файл, включая момент его синхронного выделения.
		this.releaseHeader = this.budget.reserve(ZIP_LOCAL_HEADER_BYTES + nameBytes);
		this.releaseDescriptor = this.budget.reserve(ZIP_DATA_DESCRIPTOR_BYTES);
	}

	finishEntry(): void {
		this.releaseDescriptor?.();
		this.releaseDescriptor = undefined;
	}

	beginFooter(): void {
		checkZipLimit(this.limits, "maxArchiveBytes", this.outputBytes + this.footerBytes);
		this.releaseFooter = this.budget.reserve(this.footerBytes);
	}

	enqueue(chunk: Uint8Array<ArrayBuffer>, final: boolean): void {
		if (this.signal.aborted) return;

		this.releaseHeader?.();
		this.releaseHeader = undefined;
		if (final) {
			this.releaseFooter?.();
			this.releaseFooter = undefined;
		}

		checkZipLimit(this.limits, "maxArchiveBytes", this.outputBytes + chunk.byteLength + (final ? 0 : this.footerBytes));
		this.outputBytes += chunk.byteLength;
		if (!chunk.byteLength) return;

		const release = this.budget.retain(chunk);
		this.queue.push({ chunk, release });
		if (!this.draining) {
			this.draining = this.pump();
			void this.draining.catch(this.onError);
		}
	}

	drain = (): Promise<void> => this.draining ?? Promise.resolve();

	private async pump(): Promise<void> {
		try {
			let pending = this.queue.shift();
			while (pending) {
				try {
					this.signal.throwIfAborted();
					if (!this.writer) return;
					await waitForZipTask(this.writer.write(pending.chunk), this.signal);
				} finally {
					pending.release();
				}
				pending = this.queue.shift();
			}
		} finally {
			this.draining = undefined;
		}
	}

	async close(): Promise<void> {
		await this.drain();
		this.signal.throwIfAborted();
		if (this.writer) await waitForZipTask(this.writer.close(), this.signal);
	}

	release(): void {
		const writer = this.writer;
		this.writer = undefined;
		if (writer) disposeZipResource(() => writer.releaseLock());
	}

	abort(reason: unknown): void {
		const writer = this.writer;
		if (writer) disposeZipResource(() => writer.abort(reason));
		this.release();

		for (const pending of this.queue) pending.release();
		this.queue.length = 0;
		this.releaseHeader?.();
		this.releaseDescriptor?.();
		this.releaseFooter?.();
		this.releaseHeader = this.releaseDescriptor = this.releaseFooter = undefined;
	}
}
