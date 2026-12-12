import Handlebars from "handlebars";
import { chromium } from "playwright-core";
import { config } from "./config.mjs";
import { cleanDesign, pageData, THEMES } from "./catalog.mjs";

Handlebars.registerHelper("poly", (sides, rotate) => {
	const pts = [];
	for (let i = 0; i < sides; i++) {
		const a = ((i / sides) * 360 + rotate - 90) * (Math.PI / 180);
		pts.push(`${(24 + 19 * Math.cos(a)).toFixed(1)},${(24 + 19 * Math.sin(a)).toFixed(1)}`);
	}
	return pts.join(" ");
});

const css = `
@page { size: A4; margin: 0 }
* { box-sizing: border-box; margin: 0 }
body { font-family: "Inter", "Liberation Sans", "Helvetica Neue", Arial, sans-serif; color: #1c2b33; font-size: 9.5pt }
.page { width: 210mm; height: 297mm; position: relative; overflow: hidden; page-break-after: always; background: #fbfaf7 }
.top { display: flex; justify-content: space-between; align-items: center; padding: 11mm 14mm 0; font-size: 8pt; letter-spacing: .12em; text-transform: uppercase; color: #5a6b73 }
.top b { color: var(--brand) }
.foot { position: absolute; left: 14mm; right: 14mm; bottom: 9mm; display: flex; justify-content: space-between; font-size: 7.5pt; color: #7a8a91; border-top: .3mm solid #d9dfe1; padding-top: 3mm }
.cover { background: var(--brand); color: #f4efe3; padding: 38mm 18mm }
.cover .mark { width: 22mm; height: 22mm; border: .8mm solid var(--accent); transform: rotate(45deg); margin-bottom: 20mm }
.cover h1 { font-size: 40pt; line-height: 1.05; font-weight: 800; letter-spacing: -.02em }
.cover h1 span { color: var(--accent) }
.cover p { margin-top: 10mm; font-size: 13pt; max-width: 120mm; line-height: 1.5; color: #cfe3e6 }
.cover .meta { position: absolute; left: 18mm; bottom: 20mm; font-size: 9pt; letter-spacing: .14em; text-transform: uppercase; color: #9ec3c9 }
.toc { padding: 30mm 18mm }
.toc h2, .sec h2 { font-size: 22pt; letter-spacing: -.01em; color: var(--brand) }
.toc ul { list-style: none; margin-top: 12mm; padding: 0 }
.toc li { display: flex; align-items: baseline; gap: 4mm; padding: 4.2mm 0; border-bottom: .3mm solid #e1e5e6; font-size: 12pt }
.toc li i { flex: 1; border-bottom: .3mm dotted #b9c4c8 }
.toc li em { font-style: normal; color: #5a6b73 }
.sec { padding: 9mm 14mm 0 }
.sec .tag { display: inline-block; font-size: 7.5pt; letter-spacing: .14em; text-transform: uppercase; color: #fff; padding: 1.2mm 3mm; border-radius: 1mm }
.sec h2 { margin: 3mm 0 5mm }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 5mm }
.card { background: #fff; border: .3mm solid #dfe4e5; border-radius: 2.5mm; padding: 5mm; height: 71mm; overflow: hidden }
.card header { display: flex; gap: 3.5mm; align-items: center }
.card svg { flex: none }
.card h3 { font-size: 10.5pt; line-height: 1.2; color: #12262e }
.card .sku { font-size: 7.5pt; color: #7a8a91; letter-spacing: .06em }
.card p { margin: 3mm 0 2.5mm; font-size: 8pt; line-height: 1.4; color: #4b5d65 }
.card table { width: 100%; border-collapse: collapse; font-size: 8pt }
.card td { padding: .9mm 0; border-top: .2mm solid #edf0f1 }
.card td:first-child { color: #7a8a91; width: 22mm }
.grid.list { grid-template-columns: 1fr }
.grid.list .card { height: 52mm; display: grid; grid-template-columns: 1fr 72mm; column-gap: 7mm; align-content: start }
.grid.list .card header, .grid.list .card p { grid-column: 1 }
.grid.list .card table { grid-column: 2; grid-row: 1 / span 2; align-self: start }
.grid.list .card .price { grid-column: 2 }
.card .price { margin-top: 2mm; font-weight: 800; font-size: 11pt; color: var(--brand); text-align: right }
`;

const tpl = Handlebars.compile(`
{{#if (eq kind "cover")}}
<section class="page cover"><div class="mark"></div><h1>{{brand}}<br><span>Trade catalog</span></h1><p>A synthetic product catalog, generated page by page by a queue of workers to show how a large PDF report gets built.</p><div class="meta">{{totalPages}} pages · demo data</div></section>
{{/if}}
{{#if (eq kind "contents")}}
<section class="page toc"><h2>Contents</h2><ul>{{#each sections}}<li><span>{{name}}</span><i></i><em>pages {{from}}–{{to}}</em></li>{{/each}}</ul>
<div class="foot"><span>{{brand}}</span><span>Page {{pageNo}} of {{totalPages}}</span></div></section>
{{/if}}
{{#if (eq kind "products")}}
<section class="page"><div class="top"><span><b>{{brand}}</b></span><span>{{category}}</span></div>
<div class="sec"><span class="tag" style="background:hsl({{hue}} 45% 38%)">{{category}}</span><h2>{{#if firstOfSection}}{{category}}{{else}}{{category}}, continued{{/if}}</h2>
<div class="grid {{layout}}">{{#each products}}<article class="card"><header><svg width="40" height="40" viewBox="0 0 48 48"><polygon points="{{poly badge.sides badge.rotate}}" fill="hsl({{badge.hue}} 55% 52%)"/></svg><div><h3>{{name}}</h3><div class="sku">{{sku}}</div></div></header><p>{{blurb}}</p><table>{{#each specs}}<tr><td>{{this.[0]}}</td><td>{{this.[1]}}</td></tr>{{/each}}</table><div class="price">&#36;{{price}}</div></article>{{/each}}</div></div>
<div class="foot"><span>Synthetic demo catalog. Not a real product range.</span><span>Page {{pageNo}} of {{totalPages}}</span></div></section>
{{/if}}
`);
Handlebars.registerHelper("eq", (a, b) => a === b);

export function htmlFor(from, to, totalPages, design = cleanDesign()) {
	const theme = THEMES[design.theme];
	const pages = [];
	for (let n = from; n <= to; n++) pages.push(tpl(pageData(n, totalPages, design)));
	return `<!doctype html><meta charset="utf-8"><style>${css}</style><body style="--brand:${theme.brand};--accent:${theme.accent}">${pages.join("")}</body>`;
}

// One browser per render slot, so chunks really do render side by side instead of queueing inside one browser.
const browsers = [];
const free = [];
const waiting = [];
const launch = () => chromium.launch({ channel: config.chromeChannel, args: ["--no-sandbox", "--disable-dev-shm-usage"] });

async function acquire() {
	for (;;) {
		if (free.length) return free.pop();
		if (browsers.length < config.slots) {
			const slot = browsers.push(null) - 1; // reserve the place before the slow launch
			return (browsers[slot] = await launch());
		}
		await new Promise((resolve) => waiting.push(resolve));
	}
}
function release(browser) {
	free.push(browser);
	waiting.shift()?.();
}

// Start every browser up front, so the first visitor does not wait for one.
export async function getBrowser() {
	const all = await Promise.all(Array.from({ length: config.slots }, acquire));
	all.forEach(release);
}
export async function closeBrowser() {
	await Promise.all(browsers.splice(0).map((b) => b?.close()));
	free.length = 0;
}

export async function renderPages(from, to, totalPages, design) {
	const browser = await acquire();
	const page = await browser.newPage();
	try {
		// Visitors never supply HTML, and the page needs no network: no scripts, no requests.
		await page.route("**/*", (route) => route.abort());
		await page.setContent(htmlFor(from, to, totalPages, design), { waitUntil: "load" });
		return await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true });
	} finally {
		await page.close();
		release(browser);
	}
}
