// Items a customer adds to their order from the order link ("Want to add more?").
// Used by the order page (to show prices and totals) and by the server (src/pages/api/update-order.ts),
// which re-checks everything: only items on the menu, menu prices, sensible quantities, and a dessert
// for Bilao packages, whole or chopped for lechon belly. The customer can only add; the shop's items can't be changed from the link.

import { MENU_ITEMS, DESSERT_OPTIONS, isBilaoPackage, applyDessertChoice, BELLY_CUT_OPTIONS, hasLechonBelly, applyBellyCut } from './menu';

export const MAX_ADDED_LINES = 20;
export const MAX_ADDED_QTY = 50;

export interface AddedItemInput {
	name: string;
	quantity: number;
	dessert?: string;
	cut?: string;               // lechon belly: 'Whole' or 'Chopped'
}

export interface AddedItem {
	name: string;              // as saved, e.g. "P4 Package (Bilao) [Dessert: Fruit Salad]"
	menuName: string;          // as on the menu
	quantity: number;
	price: number;
	total: number;
	customInclusions: string[];
	dessert?: string;
	cut?: string;
}

/** Suffix for a half tray, as the dashboard saves it: "Calamares (Tray) (Half Tray)". */
export const HALF_TRAY_SUFFIX = ' (Half Tray)';

/** Food-tray dishes sold by the tray ("… (Tray)") can also be ordered as a half tray. */
export function canBeHalfTray(menuName: string): boolean {
	return /\(Tray\)$/.test(menuName) && MENU_ITEMS.some(c => c.category.startsWith('Food Trays') && c.items.some(i => i.name === menuName));
}

/** Half tray price, same rule as the dashboard: half the full tray plus ₱50. */
export function halfTrayPrice(fullPrice: number): number {
	return parseFloat((fullPrice / 2 + 50).toFixed(2));
}

export function menuPrice(name: string): number | null {
	if (name.endsWith(HALF_TRAY_SUFFIX)) {
		const full = name.slice(0, -HALF_TRAY_SUFFIX.length);
		const p = canBeHalfTray(full) ? menuPrice(full) : null;
		return p === null ? null : halfTrayPrice(p);
	}
	for (const cat of MENU_ITEMS) {
		const item = cat.items.find(i => i.name === name);
		if (item) return item.price;
	}
	return null;
}

export function needsDessert(menuName: string): boolean {
	return isBilaoPackage(menuName);
}

/**
 * Check and price what the customer added. Returns the items to save, or an error message
 * for the customer. Same lines (item + dessert) are merged.
 */
export function cleanAddedItems(raw: unknown): { items: AddedItem[]; error?: string } {
	if (raw === undefined || raw === null) return { items: [] };
	if (!Array.isArray(raw)) return { items: [], error: 'Invalid added items.' };
	const merged = new Map<string, AddedItemInput>();
	for (const r of raw as any[]) {
		const name = typeof r?.name === 'string' ? r.name.trim() : '';
		const quantity = Math.floor(Number(r?.quantity));
		if (!name || !quantity || quantity < 1) continue;
		if (menuPrice(name) === null) return { items: [], error: `"${name.slice(0, 60)}" is not on our menu.` };
		let dessert: string | undefined;
		if (needsDessert(name)) {
			dessert = typeof r?.dessert === 'string' ? r.dessert.trim() : '';
			if (!DESSERT_OPTIONS.includes(dessert)) return { items: [], error: `Please choose a dessert for the ${name} you added.` };
		}
		let cut: string | undefined;
		if (hasLechonBelly(name)) {
			cut = typeof r?.cut === 'string' ? r.cut.trim() : '';
			if (!BELLY_CUT_OPTIONS.includes(cut)) return { items: [], error: `Please choose whole or chopped for the ${name} you added.` };
		}
		const key = `${name}|${dessert ?? ''}|${cut ?? ''}`;
		const prev = merged.get(key);
		merged.set(key, { name, dessert, cut, quantity: (prev?.quantity ?? 0) + quantity });
	}
	if (merged.size > MAX_ADDED_LINES) return { items: [], error: `You can add up to ${MAX_ADDED_LINES} different items here. Please message us for bigger orders.` };

	const items: AddedItem[] = [];
	for (const { name, quantity, dessert, cut } of merged.values()) {
		if (quantity > MAX_ADDED_QTY) return { items: [], error: `For more than ${MAX_ADDED_QTY} of one item, please message us.` };
		const price = menuPrice(name)!;
		const saved = dessert ? applyDessertChoice(name, [], dessert) : { name, customInclusions: [] as string[] };
		items.push({
			name: cut ? applyBellyCut(saved.name, cut) : saved.name,
			menuName: name,
			quantity,
			price,
			total: parseFloat((price * quantity).toFixed(2)),
			customInclusions: saved.customInclusions,
			...(dessert ? { dessert } : {}),
			...(cut ? { cut } : {})
		});
	}
	return { items };
}

export function addedTotal(items: AddedItem[]): number {
	return parseFloat(items.reduce((sum, it) => sum + it.total, 0).toFixed(2));
}
