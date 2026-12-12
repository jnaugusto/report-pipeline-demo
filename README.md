# Report pipeline demo

A small re-creation of a queue-and-worker PDF report pipeline, with invented catalog data. It backs the live demo on jnaugusto.com. It is not the Logmaster system and uses none of its code or data.

**What it does.** A visitor names a catalog, picks a colour theme and a layout, and asks for 50, 150 or 300 pages. The API cuts the report into chunks of 25 pages and puts them on a BullMQ queue. Workers render each chunk with Playwright (one browser per render slot, up to three; the visitor chooses how many to use), a parent job merges the chunks with pdf-lib, and Ghostscript compresses the result. Every step is published as an event, and the page draws them live over Server-Sent Events. A "fault" switch makes one chunk fail once, so the retry is visible; the "old way" mode renders everything in one job with no retry.

**Honest numbers.** How much the queue helps depends on the machine. On a 16-core Linux server, 150 pages took about 0.84 s with one worker, 0.47 s with three and 0.70 s as one request (single runs). On a laptop the same report took 3.7 to 4.1 s through the queue against 2.9 s in one go, and extra workers saved only about 10%. Either way, the queue also gives live progress, retries and the option to put workers on more machines.

## Run it locally

```bash
redis-server --port 6390 --save "" &                      # a throwaway Redis
export REDIS_URL=redis://127.0.0.1:6390 CHROME_CHANNEL=chrome
node src/worker.mjs &                                    # needs Chrome (or the bundled Chromium) and Ghostscript
node src/api.mjs                                         # http://127.0.0.1:8788
npm test                                                 # builds real reports and checks the limits
```

## Run it on a server

```bash
docker compose up -d --build        # redis + api + worker; the API listens on 127.0.0.1:8788 only
```

Point a tunnel (or any reverse proxy) at `http://localhost:8788`. To serve it under a path of a hostname you already have, set `BASE_PATH=/report-demo` and route that path here. The API reads the visitor's address from `CF-Connecting-IP`, so keep the proxy in front of it.

## Limits (all in `src/config.mjs`)

Page counts are a fixed list, the "old way" is capped at 150 pages, each visitor gets one report at a time with a 20 s cooldown, at most 3 reports run in total, the queue holds at most 60 chunks, and finished files are deleted after 15 minutes. Templates and data live on the server: visitors send a size, a mode, a worker count, a switch and a small design (a name limited to letters, numbers and a few punctuation marks, one of four themes, one of two layouts), never HTML.
