// "What to prepare" list: every item for one day, added up across that day's orders.
// Used by the dashboard Prep List (src/pages/index.astro) and the family page (src/pages/family/[key].astro).
// The caller passes in only that day's orders, with Cancelled ones already left out.
import { getInclusionsForForm, resolveChosenDessert, DESSERT_OPTIONS } from './menu.ts';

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
	let n = name.trim();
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
	/** Lechon Belly only: how many of each size, e.g. "2× 4 kilos · 1× 3 kilos" (each belly is roasted whole). */
	sizes?: string;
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
/** Same dish spelled two ways in the menu: "Bam-e"/"Bam-i", and a dessert tray sold alone ("Buko Pandan")
 *  vs. the bilao dessert choice ("Creamy Buko Pandan"). */
function canonicalDish(name: string): string {
	const n = name.trim().replace(/\s+/g, ' ').replace(/\bBam-e\b/i, 'Bam-i');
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

function itemInclusions(item: PrepSourceItem): string[] {
	if (item.customInclusions && item.customInclusions.length) return resolveChosenDessert(item.name, item.customInclusions);
	return getInclusionsForForm(item.name) || getInclusionsForForm(prepItemName(item)) || [];
}

function formatAmount(qty: number, unit: Unit): string {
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
	const dishes = new Map<string, { dish: string; qty: Map<Unit, number>; orderIds: Set<string>; sizes: Map<number, number> }>();
	const add = (p: { qty: number; unit: Unit; dish: string }, times: number, orderId: string) => {
		const key = p.dish.toLowerCase();
		const d = dishes.get(key) ?? { dish: p.dish, qty: new Map<Unit, number>(), orderIds: new Set<string>(), sizes: new Map<number, number>() };
		d.qty.set(p.unit, (d.qty.get(p.unit) ?? 0) + p.qty * times);
		if (p.unit === 'kilo' && /lechon belly/i.test(p.dish)) d.sizes.set(p.qty, (d.sizes.get(p.qty) ?? 0) + times);
		d.orderIds.add(orderId);
		dishes.set(key, d);
	};
	for (const o of orders) {
		for (const item of o.items || []) {
			const times = Number(item.quantity) || 0;
			if (!times) continue;
			const incl = itemInclusions(item);
			if (incl.length) incl.forEach(line => add(parseInclusion(line), times, o.id));
			else add(parseItemName(prepItemName(item)), times, o.id);
		}
	}
	const rank = (n: string) => { const i = CATEGORY_ORDER.indexOf(getItemCategory(n) || ''); return i < 0 ? 99 : i; };
	return [...dishes.values()]
		.sort((a, b) => rank(a.dish) - rank(b.dish) || a.dish.localeCompare(b.dish))
		.map(d => ({
			dish: d.dish,
			amounts: UNIT_ORDER.filter(u => d.qty.has(u)).map(u => formatAmount(d.qty.get(u)!, u)),
			orderCount: d.orderIds.size,
			...(d.sizes.size ? { sizes: [...d.sizes.entries()].sort((a, b) => b[0] - a[0]).map(([kg, n]) => `${n}× ${formatAmount(kg, 'kilo')}`).join(' · ') } : {}),
		}));
}
