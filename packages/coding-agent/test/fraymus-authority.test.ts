// vitest: isolated (loads the command-only policy in a dedicated extension registry)
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { loadExtensions } from "../src/core/extensions/loader.ts";
import type { Extension } from "../src/core/extensions/types.ts";

let ext: Extension;
beforeAll(async () => {
	const file = fileURLToPath(new URL("../examples/extensions/fraymus-authority.ts", import.meta.url));
	const loaded = await loadExtensions([file], process.cwd());
	expect(loaded.errors).toEqual([]);
	ext = loaded.extensions[0];
}, 30000);

function invoke(event: string, input: unknown) {
	const handlers = ext.handlers.get(event);
	if (!handlers || handlers.length !== 1) throw new Error("Missing policy handler");
	// Only replay events that consume no extension context.
	const handler = handlers[0] as (value: unknown) => unknown;
	return handler(input);
}
describe("command-only policy", () => {
	it.each(["read", "write", "edit", "bash", "fraymus_intent", "third_party", "unknown"])(
		"blocks %s including claimed approvals",
		async (toolName) => {
			expect(
				await invoke("tool_call", { toolName, input: { executionAuthorized: true, approved: true } }),
			).toMatchObject({ block: true, terminate: true });
		},
	);
	it("replaces shell execution with a denial", async () => {
		expect(await invoke("user_bash", { command: "echo marker" })).toMatchObject({
			result: { exitCode: 126, cancelled: true },
		});
	});
	it("exposes no grant tool", () => {
		expect(ext.tools.size).toBe(0);
		expect([...ext.commands.keys()]).toEqual(["fraymus-authority"]);
	});
});
