import { FlowProducer, Queue } from "bullmq";
import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { config } from "./config.mjs";
import { emit, makeRedis } from "./events.mjs";

export const jobDir = (id) => path.join(config.dataDir, "jobs", id);
export const newId = () => randomBytes(8).toString("hex");

const connection = makeRedis();
export const chunkQueue = new Queue("chunks", { connection });
const flow = new FlowProducer({ connection });

const jobOpts = { attempts: 2, backoff: { type: "fixed", delay: 500 }, removeOnComplete: { age: 600 }, removeOnFail: { age: 600 } };

// "queued": the pattern worth showing. A report is cut into chunks, the chunks are rendered in
// parallel by workers, and one parent job merges them once every child has finished.
// "blocking": the old way. One job, one render, no progress until the very end.
export async function enqueue({ id, pages, mode, fault = false, design, workers = config.slots }) {
	if (mode === "blocking") workers = 1;
	await mkdir(jobDir(id), { recursive: true });
	const chunks = mode === "blocking" ? [[1, pages]] : cutIntoChunks(pages);
	await emit(id, { type: "queued", mode, pages, chunks: chunks.length, chunkPages: config.chunkPages, fault, design, workers });
	for (const [i] of chunks.entries()) await emit(id, { type: "chunk:waiting", chunk: i, from: chunks[i][0], to: chunks[i][1] });
	const children = chunks.map(([from, to], i) => ({
		name: "chunk",
		queueName: "chunks",
		// With the fault switch on, the middle chunk fails its first attempt. The queue retries it; the old way has no retry.
		data: { id, i, from, to, pages, mode, design, workers, fault: fault && i === Math.floor(chunks.length / 2) },
		opts: { ...jobOpts, attempts: mode === "blocking" ? 1 : 2, jobId: `${id}-c${i}`, failParentOnFailure: true },
	}));
	await flow.add({ name: "merge", queueName: "merge", data: { id, pages, mode, chunks: chunks.length }, opts: { ...jobOpts, jobId: `${id}-m`, attempts: 1 }, children });
}

export function cutIntoChunks(pages) {
	const out = [];
	for (let from = 1; from <= pages; from += config.chunkPages) out.push([from, Math.min(pages, from + config.chunkPages - 1)]);
	return out;
}

export async function queuedChunks() {
	const c = await chunkQueue.getJobCounts("waiting", "active", "delayed");
	return c.waiting + c.active + c.delayed;
}
