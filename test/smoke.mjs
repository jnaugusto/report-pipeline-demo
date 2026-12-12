// One runnable check: starts the API and a worker against a throwaway Redis, builds real reports and
// checks the PDF page counts and the limits. Needs a Redis on REDIS_URL and Chrome (CHROME_CHANNEL=chrome) or the bundled Chromium.
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";

const PORT = 8791;
const base = `http://127.0.0.1:${PORT}`;
const dataDir = await mkdtemp(path.join(tmpdir(), "rpd-"));
const env = { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, REDIS_URL: process.env.REDIS_URL ?? "redis://127.0.0.1:6390", IP_COOLDOWN_SECONDS: "3" };
const procs = ["api", "worker"].map((n) => spawn("node", [`src/${n}.mjs`], { env, stdio: ["ignore", "pipe", "inherit"] }));
const stop = () => procs.forEach((p) => p.kill("SIGTERM"));
process.on("exit", stop);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 60; i++) {
	if (await fetch(`${base}/health`).then((r) => r.ok).catch(() => false)) break;
	await sleep(500);
}

async function runJob(body) {
	const res = await fetch(`${base}/jobs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	assert.equal(res.status, 201, `create ${JSON.stringify(body)} -> ${res.status}`);
	const { id } = await res.json();
	const events = [];
	const stream = await fetch(`${base}/jobs/${id}/events`);
	const reader = stream.body.getReader();
	const dec = new TextDecoder();
	let buf = "";
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		buf += dec.decode(value);
		for (const part of buf.split("\n\n").slice(0, -1)) if (part.startsWith("data: ")) events.push(JSON.parse(part.slice(6)));
		buf = buf.slice(buf.lastIndexOf("\n\n") + 2);
	}
	const last = events.at(-1);
	assert.equal(last.type, "done", `job ended with ${last.type}`);
	const pdf = await PDFDocument.load(Buffer.from(await (await fetch(`${base}/jobs/${id}/file`)).arrayBuffer()));
	return { id, events, pdfPages: pdf.getPageCount(), last };
}

try {
	const t0 = Date.now();
	const q = await runJob({ pages: 50, mode: "queued", design: { title: "Tita Nena's Hardware", theme: "ember", layout: "list" } });
	const queuedMs = Date.now() - t0;
	assert.equal(q.pdfPages, 50);
	const starts = q.events.filter((e) => e.type === "chunk:start");
	const dones = q.events.filter((e) => e.type === "chunk:done");
	assert.equal(starts.length, 2);
	assert.equal(dones.length, 2);
	assert.ok(q.events.some((e) => e.type === "merge:done") && q.events.some((e) => e.type === "compress:done"));
	console.log(`queued 50 pages: ${queuedMs} ms, ${q.last.bytes} bytes, events ${q.events.length}`);

	// Limits: a second job straight away from the same visitor is refused, and bad input is rejected.
	const again = await fetch(`${base}/jobs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pages: 50, mode: "queued" }) });
	assert.equal(again.status, 429, "cooldown should refuse a second job");
	const bad = await fetch(`${base}/jobs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pages: 999999, mode: "queued" }) });
	assert.equal(bad.status, 400);
	const tooMany = await fetch(`${base}/jobs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pages: 300, mode: "blocking" }) });
	assert.equal(tooMany.status, 400, "blocking mode is capped");
	for (const design of [{ title: "<script>alert(1)</script>" }, { theme: "nope" }, { layout: "x" }, { title: "x".repeat(40) }, "str"]) {
		const r = await fetch(`${base}/jobs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pages: 50, mode: "queued", design }) });
		assert.equal(r.status, 400, `design ${JSON.stringify(design)} should be rejected`);
	}

	await sleep(3500);
	const t1 = Date.now();
	const b = await runJob({ pages: 50, mode: "blocking" });
	assert.equal(b.pdfPages, 50);
	console.log(`blocking 50 pages: ${Date.now() - t1} ms`);

	// Workers control: with one worker, no two chunks are ever rendering at the same time.
	await sleep(3500);
	const one = await runJob({ pages: 50, mode: "queued", workers: 1 });
	let active = 0;
	for (const e of one.events) {
		if (e.type === "chunk:start") assert.ok(++active <= 1, "one worker must render one chunk at a time");
		if (e.type === "chunk:done") active--;
	}
	const badWorkers = await fetch(`${base}/jobs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pages: 50, mode: "queued", workers: 9 }) });
	assert.equal(badWorkers.status, 400);

	// Fault switch: the queue retries the failed chunk and still delivers; the one-request way fails outright.
	await sleep(3500);
	const f = await runJob({ pages: 50, mode: "queued", fault: true });
	assert.equal(f.pdfPages, 50);
	assert.ok(f.events.some((e) => e.type === "chunk:failed" && e.willRetry), "a chunk should fail once and retry");
	await sleep(3500);
	const res = await fetch(`${base}/jobs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pages: 50, mode: "blocking", fault: true }) });
	const { id: failId } = await res.json();
	const text = await (await fetch(`${base}/jobs/${failId}/events`)).text();
	assert.ok(text.includes('"type":"failed"'), "blocking with a fault should fail the whole report");
	console.log("fault switch: queue recovered, one-request way failed");
	console.log("OK");
} finally {
	stop();
	await rm(dataDir, { recursive: true, force: true });
}
