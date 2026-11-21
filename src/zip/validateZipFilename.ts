import { ZIP_FILENAME_MAX_BYTES } from "./zipConstants";

// В unicode-режиме диапазон суррогатов запрещает только непарные UTF-16 code units.
const INVALID_ZIP_FILENAME_CHARACTERS = /[/\\:\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u;

/** Общие правила имени для готового и потокового архивов; возвращает длину UTF-8. */
export function validateZipFilename(filename: string, names: ReadonlySet<string>): number {
	if (!filename.trim() || filename === "." || filename === ".." || INVALID_ZIP_FILENAME_CHARACTERS.test(filename)) {
		throw new TypeError("ZIP ожидает непустое имя файла без пути, двоеточия и управляющих символов");
	}
	if (names.has(filename)) throw new TypeError(`Повторяющееся имя файла в ZIP: ${filename}`);
	// UTF-8 не короче числа UTF-16 units у допустимой строки. Не выделяем
	// заведомо огромный encoded buffer только ради последующего отказа.
	if (filename.length > ZIP_FILENAME_MAX_BYTES) throw new RangeError("Имя файла в ZIP превышает 65535 байт UTF-8");

	const nameBytes = new TextEncoder().encode(filename).byteLength;
	if (nameBytes > ZIP_FILENAME_MAX_BYTES) throw new RangeError("Имя файла в ZIP превышает 65535 байт UTF-8");

	return nameBytes;
}
