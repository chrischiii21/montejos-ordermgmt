// Server-side checks for requests coming from a customer's order link (/order?id=…&t=…).
//
// The link's `t` value is an HMAC of the order id with a server-only secret (ORDER_LINK_SECRET,
// or the Supabase service-role key when that isn't set). Only the server can make one: the
// dashboard gets each order's link signature from GET /api/orders.
// Order ids are sequential (ORD-001, ORD-002, …), so the signature is what stops anyone from
// opening other customers' orders.
//
// Links sent before this change used a hash computed in browser code (legacyOrderSignature), which
// anyone could forge. Those still work until LEGACY_CUTOFF, and only while the order is still
// waiting for the customer to fill in their details (see canUseOrderLink).
import { createHmac, timingSafeEqual } from 'node:crypto';
import { isManualDay } from './manual-days.ts';

const LEGACY_CUTOFF = Date.parse('2027-01-05T00:00:00+08:00');

function env(name: string): string | undefined {
	return process.env[name] || (import.meta.env as Record<string, string | undefined>)[name];
}

function linkSecret(): string {
	const secret = env('ORDER_LINK_SECRET') || env('SUPABASE_SERVICE_ROLE_KEY');
	if (!secret) throw new Error('ORDER_LINK_SECRET (or SUPABASE_SERVICE_ROLE_KEY) is not set on the server.');
	return secret;
}

export function getOrderSignature(orderId: string): string {
	return createHmac('sha256', linkSecret()).update(`order-link:${orderId}`).digest('base64url').slice(0, 22);
}

function sameString(a: string, b: string): boolean {
	const x = Buffer.from(a);
	const y = Buffer.from(b);
	return x.length === y.length && timingSafeEqual(x, y);
}

export function isValidOrderSignature(orderId: unknown, sig: unknown): boolean {
	return typeof orderId === 'string' && typeof sig === 'string' && sig.length > 0 && sameString(sig, getOrderSignature(orderId));
}

/** Old browser-computed signature (forgeable). Only accepted before LEGACY_CUTOFF. */
export function isLegacyOrderSignature(orderId: unknown, sig: unknown): boolean {
	return Date.now() < LEGACY_CUTOFF && typeof orderId === 'string' && typeof sig === 'string'
		&& sig.length > 0 && sig === legacyOrderSignature(orderId);
}

/** Signature that may be worth checking further once the order is loaded (new or legacy). */
export function looksLikeOrderLink(orderId: unknown, sig: unknown): boolean {
	return isValidOrderSignature(orderId, sig) || isLegacyOrderSignature(orderId, sig);
}

/** Final check once the order row is loaded: a real signature, or a legacy one on an order still awaiting the customer. */
export function canUseOrderLink(
	orderId: unknown,
	sig: unknown,
	order: { customer?: string | null; delivery_date_time?: string | null }
): boolean {
	return isValidOrderSignature(orderId, sig) || (isLegacyOrderSignature(orderId, sig) && isAwaitingCustomer(order));
}

function legacyOrderSignature(orderId: string): string {
	const salt = 'montejo_order_security_salt_2026';
	let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
	const str = orderId + salt;
	for (let i = 0, ch; i < str.length; i++) {
		ch = str.charCodeAt(i);
		h1 = Math.imul(h1 ^ ch, 2654435761);
		h2 = Math.imul(h2 ^ ch, 1597334903);
	}
	h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
	h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
	h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
	h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
	return ((h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0')).slice(0, 10);
}

/** Order still waiting for the customer to fill in their details on the link. */
export function isAwaitingCustomer(order: { customer?: string | null; delivery_date_time?: string | null }): boolean {
	const c = (order.customer || '').trim();
	return !c || c === 'Pending Customer Details' || !order.delivery_date_time;
}

/**
 * Status an order should have by now, from its delivery time (same rule as the dashboard and order page):
 * past → Completed (never on Dec 24 / 31, see manual-days.ts), within 4 hours → Preparing. Delivery times are local Philippine time.
 * A few minutes of slack covers clock differences between the phone and the server.
 */
export function scheduledStatusAllows(deliveryDateTime: string | null | undefined, requested: string): boolean {
	if (!deliveryDateTime) return false;
	const when = new Date(deliveryDateTime.replace(' ', 'T') + '+08:00');
	if (isNaN(when.getTime())) return false;
	const hours = (when.getTime() - Date.now()) / 36e5;
	const SLACK = 0.25;
	if (requested === 'Completed') return hours <= SLACK && !isManualDay(deliveryDateTime);
	if (requested === 'Preparing') return hours <= 4 + SLACK;
	return false;
}

// ── After the customer submits ──────────────────────────────
// The order link may have been sent to more than one person. Once the details are in, the link
// alone shows only the customer's first name; the details need this key as well. The submitting
// browser gets it with the submit, and another device gets it by entering the last 4 digits of
// the mobile number on the order (src/lib/order-unlock.ts). The emailed receipt link carries it too.

export function getOrderKey(orderId: string): string {
	return createHmac('sha256', linkSecret()).update(`order-key:${orderId}`).digest('base64url').slice(0, 22);
}

export function isValidOrderKey(orderId: unknown, key: unknown): boolean {
	return typeof orderId === 'string' && typeof key === 'string' && key.length > 0 && sameString(key, getOrderKey(orderId));
}

/** First word of the customer's name, for "Juan has already filled this up". */
export function firstName(customer: unknown): string {
	return String(customer ?? '').trim().split(/\s+/)[0]?.slice(0, 40) || '';
}
