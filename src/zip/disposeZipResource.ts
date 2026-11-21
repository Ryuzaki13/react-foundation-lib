/** Вторичная ошибка очистки не заменяет исходную причину отказа и не становится unhandled rejection. */
export function disposeZipResource(dispose: () => unknown): void {
	try {
		void Promise.resolve(dispose()).catch(() => undefined);
	} catch {
		// Синхронный отказ очистки обрабатывается так же, как отклонение её Promise.
		return;
	}
}
