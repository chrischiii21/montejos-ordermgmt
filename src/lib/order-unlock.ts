// Unlocking a submitted order on another device: the customer types the last 4 digits of the
// mobile number they gave. Wrong tries are counted per order in `app_settings`
// (key "order_unlock:<order id>", no extra SQL): after MAX_TRIES wrong tries the order can't be
// unlocked for BLOCK_MINUTES, so the 10,000 combinations can't simply be tried one by one.
import type { serviceClient } from './family-link';

const PREFIX = 'order_unlock:';
export const MAX_TRIES = 5;
export const BLOCK_MINUTES = 60;

/** Last 4 digits of the order's mobile number, or null when it has fewer than 4 digits. */
export function contactLast4(contact: unknown): string | null {
	const digits = String(contact ?? '').replace(/\D/g, '');
	return digits.length >= 4 ? digits.slice(-4) : null;
}

interface TryState { fails: number; blockedUntil: string | null }

type Db = NonNullable<ReturnType<typeof serviceClient>>;

async function readState(db: Db, orderId: string): Promise<TryState> {
	const { data } = await db.from('app_settings').select('value').eq('key', PREFIX + orderId).maybeSingle();
	try { return { fails: 0, blockedUntil: null, ...JSON.parse(data?.value || '{}') }; } catch { return { fails: 0, blockedUntil: null }; }
}

async function writeState(db: Db, orderId: string, state: TryState | null) {
	if (!state) {
		await db.from('app_settings').delete().eq('key', PREFIX + orderId);
		return;
	}
	await db.from('app_settings').upsert({ key: PREFIX + orderId, value: JSON.stringify(state), updated_at: new Date().toISOString() });
}

export type UnlockResult =
	| { ok: true }
	| { ok: false; reason: 'no_contact' | 'blocked' | 'wrong'; triesLeft?: number; minutes?: number };

/** Checks the 4 digits against the order's mobile number, counting wrong tries. */
export async function tryUnlock(db: Db, orderId: string, contact: unknown, digits: unknown, now = Date.now()): Promise<UnlockResult> {
	const expected = contactLast4(contact);
	if (!expected) return { ok: false, reason: 'no_contact' };

	const state = await readState(db, orderId);
	const blockedUntil = Date.parse(state.blockedUntil ?? '');
	if (Number.isFinite(blockedUntil) && blockedUntil > now) {
		return { ok: false, reason: 'blocked', minutes: Math.ceil((blockedUntil - now) / 60000) };
	}

	if (typeof digits === 'string' && /^\d{4}$/.test(digits) && digits === expected) {
		if (state.fails || state.blockedUntil) await writeState(db, orderId, null);
		return { ok: true };
	}

	const fails = (Number.isFinite(blockedUntil) ? 0 : state.fails) + 1; // a block that ran out starts a fresh count
	if (fails >= MAX_TRIES) {
		await writeState(db, orderId, { fails, blockedUntil: new Date(now + BLOCK_MINUTES * 60000).toISOString() });
		return { ok: false, reason: 'blocked', minutes: BLOCK_MINUTES };
	}
	await writeState(db, orderId, { fails, blockedUntil: null });
	return { ok: false, reason: 'wrong', triesLeft: MAX_TRIES - fails };
}
