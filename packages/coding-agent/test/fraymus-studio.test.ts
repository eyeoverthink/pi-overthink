// vitest: isolated (loads the external Studio extension through Pi's loader)
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { loadExtensions } from "../src/core/extensions/loader.ts";
import type { Extension, ExtensionCommandContext, ExtensionToolContext } from "../src/core/extensions/types.ts";

let studio: Extension;
beforeAll(async () => {
	const file = fileURLToPath(new URL("../examples/extensions/fraymus-studio.ts", import.meta.url));
	const loaded = await loadExtensions([file], process.cwd());
	expect(loaded.errors).toEqual([]);
	studio = loaded.extensions[0];
}, 30000);

function command(name: string, choice?: string, args = "") {
	const cmd = studio.commands.get(name);
	if (!cmd) throw new Error("Missing command");
	const notify = vi.fn();
	// Only these UI features are consumed by the two command handlers.
	const ctx = { ui: { select: async () => choice, notify } } as unknown as ExtensionCommandContext;
	return cmd.handler(args, ctx).then(() => notify);
}
async function progress() {
	const tool = studio.tools.get("fraymus_progress");
	if (!tool) throw new Error("Missing progress tool");
	return (await tool.definition.execute("read", {}, undefined, undefined, {} as ExtensionToolContext)).details;
}
describe("FRAYMUS Studio", () => {
	it("leaves the single model tool inactive by default", () => {
		expect([...studio.tools.keys()]).toEqual(["fraymus_progress"]);
		expect(studio.tools.get("fraymus_progress")?.definition.defaultActive).toBe(false);
	});
	it("rejects text selections and unknown assignments", async () => {
		await expect(command("fraymus-practice", "visibility", "routing")).rejects.toThrow(/operator menu/);
		await expect(command("fraymus-practice", "execute")).rejects.toThrow(/Unknown assignment/);
	});
	it("cancels without starting the worker", async () => {
		vi.stubEnv("FRAYMUS_GENESIS", "");
		expect(await command("fraymus-practice")).not.toHaveBeenCalled();
	});
	it("requires a pinned workspace", async () => {
		vi.stubEnv("FRAYMUS_AGENT_PIN", "untrusted");
		await expect(progress()).rejects.toThrow(/agent pin/);
	});
	// Explicit opt-in appends one exercise to a disposable student journal.
	it.runIf(process.env.FRAYMUS_STUDIO_TEST === "1")(
		"reopens a real workspace between commands",
		async () => {
			const before = await progress();
			expect(before).toMatchObject({ role: "student", executionAuthorized: false });
			expect(await command("fraymus-practice", "visibility")).toHaveBeenCalledWith(
				expect.stringContaining("visibility | 8"),
				"info",
			);
			expect(await command("fraymus-studio")).toHaveBeenCalledWith(
				expect.stringContaining("visibility | studio.practice | held"),
				"info",
			);
			expect(await progress()).toMatchObject({
				entries: Number(Reflect.get(Object(before), "entries")) + 1,
				executionAuthorized: false,
				lessonTwo: "HELD",
			});
		},
		60000,
	);
});
