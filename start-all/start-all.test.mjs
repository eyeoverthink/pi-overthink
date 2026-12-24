// Runs the real script against small stand-in apps on spare ports. Run: node --test start-all/start-all.test.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const folder = mkdtempSync(join(here, "test-run-"));
const children = [];
let count = 0;

afterEach(async () => {
	for (const child of children.splice(0)) {
		child.kill();
		await child.ended;
	}
});
after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

async function until(check, what) {
	const end = Date.now() + 20000;
	while (Date.now() < end) {
		if (await check()) return;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	throw new Error(`waited too long for: ${what}`);
}

function listen(title) {
	return new Promise((resolve) => {
		const server = createServer((_request, response) => response.end(`<title>${title}</title>`));
		server.listen(0, "127.0.0.1", () => resolve(server));
	});
}

async function sparePort() {
	const server = await listen("");
	const { port } = server.address();
	await new Promise((resolve) => server.close(resolve));
	return port;
}

const answers = (port) =>
	fetch(`http://127.0.0.1:${port}`).then(
		(response) => response.text(),
		() => "",
	);

function app(name, port, code) {
	const serve = `require("http").createServer((q,r)=>r.end("<title>${name}</title>")).listen(${port},"127.0.0.1")`;
	const args = ["-e", code ?? serve];
	return { name, url: `http://127.0.0.1:${port}`, expect: `<title>${name}</title>`, start: [process.execPath, ...args] };
}

function list(apps) {
	const file = join(folder, `apps-${count++}.json`);
	writeFileSync(file, typeof apps === "string" ? apps : JSON.stringify({ apps }));
	return file;
}

function run(file) {
	const child = spawn(process.execPath, [join(here, "start-all.mjs"), file], {
		env: { ...process.env, START_ALL_PRINT: "1" },
		stdio: ["ignore", "pipe", "pipe"],
	});
	child.output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (child.output += chunk));
	child.ended = new Promise((resolve) => child.on("exit", (code) => resolve((child.code = code ?? -1))));
	children.push(child);
	return child;
}

const ended = (child) => until(() => child.code !== undefined, "the script to end");

test("apps that are off start in order and open, and stop with the script", async () => {
	const [a, b] = [await sparePort(), await sparePort()];
	const script = run(list([app("First", a), app("Second", b)]));
	await until(() => script.output.includes("Keep this window open"), "everything to start");
	assert.match(script.output, /OPEN http:\/\/127\.0\.0\.1:\d+[\s\S]*Second/);
	assert(script.output.indexOf(`OPEN http://127.0.0.1:${a}`) < script.output.indexOf(`OPEN http://127.0.0.1:${b}`));
	script.kill();
	await script.ended;
	await until(async () => !(await answers(a)) && !(await answers(b)), "the apps to stop");
});

test("an app that is already on is opened, not started again, and left on", async () => {
	const server = await listen("Mine");
	const { port } = server.address();
	const started = join(folder, "started-again");
	const code = `require("fs").writeFileSync(${JSON.stringify(started)},"")`;
	const script = run(list([app("Mine", port, code)]));
	await ended(script);
	assert.equal(script.code, 0, script.output);
	assert.match(script.output, new RegExp(`OPEN http://127.0.0.1:${port}`));
	assert.equal(existsSync(started), false);
	assert.match(await answers(port), /Mine/);
	server.close();
});

test("another program on an address is left alone, and the next app still starts", async () => {
	const server = await listen("Stranger");
	const { port } = server.address();
	const next = await sparePort();
	const script = run(list([app("Mine", port), app("Next", next)]));
	await until(() => script.output.includes("Keep this window open"), "the next app to start");
	assert.match(script.output, /Mine: another program is using/);
	assert(!script.output.includes(`OPEN http://127.0.0.1:${port}`));
	assert.match(await answers(port), /Stranger/);
	server.close();
});

test("an app that stops at once or cannot be found is named, and the next app still starts", async () => {
	const next = await sparePort();
	const missing = { ...app("Missing", await sparePort()), start: [join(folder, "no-such-program.exe")] };
	const script = run(list([app("Broken", await sparePort(), "process.exit(3)"), missing, app("Next", next)]));
	await until(() => script.output.includes("Keep this window open"), "the next app to start");
	assert.match(script.output, /Broken: did not start/);
	assert.match(script.output, /Missing: did not start/);
	assert.match(await answers(next), /Next/);
});

test("a second run while the first is open starts nothing", async () => {
	const port = await sparePort();
	const file = list([app("Mine", port)]);
	const first = run(file);
	await until(() => first.output.includes("Keep this window open"), "the first run");
	const second = run(file);
	await ended(second);
	assert.equal(second.code, 0, second.output);
	assert.match(second.output, new RegExp(`OPEN http://127.0.0.1:${port}`));
	assert.equal(first.code, undefined);
	assert.match(await answers(port), /Mine/);
});

test("a window program starts only when it is not running, and outlives the script", async () => {
	const port = await sparePort();
	const window = app("Window", port);
	const running = { name: "Running", process: "node.exe", start: [process.execPath, "-e", "process.exit(9)"] };
	const script = run(list([running, { name: "Window", process: "no-such-window.exe", start: window.start }]));
	await ended(script);
	assert.equal(script.code, 0, script.output);
	assert.match(script.output, /Running: already on/);
	await until(async () => (await answers(port)).includes("Window"), "the window program");
	const owner = await fetch(`http://127.0.0.1:${port}`);
	assert.equal(owner.status, 200);
	spawn("powershell.exe", [
		"-NoProfile",
		"-Command",
		`Stop-Process -Id (Get-NetTCPConnection -LocalPort ${port} -State Listen).OwningProcess`,
	]);
	await until(async () => !(await answers(port)), "the stand-in window to stop");
});

test("a list with a mistake, or an address on another computer, starts nothing", async () => {
	const cases = [
		["{", /not valid JSON/],
		[[{ name: "Away", url: "http://example.com", expect: "x", start: ["a"] }], /this computer/],
		[[{ name: "Half", url: "http://127.0.0.1:1", start: ["a"] }], /expect/],
		[[], /no apps/],
	];
	for (const [apps, message] of cases) {
		const script = run(list(apps));
		await ended(script);
		assert.equal(script.code, 1);
		assert.match(script.output, message);
	}
});
