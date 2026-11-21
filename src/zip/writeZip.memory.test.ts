import { describe, expect, it } from "vitest";

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

describe("writeZip: время жизни буферов", () => {
	it.each(["cancel-read", "processed-entry"])("не удерживает данные при незавершённом внешнем ожидании: %s", (scenario) => {
		const output = execFileSync(
			process.execPath,
			["--expose-gc", fileURLToPath(new URL("./writeZipMemory.fixture.test.mjs", import.meta.url)), scenario],
			{ encoding: "utf8", timeout: 10_000 }
		);
		expect(JSON.parse(output)).toEqual({ retained: false });
	});
});
