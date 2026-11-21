import { type WriteZipLimits } from "./zipStreamTypes";

/** Позволяет отличить превышение бюджета от ошибки внешнего источника без разбора сообщения. */
export class ZipLimitError extends RangeError {
	constructor(
		readonly limit: keyof WriteZipLimits,
		readonly maximum: number,
		readonly actual: number
	) {
		super(`Превышен лимит ZIP ${limit}: ${actual} > ${maximum}`);
		this.name = "ZipLimitError";
	}
}
