// Times the same report both ways at each size. Start the API and worker first (see README).
const base = process.env.BASE ?? "http://127.0.0.1:8792";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function time(pages, mode) {
	const t = Date.now();
	const res = await fetch(`${base}/jobs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pages, mode }) });
	if (res.status !== 201) return `refused ${res.status}`;
	const { id } = await res.json();
	const s = await fetch(`${base}/jobs/${id}/events`);
	const r = s.body.getReader();
	let first = null;
	let buf = "";
	for (;;) {
		const { done, value } = await r.read();
		if (done) break;
		buf += new TextDecoder().decode(value);
		if (first === null && buf.includes('"chunk:done"')) first = Date.now() - t;
	}
	return { totalMs: Date.now() - t, firstChunkMs: first };
}
for (const pages of [50, 150, 300]) {
	for (const mode of pages <= 150 ? ["blocking", "queued"] : ["queued"]) {
		console.log(pages, mode, JSON.stringify(await time(pages, mode)));
		await sleep(Number(process.env.GAP ?? 4000));
	}
}
