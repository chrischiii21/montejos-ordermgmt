// Live Kitchen checklist: one order broken into the dishes to prepare, each with a box to tick.
// Which boxes are ticked is stored in order_prep_checks (scripts/add-prep-checks.sql) by `key`.
//
// The key is made from the dish itself, not the order_items id: editing an order deletes and re-inserts
// its items. So ticks survive an edit, and a dish whose amount changed comes back unticked.
import { isManualDay } from './manual-days.ts';
import { bellyCutOf } from './menu.ts';
import { formatAmount, itemInclusions, parseInclusion, parseItemName, prepItemName, type PrepSourceItem } from './prep-list.ts';

export interface ChecklistTask {
	key: string;
	dish: string;
	/** "60 pcs", "2× 3 kilos"; '' when the dish has no amount of its own. */
	amount: string;
}
export interface ChecklistGroup {
	/** Package the dishes belong to ("2× P2 Package (Bilao)"); '' for dishes ordered on their own. */
	title: string;
	tasks: ChecklistTask[];
}

export const CHECK_KEY_MAX = 300;

const withoutChoices = (name: string) => name.replace(/\s*\[[^\]]*\]/g, '').replace(/\(bilao\)/i, '(Bilao)').trim();

/** Packages first (one group each), then everything ordered on its own. */
export function buildOrderChecklist(items: PrepSourceItem[]): ChecklistGroup[] {
	const packages: ChecklistGroup[] = [];
	const singles: ChecklistTask[] = [];
	const seen = new Map<string, number>();

	const task = (source: string, parsed: ReturnType<typeof parseInclusion>, times: number, cut: string): ChecklistTask => {
		const isBelly = /^lechon belly$/i.test(parsed.dish);
		const dish = isBelly && cut ? `${parsed.dish}, ${cut.toLowerCase()}` : parsed.dish;
		// Bellies are roasted one by one, so 2 packages of 3 kilos is "2× 3 kilos", never "6 kilos".
		const amount = isBelly && parsed.unit === 'kilo' && times > 1 ? `${times}× ${formatAmount(parsed.qty, 'kilo')}`
			: parsed.unit === '' && parsed.qty * times === 1 ? ''
			: formatAmount(parsed.qty * times, parsed.unit);
		const base = `${source}|${dish}|${amount}`.toLowerCase().slice(0, CHECK_KEY_MAX - 8);
		const n = (seen.get(base) ?? 0) + 1;
		seen.set(base, n);
		return { key: n > 1 ? `${base}#${n}` : base, dish, amount };
	};

	// Sorted, because the database returns an order's items in no fixed order and repeats are numbered.
	for (const item of [...(items || [])].sort((a, b) => a.name.localeCompare(b.name))) {
		const times = Number(item.quantity) || 0;
		if (times <= 0) continue;
		const name = withoutChoices(prepItemName(item));
		const cut = bellyCutOf(item.name);
		const inclusions = itemInclusions(item).filter(l => l.trim());
		if (inclusions.length) {
			packages.push({
				title: times > 1 ? `${times}× ${name}` : name,
				tasks: inclusions.map(line => {
					const p = parseInclusion(line);
					// A menu item picked by hand as an inclusion: "Escabeche (Tray)"
					return task(name, p.unit ? p : parseItemName(line), times, cut);
				}),
			});
		} else {
			singles.push(task('', parseItemName(name), times, cut));
		}
	}
	return singles.length ? [...packages, { title: '', tasks: singles }] : packages;
}

// ---------- Dec 24 and Dec 31 only: "Delivery confirmed" switch ----------
// The shop runs these two days its own way, so each delivery also gets a switch, separate from the
// dishes and from the order's status. Saved like a tick; dish keys always contain "|", so it can't clash.
export const DELIVERY_CONFIRMED_KEY = 'delivery-confirmed';

/** Pickups have no delivery to confirm. */
export function needsDeliveryConfirm(o: { deliveryDateTime?: string | null; fulfillmentType?: string | null }): boolean {
	return isManualDay(o.deliveryDateTime) && o.fulfillmentType !== 'Pickup';
}
