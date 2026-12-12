import { Redis } from "ioredis";
import { config } from "./config.mjs";

// BullMQ needs this option on the connections it shares with workers.
export const makeRedis = () => new Redis(config.redisUrl, { maxRetriesPerRequest: null });

export const redis = makeRedis();

// Every event is appended to a short-lived log AND published, so a page that connects a moment late
// can replay what it missed. `n` is the event's position in the log, used to drop duplicates.
export async function emit(id, event) {
	const t = Date.now();
	const key = `evlog:${id}`;
	const n = await redis.rpush(key, "x");
	const full = { n, t, ...event };
	await redis.lset(key, n - 1, JSON.stringify(full));
	await redis.expire(key, config.eventTtlSeconds);
	await redis.publish(`ev:${id}`, JSON.stringify(full));
	return full;
}

export const readLog = async (id) => (await redis.lrange(`evlog:${id}`, 0, -1)).map((s) => JSON.parse(s));

// Whole-demo and per-visitor limits, all kept in Redis so API restarts do not reset them.
export async function reserveJob({ ip, id }) {
	const now = Date.now();
	await redis.zremrangebyscore("active", 0, now); // drop jobs whose safety timer has expired
	if ((await redis.zcard("active")) >= config.maxActiveJobs) return { ok: false, reason: "busy" };
	const cooldown = await redis.set(`cool:${ip}`, "1", "EX", config.ipCooldownSeconds, "NX");
	if (!cooldown) return { ok: false, reason: "cooldown", retryAfter: await redis.ttl(`cool:${ip}`) };
	if (await redis.get(`ipjob:${ip}`)) return { ok: false, reason: "one-at-a-time" };
	await redis.zadd("active", now + config.jobTimeoutMs + 30_000, id);
	await redis.set(`ipjob:${ip}`, id, "EX", Math.ceil(config.jobTimeoutMs / 1000) + 30);
	await redis.set(`jobip:${id}`, ip, "EX", config.fileTtlSeconds);
	return { ok: true };
}

export async function releaseJob(id) {
	const ip = await redis.get(`jobip:${id}`);
	await redis.zrem("active", id);
	if (ip) await redis.del(`ipjob:${ip}`);
}
