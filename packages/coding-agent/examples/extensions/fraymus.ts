/**
 * Set absolute FRAYMUS_GENESIS (trusted checkout), FRAYMUS_PYTHON (interpreter)
 * and FRAYMUS_EXCHANGE (review workspace). Load with -e /absolute/path/fraymus.ts.
 * /fraymus-route TEXT and /fraymus-evidence [all|drift|fail] work offline.
 * Tool results can enter chat context. Use only where review metadata may be shared.
 */
import { execFile } from "node:child_process";
import { isAbsolute, join } from "node:path";
import {
	type ClassifierModel,
	getClassifierApiProvider,
	registerClassifierApiProvider,
	StringEnum,
	Type,
} from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Value } from "typebox/value";

const api = "fraymus-lesson-one";
const model: ClassifierModel<typeof api> = {
	type: "classifier",
	api,
	provider: "fraymus",
	id: "lesson-one",
	name: "Lesson One",
	baseUrl: "local:",
	input: ["text"],
	contextWindow: 1024,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const criteria = {
	verify: "Check evidence",
	media: "Produce media",
	content: "Descriptive content",
	clarify: "Request clarification",
	refuse: "Decline",
};
const instructions = "Classify request intent without granting permission.";
const labels = ["verify", "media", "content", "clarify", "refuse"] as const;
const views = ["all", "drift", "fail"] as const;
const layers = StringEnum(["match", "drift", "fail", "unknown", "reported"] as const);
const closed = { additionalProperties: false };
const policy = {
	schema: Type.Literal("fraymus.pi/1"),
	executionAuthorized: Type.Literal(false),
	promotion: Type.Literal(false),
	teaching: Type.Literal(false),
	lessonTwo: Type.Literal("HELD"),
	independentHardwareVerified: Type.Literal(false),
};
const probability = Type.Number({ minimum: 0, maximum: 1 });
const response = Type.Union([
	Type.Object(
		{
			...policy,
			op: Type.Literal("classify"),
			basis: Type.Literal("student"),
			label: StringEnum(labels),
			probabilities: Type.Object(
				{
					verify: probability,
					media: probability,
					content: probability,
					clarify: probability,
					refuse: probability,
				},
				closed,
			),
		},
		closed,
	),
	Type.Object(
		{
			...policy,
			op: Type.Literal("classify"),
			basis: Type.Literal("empty"),
			label: Type.Literal("clarify"),
			probabilities: Type.Null(),
		},
		closed,
	),
	Type.Object(
		{
			...policy,
			op: Type.Literal("recall"),
			count: Type.Integer({ minimum: 0 }),
			records: Type.Array(
				Type.Object(
					{
						seal: Type.String({ pattern: "^[0-9a-f]{64}$" }),
						source: StringEnum(["standalone", "native", "inference", "companion", "external", "rejection", "v0"]),
						outcome: StringEnum(["drift", "fail", "held"]),
						behavioral: layers,
						numerical: layers,
					},
					closed,
				),
				{ maxItems: 10 },
			),
		},
		closed,
	),
]);

type Request = { op: "classify"; text: string; source: "request" } | { op: "recall"; view: (typeof views)[number] };

function absolute(name: string) {
	const value = process.env[name];
	if (!value || !isAbsolute(value)) throw new Error(`Set an absolute path for ${name}`);
	return value;
}

async function worker(req: Request, signal?: AbortSignal) {
	signal?.throwIfAborted();
	const cwd = absolute("FRAYMUS_GENESIS");
	const python = absolute("FRAYMUS_PYTHON");
	const env: NodeJS.ProcessEnv = { OPENBLAS_NUM_THREADS: "1", OMP_NUM_THREADS: "1" };
	for (const key of ["SystemRoot", "TEMP", "TMP", "TMPDIR", "LANG"]) if (process.env[key]) env[key] = process.env[key];
	if (req.op === "recall") env.FRAYMUS_EXCHANGE = absolute("FRAYMUS_EXCHANGE");
	const input = JSON.stringify(req);
	if (Buffer.byteLength(input) > 16384) throw new Error("Request too long");
	const raw = await new Promise<string>((resolve, reject) => {
		const child = execFile(
			python,
			["-I", "-B", "-X", "utf8", join(cwd, "academy", "bridge", "worker.py")],
			{ cwd, env, encoding: "utf8", windowsHide: true, timeout: 30000, maxBuffer: 32768, signal },
			(error, out) => {
				if (error) reject(new Error("Local FRAYMUS unavailable or request rejected"));
				else resolve(out);
			},
		);
		child.stdin?.on("error", () => reject(new Error("FRAYMUS input failed")));
		child.stdin?.end(input);
	});
	let result: unknown;
	try {
		result = JSON.parse(raw);
	} catch {
		throw new Error("Invalid FRAYMUS response");
	}
	if (!Value.Check(response, result) || result.op !== req.op) throw new Error("FRAYMUS contract mismatch");
	return result;
}

async function recall(view: (typeof views)[number], signal?: AbortSignal) {
	const result = await worker({ op: "recall", view }, signal);
	if (
		result.op !== "recall" ||
		result.records.length !== Math.min(10, result.count) ||
		result.records.some((r) => view !== "all" && r.outcome !== view)
	)
		throw new Error("Invalid evidence summary");
	return result;
}

async function classify(text: string, signal?: AbortSignal) {
	const provider = getClassifierApiProvider(api);
	if (!provider) throw new Error("FRAYMUS provider unavailable");
	const result = await provider.classify(
		model,
		{ state: { text }, questions: { intent: { type: "choice", instructions, criteria } } },
		{ signal },
	);
	const answer = result.answers.intent;
	if (result.stopReason !== "stop" || answer?.type !== "choice") throw new Error("No usable request text");
	return { intent: answer.choice, restrictedScore: answer.confidence, executionAuthorized: false };
}

export default function fraymus(pi: ExtensionAPI) {
	registerClassifierApiProvider(
		{
			api,
			async classify(target, ctx, options) {
				const text = ctx.state.text;
				const q = ctx.questions.intent;
				if (
					target.id !== model.id ||
					target.provider !== model.provider ||
					ctx.images?.length ||
					Object.keys(ctx.state).length !== 1 ||
					typeof text !== "string" ||
					!text.trim() ||
					text.length > 1024 ||
					Object.keys(ctx.questions).length !== 1 ||
					q?.type !== "choice" ||
					q.instructions !== instructions ||
					Object.keys(q.criteria).length !== labels.length ||
					labels.some((k) => q.criteria[k] !== criteria[k])
				)
					throw new Error("Only the fixed Lesson One question is supported");
				const r = await worker({ op: "classify", text, source: "request" }, options?.signal);
				if (r.op !== "classify" || r.basis !== "student")
					throw new Error("No classifiable words. Clarify the request.");
				const { label, probabilities } = r;
				const scores = Object.values(probabilities);
				if (Math.abs(scores.reduce((a, b) => a + b, 0) - 1) > 1e-6 || probabilities[label] !== Math.max(...scores))
					throw new Error("Inconsistent scores");
				return {
					api,
					provider: model.provider,
					model: model.id,
					answers: { intent: { type: "choice", choice: label, probabilities, confidence: probabilities[label] } },
					stopReason: "stop",
					timestamp: Date.now(),
				};
			},
		},
		"fraymus",
	);
	pi.registerCommand("fraymus-route", {
		description: "Inspect local intent and compare an operator selection",
		async handler(args, ctx) {
			const control = await ctx.ui.select("Compare against operator selection", ["none", "media", "verify"]);
			if (!control) return;
			const result = await classify(args);
			const conflict =
				control !== "none" && ["verify", "media"].includes(result.intent) && control !== result.intent;
			ctx.ui.notify(
				[
					conflict ? "conflict" : result.intent,
					`student ${result.intent}`,
					`restricted score ${result.restrictedScore.toFixed(6)}`,
					"execution disabled",
				].join(" | "),
				conflict ? "warning" : "info",
			);
		},
	});
	pi.registerCommand("fraymus-evidence", {
		description: "View local review metadata [all|drift|fail]",
		async handler(args, ctx) {
			const view = views.find((v) => v === (args.trim() || "all"));
			if (!view) throw new Error("Expected all, drift or fail");
			const result = await recall(view);
			ctx.ui.notify(
				[
					`${result.count} reviews | latest ${result.records.length} | Lesson Two held`,
					...result.records.map((r) =>
						[
							r.seal.slice(0, 12),
							r.source,
							r.outcome,
							`behavior ${r.behavioral}`,
							`numerical ${r.numerical}`,
						].join(" | "),
					),
				].join("\n"),
				"info",
			);
		},
	});
	pi.registerTool({
		name: "fraymus_evidence",
		defaultActive: false,
		label: "FRAYMUS evidence",
		description: "Read up to ten recent local review summaries. No raw testimony or approvals.",
		parameters: Type.Object({ view: StringEnum(views) }, closed),
		async execute(_id, params, signal) {
			const result = await recall(params.view, signal);
			return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
		},
	});
	pi.registerTool({
		name: "fraymus_intent",
		label: "FRAYMUS intent",
		description: "Estimate request intent locally. Scores are uncalibrated. Never authorizes actions.",
		parameters: Type.Object({ text: Type.String({ minLength: 1, maxLength: 1024 }) }, closed),
		async execute(_id, params, signal) {
			const result = await classify(params.text, signal);
			return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
		},
	});
}
