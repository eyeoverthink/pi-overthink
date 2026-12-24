// Starts every app in a list, one after another, and opens each one when it answers. Windows, Node 22.19 or newer.
// The window this runs in owns the apps it started: closing it stops them. Apps that were already on are left alone.
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";

const printOnly = process.env.START_ALL_PRINT === "1";
const listFile = resolve(process.argv[2] ?? join(homedir(), ".start-all.json"));
const logs = join(dirname(listFile), "logs");
const owned = [];
const problems = [];

/** Reads and checks the list. Throws a message that says what to fix. */
function readList(file) {
	let list;
	try {
		list = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
	} catch (error) {
		throw new Error(error.code === "ENOENT" ? `No list of apps at ${file}` : `${file} is not valid JSON: ${error.message}`);
	}
	if (!Array.isArray(list?.apps) || list.apps.length === 0) throw new Error(`${file} has no apps in it.`);
	for (const app of list.apps) {
		const name = app?.name;
		if (typeof name !== "string" || !/^[\w '&().-]+$/.test(name)) throw new Error("Every app needs a plain name.");
		if (!Array.isArray(app.start) || app.start.length === 0 || !app.start.every((part) => typeof part === "string"))
			throw new Error(`${name}: "start" must be a list: the program, then its arguments.`);
		if (app.process !== undefined) continue;
		if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+(\/|$)/.test(app.url ?? "") || (app.check && !app.check.startsWith("/")))
			throw new Error(`${name}: "url" must be an http address on this computer, with a port.`);
		if (typeof app.expect !== "string" || !app.expect)
			throw new Error(`${name}: "expect" must be some text that only this app answers with.`);
	}
	return list.apps;
}

/** Who answers at the app's address: "ours", "other" for a different program, or "nobody". */
async function whoAnswers(app) {
	try {
		const response = await fetch(new URL(app.check ?? "", app.url), { signal: AbortSignal.timeout(5000) });
		return (await response.text()).includes(app.expect) ? "ours" : "other";
	} catch (error) {
		return error.name === "TimeoutError" ? "other" : "nobody";
	}
}

function isRunning(processName) {
	return new Promise((done) => {
		execFile("tasklist.exe", ["/NH", "/FI", `IMAGENAME eq ${processName}`], { windowsHide: true }, (_error, output) =>
			done(String(output).toLowerCase().includes(processName.toLowerCase())),
		);
	});
}

function openPage(app) {
	if (app.open === false) return;
	if (printOnly) console.log(`OPEN ${app.url}`);
	else spawn("rundll32.exe", ["url.dll,FileProtocolHandler", app.url], { stdio: "ignore" });
}

function problem(app, text) {
	problems.push(app.name);
	console.log(`  ${app.name}: ${text}`);
}

/** Starts one program. Servers write to a log file and stop with this window; window programs live on their own. */
function launch(app) {
	const [program, ...args] = app.start;
	const alone = app.process !== undefined;
	const log = join(logs, `${app.name.replace(/\W+/g, "-").toLowerCase()}.log`);
	mkdirSync(logs, { recursive: true });
	const output = openSync(log, "w");
	const child = spawn(program, args, { cwd: app.folder, detached: alone, stdio: ["ignore", output, output] });
	closeSync(output);
	const run = { child, log, failed: false };
	child.on("error", () => {
		run.failed = true;
	});
	// A start script may finish well and leave its app running, so only a bad ending counts.
	child.on("exit", (code) => {
		run.failed ||= code !== 0;
	});
	return run;
}

async function startWindow(app, mayStart) {
	if (await isRunning(app.process)) return console.log(`  ${app.name}: already on`);
	if (!mayStart) return problem(app, "off. Close the other Start All window, then try again.");
	const run = launch(app);
	await new Promise((done) => {
		run.child.once("spawn", done);
		run.child.once("error", done);
	});
	if (run.failed) return problem(app, "did not start. The program was not found.");
	run.child.unref();
	console.log(`  ${app.name}: started`);
}

async function startServer(app, mayStart) {
	const before = await whoAnswers(app);
	if (before === "other") return problem(app, `another program is using ${app.url}, or it is not answering.`);
	if (before === "ours") {
		console.log(`  ${app.name}: already on`);
		return openPage(app);
	}
	if (!mayStart) return problem(app, "off. Close the other Start All window, then try again.");
	const run = launch(app);
	const end = Date.now() + (app.wait ?? 60) * 1000;
	while (Date.now() < end) {
		if ((await whoAnswers(app)) === "ours") {
			console.log(`  ${app.name}: started`);
			if (run.child.exitCode === null) owned.push(app.name);
			return openPage(app);
		}
		if (run.failed) break;
		await new Promise((done) => setTimeout(done, 250));
	}
	if (run.child.exitCode === null) run.child.kill();
	problem(app, `did not start. What it said is in ${run.log}`);
}

/** True for the first run of this list. The name is freed by Windows when the window closes. */
function claim() {
	const name = createHash("sha256").update(listFile.toLowerCase()).digest("hex").slice(0, 16);
	return new Promise((done) => {
		const lock = createServer((socket) => socket.destroy());
		lock.once("error", () => done(false));
		lock.listen(`\\\\.\\pipe\\start-all-${name}`, () => done(true));
	});
}

async function pause() {
	if (!process.stdin.isTTY) return;
	const prompt = createInterface({ input: process.stdin, output: process.stdout });
	await prompt.question("Press Enter to close this window.");
	prompt.close();
}

let apps;
try {
	apps = readList(listFile);
} catch (error) {
	console.log(error.message);
	await pause();
	process.exit(1);
}
process.title = "Start All";
const first = await claim();
console.log(first ? "Starting your apps, one after another.\n" : "Start All is already open. Opening what is on.\n");
for (const app of apps) await (app.process === undefined ? startServer(app, first) : startWindow(app, first));
if (problems.length) console.log(`\nNeeds a look: ${problems.join(", ")}.`);
if (owned.length) {
	console.log(`\nKeep this window open. Closing it stops: ${owned.join(", ")}.`);
} else {
	if (problems.length) await pause();
	process.exit(problems.length ? 1 : 0);
}
