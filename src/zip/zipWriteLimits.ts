import { ZIP_END_RECORD_BYTES, ZIP64_ENTRY_COUNT_MARKER, ZIP64_SIZE_MARKER } from "./zipConstants";
import { ZipLimitError } from "./ZipLimitError";
import { type WriteZipLimits } from "./zipStreamTypes";

const DEFAULT_LIMITS: WriteZipLimits = {
	maxInputChunkBytes: 256 * 1024,
	maxBufferedBytes: 2 * 1024 * 1024,
	maxFooterBytes: 1024 * 1024,
	maxEntries: 10_000,
	maxFileBytes: ZIP64_SIZE_MARKER - 1,
	maxArchiveBytes: ZIP64_SIZE_MARKER - 1
};

/** Проверки выполняются до захвата приёмника и вызова пользовательской фабрики. */
export function resolveZipWriteLimits(options: Partial<WriteZipLimits> = {}): WriteZipLimits {
	const {
		maxInputChunkBytes = DEFAULT_LIMITS.maxInputChunkBytes,
		maxBufferedBytes = DEFAULT_LIMITS.maxBufferedBytes,
		maxFooterBytes = DEFAULT_LIMITS.maxFooterBytes,
		maxEntries = DEFAULT_LIMITS.maxEntries,
		maxFileBytes = DEFAULT_LIMITS.maxFileBytes,
		maxArchiveBytes = DEFAULT_LIMITS.maxArchiveBytes
	} = options;
	const limits = { maxInputChunkBytes, maxBufferedBytes, maxFooterBytes, maxEntries, maxFileBytes, maxArchiveBytes };

	for (const [name, value] of Object.entries(limits)) {
		if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`Лимит ZIP ${name} должен быть положительным целым числом`);
	}

	if (
		limits.maxEntries >= ZIP64_ENTRY_COUNT_MARKER ||
		limits.maxFileBytes >= ZIP64_SIZE_MARKER ||
		limits.maxArchiveBytes >= ZIP64_SIZE_MARKER
	) {
		throw new RangeError("Лимиты ZIP не могут разрешать ZIP64");
	}
	if (limits.maxFooterBytes < ZIP_END_RECORD_BYTES || limits.maxArchiveBytes < ZIP_END_RECORD_BYTES) {
		throw new RangeError("Лимиты ZIP должны вмещать завершающую запись пустого архива");
	}
	if (limits.maxInputChunkBytes > limits.maxBufferedBytes || limits.maxFooterBytes > limits.maxBufferedBytes) {
		throw new RangeError("Входная часть и финальный каталог должны помещаться в maxBufferedBytes");
	}

	return limits;
}

export function checkZipLimit(limits: WriteZipLimits, limit: keyof WriteZipLimits, actual: number): void {
	if (actual > limits[limit]) throw new ZipLimitError(limit, limits[limit], actual);
}
