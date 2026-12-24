// "What to prepare" list: every item for one day, added up across that day's orders.
// Used by the dashboard Prep List (src/pages/index.astro) and the family page (src/pages/family/[key].astro).
// The caller passes in only that day's orders, with Cancelled ones already left out.
import { getInclusionsForForm, resolveChosenDessert, DESSERT_OPTIONS, isBilaoPackage } from './menu.ts';

export interface PrepSourceItem {
	name: string;
	quantity: number;
	price?: number;
	customInclusions?: string[] | null;
}
export interface PrepSourceOrder {
	id: string;
	items: PrepSourceItem[];
}
export interface PrepGroup {
	name: string;
	qty: number;
	orderCount: number;
	/** Inclusions already multiplied by qty, e.g. "3 tray Buttered Shrimps". */
	inclusions: string[];
}

export function normalizeItemName(name: string): string {
	// The customer's whole/chopped choice ("[Belly: Chopped]") isn't part of the dish.
	let n = name.replace(/\s*\[Belly:[^\]]*\]/i, '').trim();
	// Replace multiple spaces
	n = n.replace(/\s+/g, ' ');
	// Convert "Kilos" to "kilos", etc.
	n = n.replace(/\bKilos\b/gi, 'kilos');
	n = n.replace(/\bKls\b/gi, 'kilos');
	n = n.replace(/\bKilo\b/gi, 'kilo');
	
	// Normalize casing of words
	n = n.split(' ').map(w => {
		const lower = w.toLowerCase();
		if (lower === 'kilos' || lower === 'kilo') {
			return 'kilos'; // unify to "kilos"
		}
		return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
	}).join(' ');
	
	// Fix minor differences like "Lechonbelly" to "Lechon Belly"
	n = n.replace(/Lechonbelly/gi, 'Lechon Belly');
	n = n.replace(/Lechon Belly (\d+) kilos/gi, 'Lechon Belly ($1 kilos)');
	n = n.replace(/Lechon Belly (\d+) Kilos/gi, 'Lechon Belly ($1 kilos)');
	
	return n;
}

export function getItemCategory(name: string): string | null {
	const n = name.toLowerCase();
	
	// 1. Lechon Packages
	if (n.includes('1 whole lechon baboy') || (n.includes('set ') && n.includes('package'))) {
		return 'Lechon Packages';
	}
	
	// 2. Lechon Belly Packages
	if (
		(n.startsWith('p1') || n.startsWith('p2') || n.startsWith('p3') || n.startsWith('p4') || n.startsWith('p5') || n.startsWith('p6')) && 
		(n.includes('package') || n.includes('bilao'))
	) {
		return 'Lechon Belly Packages';
	}
	
	// 3. Combo Meals
	if (
		n.includes('seapork') || 
		n.includes('chixseapork') || 
		n.includes('bam-i + lumpia') || 
		n.includes('all-in-one') || 
		n.includes('family meal')
	) {
		return 'Combo Meals';
	}

	// 4. Whole Lechon alone
	if (
		n.includes('whole lechon') || 
		n.includes('lechon baboy') ||
		n.includes('family lechon') ||
		n.includes('barkada lechon') ||
		n.includes('jumbo lechon') ||
		n.includes('fiesta lechon') ||
		n.includes('grande lechon') ||
		n.includes('el\' grande lechon')
	) {
		return 'Whole Lechon';
	}
	
	// 5. Lechon Belly alone
	if (n.includes('lechon belly')) {
		return 'Lechon Belly';
	}
	
	// 6. Food Trays
	// A. Chicken
	if (
		n.includes('chicken') || 
		n.includes('cordon') || 
		n.includes('teriyaki') || 
		n.includes('buffalo') || 
		n.includes('adobo') || 
		n.includes('ala king')
	) {
		return 'Food Trays (Chicken)';
	}
	
	// B. Seafood
	if (
		n.includes('shrimp') || 
		n.includes('calamares') || 
		n.includes('tempura') || 
		n.includes('escabeche') || 
		n.includes('fish fillet')
	) {
		return 'Food Trays (Seafood)';
	}
	
	// C. Pork
	if (
		n.includes('lumpia') || 
		n.includes('shanghai') || 
		n.includes('pork chop') || 
		n.includes('tonkatsu') || 
		n.includes('menudo') || 
		n.includes('sweet & sour pork') ||
		n.includes('sweet and sour pork')
	) {
		return 'Food Trays (Pork)';
	}
	
	// D. Pasta/Noodles
	if (n.includes('bam-i') || n.includes('bam-e') || n.includes('spaghetti') || n.includes('carbonara')) {
		return 'Food Trays (Noodles/Pasta)';
	}
	
	// E. Veggie/Dessert
	if (
		n.includes('salad') || 
		n.includes('pandan') || 
		n.includes('float') || 
		n.includes('maja') || 
		n.includes('jelly') || 
		n.includes('fruta') || 
		n.includes('chopseuy')
	) {
		return 'Food Trays (Veggie/Desserts)';
	}
	
	return null;
}

// Package name for an item; old orders stored Set A/B/C packages as "1 Whole Lechon Baboy" at the set price.
export function prepItemName(item: PrepSourceItem): string {
	const name = normalizeItemName(item.name);
	if (name === '1 Whole Lechon Baboy') {
		if (item.price === 15999) return 'Set A Lechon Package';
		if (item.price === 18675) return 'Set B Lechon Package';
		if (item.price === 19999) return 'Set C Lechon Package';
	}
	return name;
}

// "1 tray Buttered Shrimps" × 3 → "3 tray Buttered Shrimps"
export function multiplyInclusion(line: string, qty: number): string {
	const m = line.trim().match(/^(\d+(?:\.\d+)?)\s+(.*)$/);
	if (m) return `${Number(m[1]) * qty} ${m[2]}`;
	return qty > 1 ? `${qty}× ${line}` : line;
}

const CATEGORY_ORDER = ['Whole Lechon', 'Lechon Packages', 'Lechon Belly', 'Lechon Belly Packages', 'Combo Meals', 'Food Trays (Pork)', 'Food Trays (Chicken)', 'Food Trays (Seafood)', 'Food Trays (Noodles/Pasta)', 'Food Trays (Veggie/Desserts)'];

/** Adds up identical items (same name + same inclusions) across the orders, sorted by menu category. */
export function buildPrepList(orders: PrepSourceOrder[]): PrepGroup[] {
	const groups = new Map<string, { name: string; qty: number; orderIds: Set<string>; incl: string[] }>();
	for (const o of orders) {
		for (const item of o.items || []) {
			const name = prepItemName(item);
			const incl = (item.customInclusions && item.customInclusions.length ? resolveChosenDessert(item.name, item.customInclusions) : getInclusionsForForm(item.name) || getInclusionsForForm(name)) || [];
			const gKey = name + '|' + incl.join(';');
			const g = groups.get(gKey) ?? { name, qty: 0, orderIds: new Set<string>(), incl };
			g.qty += Number(item.quantity) || 0;
			g.orderIds.add(o.id);
			groups.set(gKey, g);
		}
	}
	const rank = (n: string) => { const i = CATEGORY_ORDER.indexOf(getItemCategory(n) || ''); return i < 0 ? 99 : i; };
	return [...groups.values()]
		.sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name))
		.map(g => ({ name: g.name, qty: g.qty, orderCount: g.orderIds.size, inclusions: g.incl.map(l => multiplyInclusion(l, g.qty)) }));
}

export type HalfDay = 'morning' | 'afternoon' | 'unset';

/** Morning = before 12:00 noon, afternoon = 12:00 onward, by the order's delivery/pickup time
 *  ("YYYY-MM-DDTHH:MM", PHT). Orders with no time go to 'unset'. Input order is kept. */
export function splitByHalfDay<T extends { deliveryDateTime?: string | null }>(orders: T[]): Record<HalfDay, T[]> {
	const out: Record<HalfDay, T[]> = { morning: [], afternoon: [], unset: [] };
	for (const o of orders) {
		const hour = parseInt((o.deliveryDateTime || '').slice(11, 13), 10);
		out[Number.isNaN(hour) ? 'unset' : hour < 12 ? 'morning' : 'afternoon'].push(o);
	}
	return out;
}

/** Groups orders by the hour they're due ("YYYY-MM-DDTHH:MM", PHT), earliest first.
 *  hour is 0–23; orders with no time get -1. Input order is kept within each hour. */
export function groupByHour<T extends { deliveryDateTime?: string | null }>(orders: T[]): { hour: number; orders: T[] }[] {
	const map = new Map<number, T[]>();
	for (const o of orders) {
		const h = parseInt((o.deliveryDateTime || '').slice(11, 13), 10);
		const hour = Number.isNaN(h) ? -1 : h;
		map.set(hour, [...(map.get(hour) ?? []), o]);
	}
	return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([hour, list]) => ({ hour, orders: list }));
}

// ---------- Dish totals: packages broken into their dishes, everything added up per dish ----------

export interface DishTotal {
	dish: string;
	/** e.g. ["12 kilos"] or ["1½ trays", "40 pcs"]: one entry per unit, largest units first. */
	amounts: string[];
	orderCount: number;
	/** Lechon only, one line per size, biggest first: belly ["2× 5 kilos", "1× 3 kilos"], whole lechon
	 *  ["1× Barkada Lechon (S) · 15–16 kilos cooked", "1× from Set C · size not set"]. */
	sizes?: string[];
}

type Unit = 'whole' | 'kilo' | 'tray' | 'pc' | '';
const UNIT_ORDER: Unit[] = ['whole', 'kilo', 'tray', 'pc', ''];

function parseQty(s: string): number {
	if (/^half$/i.test(s)) return 0.5;
	const f = s.match(/^(\d+)\/(\d+)$/);
	return f ? Number(f[1]) / Number(f[2]) : Number(s);
}
function unitOf(s: string): Unit {
	const u = s.toLowerCase();
	if (u === 'whole') return 'whole';
	if (u.startsWith('kilo')) return 'kilo';
	if (u.startsWith('tray')) return 'tray';
	return 'pc';
}
/** Same dish spelled two ways in the menu: "Bam-e"/"Bam-i", bilao "Pork Lumpia" = "Lumpia Shanghai", and a dessert tray sold alone ("Buko Pandan")
 *  vs. the bilao dessert choice ("Creamy Buko Pandan"). */
function canonicalDish(name: string): string {
	const n = name.trim().replace(/\s+/g, ' ').replace(/\bBam-e\b/i, 'Bam-i').replace(/^Pork Lumpia$/i, 'Lumpia Shanghai')
		.replace(/\((x{0,2}[sml])\)$/i, (_, size) => `(${size.toUpperCase()})`); // whole lechon size: "(XS)"
	if (/^chosen dessert$/i.test(n)) return 'Dessert (not picked yet)';
	return DESSERT_OPTIONS.find(d => d.toLowerCase() === `creamy ${n.toLowerCase()}`) ?? n;
}

/** "3 kilos Lechon Belly", "Half tray Special Bam-i", "1/2 kilo Buttered Shrimps" → amount, unit, dish. */
export function parseInclusion(line: string): { qty: number; unit: Unit; dish: string } {
	const m = line.trim().match(/^(\d+\/\d+|\d+(?:\.\d+)?|half)\s+(whole|kilos?|pieces?|pcs|trays?)\s+(.+)$/i);
	if (m) return { qty: parseQty(m[1]), unit: unitOf(m[2]), dish: canonicalDish(m[3]) };
	return { qty: 1, unit: '', dish: canonicalDish(line) };
}

/** A single dish's order name: "Lechon Belly (4 Kilos)", "Lumpia Shanghai (100pcs)", "Escabeche (tray) (half Tray)". */
export function parseItemName(name: string): { qty: number; unit: Unit; dish: string } {
	let m = name.match(/^(.*?)\s*\((\d+(?:\.\d+)?)\s*kilos?\)\s*$/i);
	if (m) return { qty: Number(m[2]), unit: 'kilo', dish: canonicalDish(m[1]) };
	m = name.match(/^(.*?)\s*\((\d+)\s*(?:pcs|pieces)\)\s*$/i);
	if (m) return { qty: Number(m[2]), unit: 'pc', dish: canonicalDish(m[1]) };
	m = name.match(/^(.*?)\s*\(tray\)\s*(?:\((half|full)\s*tray\))?\s*$/i);
	if (m) return { qty: m[2]?.toLowerCase() === 'half' ? 0.5 : 1, unit: 'tray', dish: canonicalDish(m[1]) };
	return { qty: 1, unit: '', dish: canonicalDish(name) };
}

export function itemInclusions(item: PrepSourceItem): string[] {
	if (item.customInclusions && item.customInclusions.length) return resolveChosenDessert(item.name, item.customInclusions);
	return getInclusionsForForm(item.name) || getInclusionsForForm(prepItemName(item)) || [];
}

export function formatAmount(qty: number, unit: Unit): string {
	const whole = Math.floor(qty + 1e-9), frac = qty - whole;
	const fracStr = Math.abs(frac - 0.5) < 1e-6 ? '½' : Math.abs(frac - 0.25) < 1e-6 ? '¼' : Math.abs(frac - 0.75) < 1e-6 ? '¾' : '';
	const n = fracStr ? `${whole || ''}${fracStr}` : String(Math.round(qty * 100) / 100);
	const many = qty > 1;
	switch (unit) {
		case 'whole': return `${n} whole`;
		case 'kilo': return `${n} kilo${many ? 's' : ''}`;
		case 'tray': return `${n} tray${many ? 's' : ''}`;
		case 'pc': return `${n} pcs`;
		default: return `${n}×`;
	}
}

/**
 * Everything to cook for these orders, per dish: package items (Set A–C, P1–P6) are broken into
 * their inclusions, and the same dish ordered on its own is added to the same line.
 * A dish counted in different units (e.g. trays and pieces) lists each unit. Sorted by menu category.
 */
export function buildDishTotals(orders: PrepSourceOrder[]): DishTotal[] {
	const acc = dishAccumulator();
	for (const o of orders) for (const item of o.items || []) {
		const times = Number(item.quantity) || 0;
		if (!times) continue;
		const incl = itemInclusions(item);
		const from = prepItemName(item).match(/^(P[1-6]|Set [A-C])\b/i)?.[1];
		if (incl.length) incl.forEach(line => acc.add(parseInclusion(line), times, o.id, from));
		else acc.add(parseItemName(prepItemName(item)), times, o.id);
	}
	return acc.result();
}

type Parsed = { qty: number; unit: Unit; dish: string };

/** Whole lechon sizes sold alone (montejos_menu.md), biggest first for sorting. */
const WHOLE_LECHON_KILOS: Record<string, string> = { XXL: '24–25', XL: '22–23', L: '19–20', M: '17–18', S: '15–16', XS: '13–14' };
const WHOLE_ORDER = Object.keys(WHOLE_LECHON_KILOS);

/** A whole pig: the Set packages' "Lechon Baboy" (its size varies per order) or one sold alone ("Family Lechon (XS)").
 *  Gives the size line it is listed under, and a sort key (biggest first, set lechons last). */
function wholeLechonSize(dish: string, from?: string): { label: string; sort: number } | null {
	if (/^lechon baboy$/i.test(dish)) return { label: from ? `from ${from} · size not set` : 'size not set', sort: 100 };
	const m = dish.match(/\blechon \((XXL|XL|L|M|S|XS)\)$/i);
	if (!m) return null;
	const size = m[1].toUpperCase();
	return { label: `${dish} · ${WHOLE_LECHON_KILOS[size]} kilos cooked`, sort: WHOLE_ORDER.indexOf(size) };
}

function dishAccumulator() {
	const dishes = new Map<string, { dish: string; qty: Map<Unit, number>; orderIds: Set<string>; sizes: Map<string, { n: number; sort: number }> }>();
	return {
		size: () => dishes.size,
		/** from: the package the dish came in ("Set C"), for a set lechon's size line. */
		add(p: Parsed, times: number, orderId: string, from?: string) {
			// Every whole pig goes on one "Whole Lechon" line, listed under it by size.
			let size: { label: string; sort: number } | null = wholeLechonSize(p.dish, from);
			if (size) p = { qty: 1, unit: 'whole', dish: 'Whole Lechon' };
			else if (p.unit === 'kilo' && /^lechon belly$/i.test(p.dish)) size = { label: formatAmount(p.qty, 'kilo'), sort: -p.qty };
			const key = p.dish.toLowerCase();
			const d = dishes.get(key) ?? { dish: p.dish, qty: new Map<Unit, number>(), orderIds: new Set<string>(), sizes: new Map<string, { n: number; sort: number }>() };
			d.qty.set(p.unit, (d.qty.get(p.unit) ?? 0) + p.qty * times);
			if (size) d.sizes.set(size.label, { n: (d.sizes.get(size.label)?.n ?? 0) + times, sort: size.sort });
			d.orderIds.add(orderId);
			dishes.set(key, d);
		},
		result(): DishTotal[] {
			const rank = (n: string) => { const i = CATEGORY_ORDER.indexOf(getItemCategory(n) || ''); return i < 0 ? 99 : i; };
			return [...dishes.values()]
				.sort((a, b) => rank(a.dish) - rank(b.dish) || a.dish.localeCompare(b.dish))
				.map(d => ({
					dish: d.dish,
					amounts: UNIT_ORDER.filter(u => d.qty.has(u)).map(u => formatAmount(d.qty.get(u)!, u)),
					orderCount: d.orderIds.size,
					...(d.sizes.size ? { sizes: [...d.sizes.entries()].sort((a, b) => a[1].sort - b[1].sort).map(([label, v]) => `${v.n}× ${label}`) } : {}),
				}));
		},
	};
}

export type PrepSectionKey = 'lechon' | 'bilao' | 'set' | 'trays' | 'combos';
export interface PrepSection {
	key: PrepSectionKey;
	title: string;
	/** Packages to put together, e.g. "2× P2 · 1× P4" (package sections only). */
	packages?: string;
	dishes: DishTotal[];
}
const SECTION_TITLES: Record<PrepSectionKey, string> = {
	lechon: 'Lechon', bilao: 'Bilao Packages', set: 'Lechon Packages', trays: 'Food Trays', combos: 'Combos',
};
/** The roasted pig itself: whole lechon and belly, wherever it comes from (not Lechon Manok). */
const isLechonDish = (dish: string) => /^lechon (belly|baboy)$/i.test(dish);

/**
 * The prep list split by where the dishes come from, so units don't mix (bilao pieces vs. tray orders):
 * Lechon (every belly and whole lechon, packages included, with sizes), then the rest of the Bilao
 * Packages (P1–P6), the rest of the Lechon Packages (Set A–C), Food Trays ordered alone, and Combos.
 * Empty sections are left out.
 */
export function buildPrepSections(orders: PrepSourceOrder[]): PrepSection[] {
	const accs = Object.fromEntries((Object.keys(SECTION_TITLES) as PrepSectionKey[]).map(k => [k, dishAccumulator()])) as Record<PrepSectionKey, ReturnType<typeof dishAccumulator>>;
	const packageCounts: Record<'bilao' | 'set', Map<string, number>> = { bilao: new Map(), set: new Map() };
	for (const o of orders) for (const item of o.items || []) {
		const times = Number(item.quantity) || 0;
		if (!times) continue;
		const name = prepItemName(item);
		const incl = itemInclusions(item);
		if (incl.length) {
			const kind = isBilaoPackage(name) ? 'bilao' : 'set';
			const short = (name.match(/^(P[1-6]|Set [A-C])\b/i)?.[1] ?? name).replace(/^set/i, 'Set');
			packageCounts[kind].set(short, (packageCounts[kind].get(short) ?? 0) + times);
			for (const line of incl) {
				const p = parseInclusion(line);
				accs[isLechonDish(p.dish) ? 'lechon' : kind].add(p, times, o.id, short);
			}
		} else {
			const p = parseItemName(name);
			const key: PrepSectionKey = isLechonDish(p.dish) || getItemCategory(name) === 'Whole Lechon' || getItemCategory(name) === 'Lechon Belly' ? 'lechon'
				: getItemCategory(name) === 'Combo Meals' ? 'combos' : 'trays';
			accs[key].add(p, times, o.id);
		}
	}
	const pkgLine = (m: Map<string, number>) => m.size ? [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([n, c]) => `${c}× ${n}`).join(' · ') : undefined;
	return (Object.keys(SECTION_TITLES) as PrepSectionKey[])
		.filter(k => accs[k].size())
		.map(k => ({
			key: k,
			title: SECTION_TITLES[k],
			...(k === 'bilao' || k === 'set' ? { packages: pkgLine(packageCounts[k]) } : {}),
			dishes: accs[k].result(),
		}));
}
