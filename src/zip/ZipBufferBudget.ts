import { type WriteZipLimits } from "./zipStreamTypes";
import { checkZipLimit } from "./zipWriteLimits";

/**
 * Считает backing buffers, а не длины представлений. Store может передавать
 * исходный chunk приёмнику без копии: один ArrayBuffer учитывается один раз.
 */
export class ZipBufferBudget {
	private readonly buffers = new Map<ArrayBuffer, { count: number; readonly bytes: number }>();
	private bytes = 0;

	constructor(private readonly limits: WriteZipLimits) {}

	reserve(bytes: number): () => void {
		checkZipLimit(this.limits, "maxBufferedBytes", this.bytes + bytes);

		this.bytes += bytes;
		let released = false;

		return () => {
			if (released) return;
			released = true;
			this.bytes -= bytes;
		};
	}

	retain(chunk: Uint8Array<ArrayBuffer>): () => void {
		const buffer = chunk.buffer;
		let allocation = this.buffers.get(buffer);
		if (!allocation) {
			checkZipLimit(this.limits, "maxBufferedBytes", this.bytes + buffer.byteLength);

			this.bytes += buffer.byteLength;
			allocation = { count: 0, bytes: buffer.byteLength };
			this.buffers.set(buffer, allocation);
		}

		allocation.count++;
		let released = false;

		return () => {
			if (released) return;
			released = true;
			allocation.count--;
			if (allocation.count === 0) {
				this.buffers.delete(buffer);
				// Приёмник мог передать buffer через transfer и обнулить byteLength.
				this.bytes -= allocation.bytes;
			}
		};
	}
}
