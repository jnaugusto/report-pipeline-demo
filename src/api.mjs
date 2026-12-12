import cors from "@fastify/cors";
import Fastify from "fastify";
import { createReadStream } from "node:fs";
import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { cleanDesign, LAYOUTS, THEMES } from "./catalog.mjs";
import { config } from "./config.mjs";
import { emit, makeRedis, readLog, redis, releaseJob, reserveJob } from "./events.mjs";
import { enqueue, jobDir, newId, queuedChunks } from "./pipeline.mjs";

const app = Fastify({
	logger: { level: "info" },
	trustProxy: true,
	bodyLimit: 2048,
	// Behind a path route the proxy does not strip the prefix, so drop it here.
	rewriteUrl: (req) => (config.basePath && req.url.startsWith(config.basePath) ? req.url.slice(config.basePath.length) || "/" : req.url),
});
await app.register(cors, { origin: config.origins, methods: ["GET", "POST"], maxAge: 600 });

// Behind the tunnel every request comes from the tunnel itself, so the visitor's address is in this header.
const visitor = (req) => String(req.headers["cf-connecting-ip"] || req.ip);
const noStore = (reply) => reply.header("Cache-Control", "no-store");

app.get("/health", async (_req, reply) => {
	noStore(reply);
	const [active, chunks] = await Promise.all([redis.zcard("active"), queuedChunks()]);
	return { ok: true, activeJobs: active, maxActiveJobs: config.maxActiveJobs, queuedChunks: chunks, slots: config.slots, pageChoices: config.pageChoices, chunkPages: config.chunkPages, themes: THEMES, layouts: Object.keys(LAYOUTS) };
});

app.post("/jobs", async (req, reply) => {
	noStore(reply);
	const { pages, mode, fault = false, workers = config.slots } = req.body ?? {};
	if (!Number.isInteger(workers) || workers < 1 || workers > config.slots) return reply.code(400).send({ error: "bad-request" });
	const design = cleanDesign(req.body?.design);
	if (!design) return reply.code(400).send({ error: "bad-design" });
	if (!config.pageChoices.includes(pages) || !["queued", "blocking"].includes(mode) || typeof fault !== "boolean") return reply.code(400).send({ error: "bad-request" });
	if (mode === "blocking" && pages > config.blockingMaxPages) return reply.code(400).send({ error: "too-many-pages-for-blocking", max: config.blockingMaxPages });
	if ((await queuedChunks()) >= config.maxQueuedChunks) return reply.code(429).send({ error: "busy" });

	const id = newId();
	const got = await reserveJob({ ip: visitor(req), id });
	if (!got.ok) {
		if (got.retryAfter) reply.header("Retry-After", String(got.retryAfter));
		return reply.code(429).send({ error: got.reason, retryAfter: got.retryAfter });
	}
	try {
		await enqueue({ id, pages, mode, fault, design, workers });
	} catch (err) {
		await releaseJob(id);
		req.log.error(err);
		return reply.code(500).send({ error: "could-not-queue" });
	}
	return reply.code(201).send({ id });
});

let sseClients = 0;
app.get("/jobs/:id/events", async (req, reply) => {
	const { id } = req.params;
	if (!/^[a-f0-9]{16}$/.test(id)) return reply.code(404).send();
	if (sseClients >= config.maxSseClients) return reply.code(503).send({ error: "busy" });
	sseClients++;

	reply.hijack();
	const res = reply.raw;
	res.writeHead(200, {
		"Content-Type": "text/event-stream",
		"Cache-Control": "no-store",
		Connection: "keep-alive",
		"X-Accel-Buffering": "no",
		"Access-Control-Allow-Origin": config.origins.includes(req.headers.origin) ? req.headers.origin : config.origins[0],
		Vary: "Origin",
	});

	// Subscribe first, then replay the log, so nothing falls in the gap between the two.
	const sub = makeRedis();
	const buffered = [];
	let replayed = false;
	let lastN = 0;
	let finished = false;
	const send = (ev) => {
		if (ev.n <= lastN) return;
		lastN = ev.n;
		res.write(`data: ${JSON.stringify(ev)}\n\n`);
		if (ev.type === "done" || ev.type === "failed") finish();
	};
	const finish = () => {
		if (finished) return;
		finished = true;
		clearInterval(beat);
		sub.disconnect();
		sseClients--;
		res.end();
	};
	const beat = setInterval(() => res.write(": ping\n\n"), 15_000);
	sub.on("message", (_ch, msg) => (replayed ? send(JSON.parse(msg)) : buffered.push(JSON.parse(msg))));
	await sub.subscribe(`ev:${id}`);
	for (const ev of await readLog(id)) send(ev);
	replayed = true;
	for (const ev of buffered) send(ev);
	req.raw.on("close", finish);
});

app.get("/jobs/:id/file", async (req, reply) => {
	const { id } = req.params;
	if (!/^[a-f0-9]{16}$/.test(id)) return reply.code(404).send();
	const file = path.join(jobDir(id), "report.pdf");
	const info = await stat(file).catch(() => null);
	if (!info) return reply.code(404).send({ error: "gone" });
	return reply
		.header("Content-Type", "application/pdf")
		.header("Content-Length", info.size)
		.header("Content-Disposition", `attachment; filename="catalog-demo-${id.slice(0, 6)}.pdf"`)
		.header("Cache-Control", "no-store")
		.send(createReadStream(file));
});

// Reports are deleted a few minutes after they finish: nothing here is kept.
async function sweep() {
	const root = path.join(config.dataDir, "jobs");
	for (const name of await readdir(root).catch(() => [])) {
		const dir = path.join(root, name);
		const info = await stat(dir).catch(() => null);
		if (info && Date.now() - info.mtimeMs > config.fileTtlSeconds * 1000) await rm(dir, { recursive: true, force: true });
	}
}
setInterval(() => sweep().catch(() => {}), 120_000).unref();
await sweep();

// emit is re-exported for the smoke test.
export { emit };
await app.listen({ port: config.port, host: process.env.HOST ?? "127.0.0.1" });
