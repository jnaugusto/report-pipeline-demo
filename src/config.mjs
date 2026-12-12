// All limits live here: this is a public endpoint that does heavy work, so every cap is explicit.
const int = (name, fallback) => Number.parseInt(process.env[name] ?? "", 10) || fallback;

export const config = {
	port: int("PORT", 8788),
	basePath: (process.env.BASE_PATH ?? "").replace(/\/$/, ""), // e.g. "/report-demo" when a proxy routes a path of a shared hostname here
	redisUrl: process.env.REDIS_URL ?? "redis://127.0.0.1:6379",
	dataDir: process.env.DATA_DIR ?? "./data",
	// Browsers allowed to call the API. The demo page lives on the portfolio site.
	origins: (process.env.ALLOWED_ORIGINS ?? "https://www.jnaugusto.com,https://jnaugusto.com,http://localhost:4401,http://localhost:4321")
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean),

	pageChoices: [50, 150, 300], // total pages a visitor may ask for
	blockingMaxPages: 150, // the "old way" renders everything in one go, so it gets a lower cap
	chunkPages: 25, // pages per chunk, like the production report worker's chunking
	slots: int("WORKER_SLOTS", 3), // chunks rendered at the same time, sharing one browser
	maxActiveJobs: int("MAX_ACTIVE_JOBS", 3), // whole demo, all visitors
	maxQueuedChunks: int("MAX_QUEUED_CHUNKS", 60),
	ipCooldownSeconds: int("IP_COOLDOWN_SECONDS", 20),
	jobTimeoutMs: int("JOB_TIMEOUT_MS", 120_000),
	fileTtlSeconds: int("FILE_TTL_SECONDS", 900),
	eventTtlSeconds: 900,
	maxSseClients: int("MAX_SSE_CLIENTS", 40),
	chromeChannel: process.env.CHROME_CHANNEL || undefined, // "chrome" on a laptop; the server image uses its bundled Chromium
};
