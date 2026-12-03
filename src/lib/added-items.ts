// Items a customer adds to their order from the order link ("Want to add more?").
// Used by the order page (to show prices and totals) and by the server (src/pages/api/update-order.ts),
// which re-checks everything: only items on the menu, menu prices, sensible quantities, and a dessert
// for Bilao packages. The customer can only add; the shop's items can't be changed from the link.

import { MENU_ITEMS, DESSERT_OPTIONS, isBilaoPackage, applyDessertChoice } from './menu';

export const MAX_ADDED_LINES = 20;
export const MAX_ADDED_QTY = 50;

export interface AddedItemInput {
	name: string;
	quantity: number;
	dessert?: string;
}

export interface AddedItem {
	name: string;              // as saved, e.g. "P4 Package (Bilao) [Dessert: Fruit Salad]"
	menuName: string;          // as on the menu
	quantity: number;
	price: number;
	total: number;
	customInclusions: string[];
	dessert?: string;
}

export function menuPrice(name: string): number | null {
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
		const key = `${name}|${dessert ?? ''}`;
		const prev = merged.get(key);
		merged.set(key, { name, dessert, quantity: (prev?.quantity ?? 0) + quantity });
	}
	if (merged.size > MAX_ADDED_LINES) return { items: [], error: `You can add up to ${MAX_ADDED_LINES} different items here. Please message us for bigger orders.` };

	const items: AddedItem[] = [];
	for (const { name, quantity, dessert } of merged.values()) {
		if (quantity > MAX_ADDED_QTY) return { items: [], error: `For more than ${MAX_ADDED_QTY} of one item, please message us.` };
		const price = menuPrice(name)!;
		const saved = dessert ? applyDessertChoice(name, [], dessert) : { name, customInclusions: [] as string[] };
		items.push({
			name: saved.name,
			menuName: name,
			quantity,
			price,
			total: parseFloat((price * quantity).toFixed(2)),
			customInclusions: saved.customInclusions,
			...(dessert ? { dessert } : {})
		});
	}
	return { items };
}

export function addedTotal(items: AddedItem[]): number {
	return parseFloat(items.reduce((sum, it) => sum + it.total, 0).toFixed(2));
}
