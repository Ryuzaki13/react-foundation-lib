/**
 * Прерывает ожидание внешней операции, которая может игнорировать signal.
 * В отличие от race с общим Promise отмены, снимает подписку после каждого шага.
 * Поздний результат open получает отдельную очистку; поздняя ошибка уже наблюдается.
 */
export function waitForZipTask<T>(task: T | PromiseLike<T>, signal: AbortSignal, onLateValue?: (value: T) => void): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		let aborted = false;
		const onAbort = () => {
			aborted = true;
			signal.removeEventListener("abort", onAbort);
			reject(signal.reason);
		};

		if (signal.aborted) onAbort();
		else signal.addEventListener("abort", onAbort, { once: true });

		void Promise.resolve(task).then(
			(value) => {
				signal.removeEventListener("abort", onAbort);
				if (aborted) onLateValue?.(value);
				else resolve(value);
			},
			(error: unknown) => {
				signal.removeEventListener("abort", onAbort);
				if (!aborted) reject(error);
			}
		);
	});
}
