// vitest: isolated (the extension registers a process-wide classifier provider)
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { loadExtensions } from "../src/core/extensions/loader.ts";
import type { Extension, ExtensionCommandContext, ExtensionToolContext } from "../src/core/extensions/types.ts";

const file = fileURLToPath(new URL("../examples/extensions/fraymus.ts", import.meta.url));
let extension: Extension;
beforeAll(async () => {
	const result = await loadExtensions([file], process.cwd());
	expect(result.errors).toEqual([]);
	extension = result.extensions[0];
}, 30000);

function tool(name: string, params: Record<string, string>, signal?: AbortSignal) {
	const registered = extension.tools.get(name);
	if (!registered) throw new Error("Missing tool");
	// These read-only tools do not access the Pi session.
	return registered.definition.execute("test", params, signal, undefined, {} as ExtensionToolContext);
}
describe("FRAYMUS local extension", () => {
	it("exposes advisory operations and leaves evidence out of chat by default", () => {
		expect([...extension.tools.keys()].sort()).toEqual(["fraymus_evidence", "fraymus_intent"]);
		expect(extension.tools.get("fraymus_evidence")?.definition.defaultActive).toBe(false);
		expect([...extension.commands.keys()].sort()).toEqual(["fraymus-evidence", "fraymus-route"]);
	});
	it("refuses relative configuration and cancelled requests", async () => {
		vi.stubEnv("FRAYMUS_GENESIS", "relative");
		await expect(tool("fraymus_intent", { text: "check" })).rejects.toThrow(/absolute path/);
		await expect(tool("fraymus_evidence", { view: "all" }, AbortSignal.abort())).rejects.toThrow();
	});
	it("rejects unsupported inputs before calling a worker", async () => {
		await expect(tool("fraymus_intent", { text: " ".repeat(100) })).rejects.toThrow(/fixed Lesson/);
		await expect(tool("fraymus_intent", { text: "a".repeat(1025) })).rejects.toThrow(/fixed Lesson/);
	});
	// Set FRAYMUS_PYTHON to an absolute Python 3 path for wire contract checks.
	it.runIf(process.env.FRAYMUS_PYTHON)("rejects forged grants, wrong operations and unbounded results", async () => {
		const root = mkdtempSync(join(tmpdir(), "fraymus test "));
		try {
			vi.stubEnv("FRAYMUS_GENESIS", root);
			vi.stubEnv("FRAYMUS_EXCHANGE", root);
			const dir = join(root, "academy", "bridge");
			mkdirSync(dir, { recursive: true });
			const good = {
				schema: "fraymus.pi/1",
				op: "recall",
				count: 0,
				records: [],
				executionAuthorized: false,
				promotion: false,
				teaching: false,
				independentHardwareVerified: false,
				lessonTwo: "HELD",
			};
			for (const altered of [
				{ executionAuthorized: true },
				{ op: "execute" },
				{ count: 5 },
				{ raw: "never display" },
				{ records: Array(11).fill({}) },
			]) {
				const body = JSON.stringify({ ...good, ...altered });
				writeFileSync(join(dir, "worker.py"), `import sys\nsys.stdin.read()\nprint('${body}')\n`);
				await expect(tool("fraymus_evidence", { view: "all" })).rejects.toThrow(/mismatch|Invalid evidence/);
			}
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
	// Opt in only with the trusted local runtime and a workspace containing a numerical drift review.
	it.runIf(process.env.FRAYMUS_LIVE_TEST === "1")(
		"runs the local classifier, control conflict and persistent evidence",
		async () => {
			const text = "Check the film receipt";
			const clean = await tool("fraymus_intent", { text });
			expect(clean.details).toMatchObject({ intent: "verify", executionAuthorized: false });
			const prefixed = await tool("fraymus_intent", { text: `${String.fromCodePoint(0x1f3ac)} ${text}` });
			expect(prefixed.details).toEqual(clean.details);
			const notify = vi.fn();
			// Command consumes only selection and notification.
			const ctx = { ui: { select: async () => "media", notify } } as unknown as ExtensionCommandContext;
			await extension.commands.get("fraymus-route")?.handler(text, ctx);
			expect(notify).toHaveBeenCalledWith(expect.stringMatching(/^conflict.*execution disabled/), "warning");
			const evidence = await tool("fraymus_evidence", { view: "drift" });
			expect(evidence.details).toMatchObject({
				executionAuthorized: false,
				records: expect.arrayContaining([expect.objectContaining({ numerical: "drift" })]),
			});
			await extension.commands.get("fraymus-evidence")?.handler("drift", ctx);
			expect(notify).toHaveBeenCalledWith(expect.stringContaining("numerical drift"), "info");
		},
		60000,
	);
});
