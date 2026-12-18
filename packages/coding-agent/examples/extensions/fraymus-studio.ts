/**
 * Load with -e /absolute/path/fraymus-studio.ts. Configure FRAYMUS_PYTHON,
 * FRAYMUS_GENESIS, FRAYMUS_WORKSPACE and FRAYMUS_AGENT_PIN outside the session.
 * The trusted workspace supplies the curriculum. Signatures stay in the terminal.
 */
import { execFile } from "node:child_process";
import { isAbsolute, join } from "node:path";
import { StringEnum, Type } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Value } from "typebox/value";

const assignments = ["visibility", "routing", "forge-pairs", "forge-contracts"] as const;
type Assignment = (typeof assignments)[number];
const subject = StringEnum(assignments);
const closed = { additionalProperties: false };
const hash = Type.String({ pattern: "^[a-f0-9]{64}$" });
const item = { subject, seal: hash, observations: Type.Integer({ minimum: 0, maximum: 100000 }) };
const summary = Type.Object(
	{
		agent: Type.Object(
			{
				name: Type.String({ pattern: "^[A-Za-z][A-Za-z0-9_-]{0,39}$" }),
				role: StringEnum(["student", "examiner"]),
				pin: hash,
			},
			closed,
		),
		head: hash,
		entries: Type.Integer({ minimum: 0 }),
		journal: Type.Array(
			Type.Object(
				{
					...item,
					kind: StringEnum(["studio.practice", "studio.review"]),
					status: StringEnum(["held", "fail"]),
					matched: Type.Boolean(),
				},
				closed,
			),
			{ maxItems: 12 },
		),
		completed: Type.Optional(Type.Object(item, closed)),
		executionAuthorized: Type.Literal(false),
		promotion: Type.Literal(false),
		teaching: Type.Literal(false),
		independentHardwareVerified: Type.Literal(false),
		lessonTwo: Type.Literal("HELD"),
	},
	closed,
);

async function session(assignment?: Assignment, signal?: AbortSignal) {
	signal?.throwIfAborted();
	const cwd = process.env.FRAYMUS_GENESIS;
	const python = process.env.FRAYMUS_PYTHON;
	const workspace = process.env.FRAYMUS_WORKSPACE;
	const pin = process.env.FRAYMUS_AGENT_PIN;
	if (
		!cwd ||
		!python ||
		!workspace ||
		![cwd, python, workspace].every(isAbsolute) ||
		!pin ||
		!/^[0-9a-f]{64}$/.test(pin)
	)
		throw new Error("Set absolute Studio paths and the local agent pin.");
	const env: NodeJS.ProcessEnv = {
		FRAYMUS_WORKSPACE: workspace,
		FRAYMUS_AGENT_PIN: pin,
		OPENBLAS_NUM_THREADS: "1",
		OMP_NUM_THREADS: "1",
	};
	for (const key of ["SystemRoot", "TEMP", "TMP", "TMPDIR", "LANG", "PATH", "PATHEXT", "FRAYMUS_FORGE", "FRAYMUS_A0"])
		if (process.env[key]) env[key] = process.env[key];
	const raw = await new Promise<string>((resolve, reject) => {
		const child = execFile(
			python,
			["-I", "-B", "-X", "utf8", join(cwd, "academy", "bridge", "session.py")],
			{ env, cwd, signal, timeout: 50000, maxBuffer: 16384, windowsHide: true, encoding: "utf8" },
			(error, out) => {
				if (error) reject(new Error("Studio unavailable. Inspect the local journal before retrying."));
				else resolve(out);
			},
		);
		child.stdin?.on("error", () => reject(new Error("Studio input failed")));
		child.stdin?.end(JSON.stringify(assignment ? { op: "practice", subject: assignment } : { op: "status" }));
	});
	let result: unknown;
	try {
		result = JSON.parse(raw);
	} catch {
		throw new Error("Invalid Studio response");
	}
	if (
		!Value.Check(summary, result) ||
		result.agent.pin !== pin ||
		result.journal.length !== Math.min(12, result.entries) ||
		result.completed?.subject !== assignment
	)
		throw new Error("Studio identity or contract mismatch");
	return result;
}

export default function studio(pi: ExtensionAPI) {
	pi.registerCommand("fraymus-studio", {
		description: "View the current agent and most recent attempts",
		async handler(_args, ctx) {
			const r = await session();
			ctx.ui.notify(
				[
					[r.agent.name, r.agent.role, r.agent.pin.slice(0, 12)].join(" / "),
					[r.entries, "entries | Lesson Two held | execution disabled"].join(" "),
					...r.journal.map((row) =>
						[
							row.subject,
							row.kind,
							row.status === "fail" ? "failed" : row.matched ? "matched, held" : "held",
							row.seal.slice(0, 12),
						].join(" | "),
					),
				].join("\n"),
				"info",
			);
		},
	});
	pi.registerCommand("fraymus-practice", {
		description: "Choose a fixed exercise and record one attempt",
		async handler(args, ctx) {
			if (args.trim()) throw new Error("Select a subject in the operator menu.");
			const choice = await ctx.ui.select("Record one local practice attempt", [...assignments]);
			if (!choice) return;
			const selected = assignments.find((x) => x === choice);
			if (!selected) throw new Error("Unknown assignment");
			const r = await session(selected);
			if (!r.completed) throw new Error("No practice receipt");
			ctx.ui.notify(
				[
					r.agent.name,
					selected,
					r.completed.observations,
					"observations",
					r.completed.seal.slice(0, 12),
					"held",
				].join(" | "),
				"info",
			);
		},
	});
	pi.registerTool({
		name: "fraymus_progress",
		label: "FRAYMUS progress",
		description: "Count local practice and review records. No signing, exercise or approval.",
		defaultActive: false,
		parameters: Type.Object({}, closed),
		async execute(_id, _params, signal) {
			const s = await session(undefined, signal);
			const result = {
				role: s.agent.role,
				entries: s.entries,
				recentFailures: s.journal.filter((x) => x.status === "fail").length,
				lessonTwo: s.lessonTwo,
				executionAuthorized: false,
			};
			return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
		},
	});
}
