import { Worker } from "bullmq";
import { execFile } from "node:child_process";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { PDFDocument } from "pdf-lib";
import { config } from "./config.mjs";
import { emit, makeRedis, releaseJob } from "./events.mjs";
import { jobDir } from "./pipeline.mjs";
import { closeBrowser, getBrowser, renderPages } from "./render.mjs";

const run = promisify(execFile);
const connection = makeRedis();

// Each in-flight chunk holds a numbered slot, so the demo page can show which worker has which chunk.
// Each report may use up to `workers` render slots at once, numbered so the page can show who has what.
// ponytail: this limit lives in one process. With more than one worker container, move it to Redis.
const reports = new Map();
async function takeSlot(id, limit) {
	let r = reports.get(id);
	if (!r) reports.set(id, (r = { busy: Array(limit).fill(false), waiting: [] }));
	for (;;) {
		const i = r.busy.indexOf(false);
		if (i !== -1) {
			r.busy[i] = true;
			return i;
		}
		await new Promise((resolve) => r.waiting.push(resolve));
	}
}
function freeSlot(id, i) {
	const r = reports.get(id);
	r.busy[i] = false;
	const next = r.waiting.shift();
	if (next) next();
	else if (!r.busy.includes(true)) reports.delete(id);
}

const chunkWorker = new Worker(
	"chunks",
	async (job) => {
		const { id, i, from, to, pages, fault, design, workers = config.slots } = job.data;
		const slot = await takeSlot(id, workers);
		const started = Date.now();
		try {
			await emit(id, { type: "chunk:start", chunk: i, slot, from, to, attempt: job.attemptsMade + 1 });
			if (fault && job.attemptsMade === 0) {
				await new Promise((r) => setTimeout(r, 900)); // let the failure be visible, like a worker dying mid-chunk
				throw new Error("simulated fault");
			}
			const pdf = await Promise.race([
				renderPages(from, to, pages, design),
				new Promise((_, reject) => setTimeout(() => reject(new Error("chunk timed out")), config.jobTimeoutMs)),
			]);
			await writeFile(path.join(jobDir(id), `chunk-${String(i).padStart(3, "0")}.pdf`), pdf);
			await emit(id, { type: "chunk:done", chunk: i, slot, ms: Date.now() - started, bytes: pdf.length, pages: to - from + 1 });
		} catch (err) {
			await emit(id, { type: "chunk:failed", chunk: i, slot, attempt: job.attemptsMade + 1, willRetry: job.attemptsMade + 1 < (job.opts.attempts ?? 1), reason: String(err.message) });
			throw err;
		} finally {
			freeSlot(id, slot);
		}
	},
	{ connection, concurrency: config.slots },
);

// The parent job only runs after every chunk has finished.
const mergeWorker = new Worker(
	"merge",
	async (job) => {
		const { id, pages, mode, chunks } = job.data;
		const dir = jobDir(id);
		const raw = path.join(dir, "merged.pdf");
		const final = path.join(dir, "report.pdf");
		let started = Date.now();

		await emit(id, { type: "merge:start", chunks });
		const out = await PDFDocument.create();
		for (let i = 0; i < chunks; i++) {
			const src = await PDFDocument.load(await readFile(path.join(dir, `chunk-${String(i).padStart(3, "0")}.pdf`)));
			for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p);
		}
		await writeFile(raw, await out.save({ useObjectStreams: true }));
		const before = (await stat(raw)).size;
		await emit(id, { type: "merge:done", ms: Date.now() - started, bytes: before, pages: out.getPageCount() });

		started = Date.now();
		await emit(id, { type: "compress:start" });
		let after = before;
		try {
			await run("gs", ["-sDEVICE=pdfwrite", "-dCompatibilityLevel=1.5", "-dPDFSETTINGS=/ebook", "-dNOPAUSE", "-dBATCH", "-dQUIET", `-sOutputFile=${final}`, raw], { timeout: 60_000 });
			after = (await stat(final)).size;
			if (after >= before) throw new Error("no gain");
		} catch {
			await writeFile(final, await readFile(raw)); // keep the merged file when compression does not help
			after = before;
		}
		await emit(id, { type: "compress:done", ms: Date.now() - started, before, after });

		await emit(id, { type: "done", pages: out.getPageCount(), bytes: after, mode });
		await releaseJob(id);
	},
	{ connection, concurrency: 1 },
);

for (const w of [chunkWorker, mergeWorker]) {
	w.on("failed", async (job, err) => {
		if (!job) return;
		const id = job.data?.id;
		// A chunk retries once. Only a final failure ends the report.
		if (id && job.attemptsMade >= (job.opts.attempts ?? 1)) {
			const reason = job.data?.mode === "blocking" ? "The single request failed, and there is no retry: the whole report starts again." : "A worker could not finish this report.";
			await emit(id, { type: "failed", reason });
			await releaseJob(id);
		}
		console.error("job failed", job.name, err.message);
	});
}

await getBrowser(); // start the one browser up front, so the first visitor does not wait for it
console.log(`worker ready: ${config.slots} slots`);

const stop = async () => {
	// Finish the chunks in flight before exiting, so a deploy never drops a report half-way.
	await Promise.all([chunkWorker.close(), mergeWorker.close()]);
	await closeBrowser();
	process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
