/**
 * Optional command-only research profile. Load first with --no-tools --no-mcp
 * --no-extensions and explicitly selected, trusted extensions in an isolated home.
 * No model output is an approval. Operator commands remain separate from tool calls.
 * This hook cannot sandbox another extension or the host process.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const denial = "FRAYMUS research session: execution withheld";

export default function authority(pi: ExtensionAPI) {
	pi.on("session_start", () => {
		pi.setActiveTools([]);
	});
	pi.on("tool_call", () => ({ block: true, reason: denial, terminate: true }));
	pi.on("user_bash", () => ({ result: { output: denial, exitCode: 126, cancelled: true, truncated: false } }));
	pi.registerCommand("fraymus-authority", {
		description: "Inspect command-only research policy",
		async handler(_args, ctx) {
			const count = pi.getActiveTools().length;
			ctx.ui.notify(
				count === 0
					? "FRAYMUS | zero active tools | execution withheld"
					: "FRAYMUS | unexpected active tools | stop session",
				count === 0 ? "info" : "error",
			);
		},
	});
}
