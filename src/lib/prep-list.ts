// "What to prepare" list: every item for one day, added up across that day's orders.
// Used by the dashboard Prep List (src/pages/index.astro) and the family page (src/pages/family/[key].astro).
// The caller passes in only that day's orders, with Cancelled ones already left out.
import { getInclusionsForForm, resolveChosenDessert } from './menu';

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
