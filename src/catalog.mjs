// Synthetic catalog data. Everything here is invented, and every page is a pure function of its
// number, so any worker can render any chunk and get the same pages.
const CATEGORIES = [
	{ name: "Fasteners", hue: 205, nouns: ["Hex Bolt", "Wood Screw", "Machine Screw", "Anchor", "Rivet", "Washer"], adjectives: ["Galvanised", "Stainless", "Zinc-plated", "Heavy-duty", "Countersunk", "Coarse-thread"] },
	{ name: "Hand tools", hue: 28, nouns: ["Claw Hammer", "Adjustable Wrench", "Spirit Level", "Chisel Set", "Pliers", "Tape Measure"], adjectives: ["Forged", "Ergonomic", "Compact", "Pro", "Long-reach", "Insulated"] },
	{ name: "Garden", hue: 140, nouns: ["Pruning Shears", "Hose Reel", "Trowel", "Sprinkler", "Wheelbarrow", "Garden Fork"], adjectives: ["Ash-handle", "Rust-proof", "Lightweight", "Adjustable", "Steel", "Folding"] },
	{ name: "Plumbing", hue: 190, nouns: ["Ball Valve", "Pipe Coupling", "Tap Washer", "Elbow Joint", "Thread Tape", "Compression Fitting"], adjectives: ["Brass", "Quarter-turn", "Lead-free", "Push-fit", "Chrome", "Reinforced"] },
	{ name: "Electrical", hue: 48, nouns: ["Cable Clip", "Wire Connector", "Junction Box", "Voltage Tester", "Cable Tie", "Terminal Block"], adjectives: ["Flame-retardant", "Weatherproof", "Pre-insulated", "Self-locking", "Low-profile", "UV-stable"] },
	{ name: "Paints & coatings", hue: 330, nouns: ["Primer", "Wood Stain", "Masonry Paint", "Sealant", "Varnish", "Rust Converter"], adjectives: ["Low-odour", "Quick-dry", "Satin", "Exterior", "Waterproof", "High-build"] },
	{ name: "Safety", hue: 8, nouns: ["Work Gloves", "Safety Glasses", "Ear Defenders", "Dust Mask", "Hi-vis Vest", "Knee Pads"], adjectives: ["Anti-fog", "Breathable", "Cut-resistant", "Padded", "Reflective", "Adjustable"] },
	{ name: "Storage", hue: 265, nouns: ["Tool Chest", "Shelf Bracket", "Parts Organiser", "Wall Hook", "Crate", "Workbench Rail"], adjectives: ["Stackable", "Modular", "Steel", "Lockable", "Wall-mounted", "Slim"] },
];

const MATERIALS = ["Carbon steel", "Stainless steel 304", "Brass", "Polypropylene", "Aluminium", "Hardwood", "Nylon 6", "Zinc alloy"];
const FINISHES = ["Plain", "Galvanised", "Powder-coated", "Anodised", "Brushed", "Matt black"];
const SENTENCES = [
	"Built for repeated daily use on site and in the workshop.",
	"Tested to the manufacturer's rated load with a safety margin.",
	"Supplied in resealable packs that stack neatly on shelving.",
	"A dependable everyday choice for trade and home projects.",
	"Consistent dimensions batch to batch, so parts always fit.",
	"Corrosion-resistant finish suited to damp or outdoor conditions.",
	"Clear markings make the size and grade easy to check at a glance.",
];

export const DEFAULT_TITLE = "Harbor & Pine Supply";

// What a visitor may choose. Anything else is rejected by the API: visitors never send HTML or CSS.
export const THEMES = {
	harbor: { brand: "#0f4c5c", accent: "#e9c46a" },
	ember: { brand: "#4a2419", accent: "#f4a261" },
	meadow: { brand: "#26473a", accent: "#cfe38a" },
	plum: { brand: "#3b2a55", accent: "#f2b5d4" },
};
export const LAYOUTS = { grid: 6, list: 4 }; // products per page
const TITLE = /^[\p{L}\p{N}][\p{L}\p{N} &'.-]{1,27}$/u;

export function cleanDesign(input = {}) {
	if (typeof input !== "object" || input === null) return null;
	const title = input.title === undefined ? DEFAULT_TITLE : String(input.title).trim();
	const theme = input.theme ?? "harbor";
	const layout = input.layout ?? "grid";
	if (!TITLE.test(title) || !Object.hasOwn(THEMES, theme) || !Object.hasOwn(LAYOUTS, layout)) return null;
	return { title, theme, layout };
}

function rng(seed) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
const pick = (r, list) => list[Math.floor(r() * list.length)];

// Page 1 is the cover, page 2 the contents; the rest are product pages, split evenly across categories.
export function layout(totalPages) {
	const productPages = Math.max(0, totalPages - 2);
	const per = Math.ceil(productPages / CATEGORIES.length) || 1;
	return CATEGORIES.map((c, i) => ({ ...c, from: 3 + i * per, to: Math.min(totalPages, 2 + (i + 1) * per) })).filter((c) => c.from <= totalPages);
}

function product(pageNo, slot, category) {
	const r = rng(pageNo * 131 + slot * 17 + 7);
	const adjective = pick(r, category.adjectives);
	const noun = pick(r, category.nouns);
	const size = `${Math.floor(r() * 18) + 3}${category.name === "Paints & coatings" ? " L" : " mm"}`;
	const price = (r() * 70 + 2.5).toFixed(2);
	return {
		sku: `HP-${String(Math.floor(r() * 90000) + 10000)}`,
		name: `${adjective} ${noun}`,
		blurb: `${pick(r, SENTENCES)} ${pick(r, SENTENCES)}`,
		price,
		specs: [
			["Size", size],
			["Material", pick(r, MATERIALS)],
			["Finish", pick(r, FINISHES)],
			["Pack", `${[1, 5, 10, 25, 50, 100][Math.floor(r() * 6)]} pcs`],
			["Rating", `${Math.floor(r() * 90) + 10} kg`],
		],
		// A tiny generated badge instead of a photo: the page stays light and the data stays synthetic.
		badge: { hue: category.hue, sides: 3 + Math.floor(r() * 4), rotate: Math.floor(r() * 60) },
	};
}

export function pageData(pageNo, totalPages, design = cleanDesign()) {
	const BRAND = design.title;
	if (pageNo === 1) return { kind: "cover", brand: BRAND, totalPages };
	if (pageNo === 2) return { kind: "contents", brand: BRAND, pageNo, totalPages, sections: layout(totalPages) };
	const category = layout(totalPages).find((c) => pageNo >= c.from && pageNo <= c.to) ?? CATEGORIES[0];
	const products = Array.from({ length: LAYOUTS[design.layout] }, (_, i) => product(pageNo, i, category));
	return { kind: "products", brand: BRAND, pageNo, totalPages, category: category.name, hue: category.hue, firstOfSection: pageNo === category.from, layout: design.layout, products };
}
