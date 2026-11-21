import { validateZipFilename } from "./validateZipFilename";
import {
	ZIP_CENTRAL_DIRECTORY_ENTRY_BYTES,
	ZIP_COMPRESSION_STORE,
	ZIP_END_RECORD_BYTES,
	ZIP_ENTRY_OVERHEAD_BYTES,
	ZIP64_ARCHIVE_SIZE_MESSAGE,
	ZIP64_ENTRY_COUNT_MARKER,
	ZIP64_SIZE_MARKER
} from "./zipConstants";
import { type CreateZipBlobOptions, type ZipFile } from "./zipTypes";

type ValidatedZipFiles = {
	readonly entries: ZipFile[];
	readonly footerBytes: number;
};

/** Проверяет метаданные до чтения и фиксирует состав архива на момент вызова. */
export function validateZipFiles(files: readonly ZipFile[], compression: CreateZipBlobOptions["compression"]): ValidatedZipFiles {
	if (files.length >= ZIP64_ENTRY_COUNT_MARKER) {
		throw new RangeError("Количество файлов требует ZIP64, который не поддерживается");
	}

	const names = new Set<string>();
	const entries: ZipFile[] = [];
	let archiveBytes = ZIP_END_RECORD_BYTES;
	let footerBytes = ZIP_END_RECORD_BYTES;

	for (const { blob, filename } of files) {
		const nameBytes = validateZipFilename(filename, names);
		if (blob.size >= ZIP64_SIZE_MARKER) {
			throw new RangeError("Размер файла требует ZIP64, который не поддерживается");
		}

		// Имя присутствует и в local header, и в central directory. Для DEFLATE
		// размер содержимого проверяется по выходным частям во время упаковки.
		archiveBytes += ZIP_ENTRY_OVERHEAD_BYTES + 2 * nameBytes;
		footerBytes += ZIP_CENTRAL_DIRECTORY_ENTRY_BYTES + nameBytes;
		if (compression === ZIP_COMPRESSION_STORE) archiveBytes += blob.size;
		if (archiveBytes >= ZIP64_SIZE_MARKER) {
			throw new RangeError(ZIP64_ARCHIVE_SIZE_MESSAGE);
		}

		names.add(filename);
		entries.push({ blob, filename });
	}

	return { entries, footerBytes };
}
