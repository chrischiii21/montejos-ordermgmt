// Dates customers can't book (shop closed, fully booked, holiday…), set in Settings → Blocked Dates
// or from the dashboard calendar. Stored as JSON in the existing `app_settings` table (row key
// 'blocked_dates'), like the delivery zones, so no extra SQL is needed.
// The customer order link marks these days (with the reason) and won't select them; /api/update-order refuses them on submit.
// The shop itself can still put an order on a blocked date from the dashboard.
import { serviceClient } from './family-link';

/** A blocked day. `reason` is shown to customers on their order link, so keep it customer-friendly. */
export interface BlockedDate { date: string; reason?: string }

const SETTING_KEY = 'blocked_dates';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Today in the Philippines (UTC+8) as YYYY-MM-DD. */
export function todayPht(now = new Date()): string {
	return new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

function isRealDate(s: string): boolean {
	if (!DATE_RE.test(s)) return false;
	const d = new Date(s + 'T00:00:00Z');
	return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Valid, unique, sorted; past days are dropped so the list doesn't grow forever. */
export function cleanBlockedDates(list: unknown, today = todayPht()): BlockedDate[] {
	if (!Array.isArray(list)) return [];
	const byDate = new Map<string, BlockedDate>();
	for (const item of list.slice(0, 1000)) {
		const date = typeof item === 'string' ? item.trim() : typeof item?.date === 'string' ? item.date.trim() : '';
		if (!isRealDate(date) || date < today) continue;
		const reason = typeof item?.reason === 'string' ? item.reason.trim().slice(0, 100) : '';
		byDate.set(date, reason ? { date, reason } : { date });
	}
	return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export async function getBlockedDates(): Promise<BlockedDate[]> {
	const db = serviceClient();
	if (!db) return [];
	const { data, error } = await db.from('app_settings').select('value').eq('key', SETTING_KEY).maybeSingle();
	if (error || !data?.value) return [];
	try { return cleanBlockedDates(JSON.parse(data.value)); } catch { return []; }
}

export async function saveBlockedDates(list: unknown): Promise<BlockedDate[]> {
	const db = serviceClient();
	if (!db) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not configured on the server.');
	const dates = cleanBlockedDates(list);
	const { error } = await db
		.from('app_settings')
		.upsert({ key: SETTING_KEY, value: JSON.stringify(dates), updated_at: new Date().toISOString() });
	if (error) {
		const missingTable = /app_settings/.test(error.message) && /(does not exist|schema cache)/i.test(error.message);
		throw new Error(missingTable
			? 'The app_settings table does not exist yet. Create it in Supabase first (see src/lib/family-link.ts).'
			: error.message);
	}
	return dates;
}

/** True when the date part of a "YYYY-MM-DD[T ]HH:MM" value is blocked. */
export function isBlocked(dateTime: string, blocked: BlockedDate[]): boolean {
	const day = String(dateTime || '').slice(0, 10);
	return blocked.some(b => b.date === day);
}
