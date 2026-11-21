import { ZIP_COMPRESSION_DEFLATE, ZIP_COMPRESSION_STORE } from "./zipConstants";
import { type WriteZipOptions, type ZipEntrySource, type ZipWriteResult } from "./zipStreamTypes";
import { resolveZipWriteLimits } from "./zipWriteLimits";
import { ZipWriteOperation } from "./ZipWriteOperation";

/**
 * Последовательно пишет ZIP в приёмник без накопления всего архива.
 * После захвата writer закрывает destination при успехе и запрашивает abort при отказе.
 * Уже записанные байты не откатываются; источники должны поддерживать переданный signal.
 */
export async function writeZip(
	entries: ZipEntrySource,
	destination: WritableStream<Uint8Array<ArrayBuffer>>,
	options: WriteZipOptions = {}
): Promise<ZipWriteResult> {
	const { compression = ZIP_COMPRESSION_STORE, signal } = options;

	signal?.throwIfAborted();
	if (compression !== ZIP_COMPRESSION_STORE && compression !== ZIP_COMPRESSION_DEFLATE) {
		throw new TypeError("Неизвестный режим сжатия ZIP");
	}

	const limits = resolveZipWriteLimits(options.limits);

	return new ZipWriteOperation(destination, limits, compression, signal).run(entries);
}
