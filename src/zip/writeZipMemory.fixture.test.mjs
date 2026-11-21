import { createJiti } from "jiti";

// Отдельный GC-процесс проверяет текущий source, а не последний собранный dist.
const jiti = createJiti(import.meta.url);
const { writeZip } = await jiti.import("./index.ts");
const { createDeferredPromise } = await jiti.import("../promise/index.ts");

function pendingRead() {
	const started = createDeferredPromise();
	const pending = createDeferredPromise();
	const part = new Blob(["часть"]);
	part.arrayBuffer = () => {
		started.resolve();
		return pending.promise;
	};
	const blob = new Blob(["исходный файл"]);
	blob.slice = () => part;
	const next = new Blob([new Uint8Array(1024 * 1024)]);
	const controller = new AbortController();
	const result = writeZip(
		() => [
			{ filename: "a", open: () => blob },
			{ filename: "b", open: () => next }
		],
		new WritableStream(),
		{ signal: controller.signal }
	);

	return { started, pending, controller, result, references: [new WeakRef(blob), new WeakRef(next)] };
}

// Отдельный lexical scope не позволяет тестовому open замкнуть прочие данные стенда.
const openBlob = (blob) => () => blob;

function processedEntry() {
	const started = createDeferredPromise();
	const pending = createDeferredPromise();
	const blob = new Blob([new Uint8Array(256 * 1024)]);
	const references = [new WeakRef(blob)];
	let entry = { filename: "a", open: openBlob(blob) };
	const iterator = {
		next() {
			if (entry) {
				const value = entry;
				entry = undefined;
				return Promise.resolve({ done: false, value });
			}
			started.resolve();
			return pending.promise;
		}
	};
	const controller = new AbortController();
	const result = writeZip(
		() => ({ [Symbol.asyncIterator]: () => iterator }),
		new WritableStream({
			write(chunk) {
				references.push(new WeakRef(chunk.buffer));
			}
		}),
		{ signal: controller.signal }
	);

	return { started, pending, controller, result, references };
}

const scenario = process.argv[2];
const operation = scenario === "cancel-read" ? pendingRead() : processedEntry();
await operation.started.promise;
if (scenario === "cancel-read") {
	operation.controller.abort();
	await operation.result.catch(() => undefined);
}

// Между GC нужны отдельные jobs, иначе сам WeakRef продлит жизнь объекта.
for (let index = 0; index < 10; index++) {
	await new Promise((resolve) => setTimeout(resolve, 0));
	globalThis.gc();
}
const retained = operation.references.some((reference) => reference.deref() !== undefined);

operation.controller.abort();
await operation.result.catch(() => undefined);
operation.pending.resolve(scenario === "cancel-read" ? new ArrayBuffer(0) : { done: true });
process.stdout.write(JSON.stringify({ retained }));
