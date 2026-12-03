// Facebook Messenger: order confirmation + e-receipt sent to the customer's Messenger.
//
// How a customer gets linked to an order (orders.messenger_psid = their Messenger ID for our Page):
//   1. Automatic: the shop sends the order link from the Page inbox. Facebook tells our webhook
//      (message_echoes) "the Page sent <text> to customer X", and we find the order link in the text.
//   2. Fallback: the customer taps "Get my confirmation on Messenger" (m.me/<page>?ref=<order>.<sig>).
// First link wins; a later different account never replaces it.
//
// Facebook only lets us message a customer within 24 hours of their last message to the Page,
// so this is for the confirmation right after they fill in the form. Reminders go by email.
//
// Vercel env vars: MESSENGER_PAGE_TOKEN, MESSENGER_APP_SECRET, MESSENGER_VERIFY_TOKEN
// (optional: MESSENGER_GRAPH_VERSION, PUBLIC_SITE_URL). Webhook: src/pages/api/messenger-webhook.ts

import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getOrderSignature, isValidOrderSignature, isAwaitingCustomer } from './order-access';
import { receiptOrderFromRow, formatReceiptDateTime } from './receipt';
import { deliveryFeePending } from './service-areas';

export const PAGE_ID = '100064148257945';
/** Marks messages our app sent, so their echoes are ignored by the webhook. */
export const BOT_METADATA = 'montejo-bot';

function env(name: string): string | undefined {
	return (import.meta.env as Record<string, string | undefined>)[name] ?? process.env[name];
}

export function messengerConfigured(): boolean {
	return !!env('MESSENGER_PAGE_TOKEN');
}

export function verifyToken(): string | undefined {
	return env('MESSENGER_VERIFY_TOKEN');
}

export function siteUrl(): string {
	return (env('PUBLIC_SITE_URL') || 'https://order.montejoslechon.com').replace(/\/+$/, '');
}

export function receiptUrl(orderId: string): string {
	return `${siteUrl()}/receipt?id=${encodeURIComponent(orderId)}&t=${getOrderSignature(orderId)}`;
}

/** m.me link that opens our Page and tells the webhook which order it is for. */
export function messengerOptInUrl(orderId: string): string {
	return `https://m.me/${PAGE_ID}?ref=${encodeURIComponent(`${orderId}.${getOrderSignature(orderId)}`)}`;
}

/** The ref from messengerOptInUrl → order ID, if the signature matches. */
export function orderIdFromRef(ref: unknown): string | null {
	const m = /^(ORD-[\w-]{1,40})\.([0-9a-f]{10})$/.exec(String(ref ?? ''));
	return m && isValidOrderSignature(m[1], m[2]) ? m[1] : null;
}

/** First valid order link (/order?id=…&t=…) in a message the Page sent. */
export function orderIdFromText(text: unknown): string | null {
	const re = /https?:\/\/[^\s<>"']*\/order\?[^\s<>"']+/gi;
	for (const match of String(text ?? '').matchAll(re)) {
		try {
			const url = new URL(match[0]);
			const id = url.searchParams.get('id');
			if (id && isValidOrderSignature(id, url.searchParams.get('t'))) return id;
		} catch { /* not a URL */ }
	}
	return null;
}

/** Facebook signs each webhook call with the app secret (X-Hub-Signature-256). */
export function isValidWebhookSignature(rawBody: string, header: string | null): boolean {
	const secret = env('MESSENGER_APP_SECRET');
	if (!secret || !header?.startsWith('sha256=')) return false;
	const expected = Buffer.from(createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex'));
	const given = Buffer.from(header.slice('sha256='.length));
	return expected.length === given.length && timingSafeEqual(expected, given);
}

// ---------- Sending ----------

export interface SendResult { ok: boolean; error?: string; outsideWindow?: boolean; data?: any }

/** Graph API call with the Page token. No body → GET. */
async function graph(path: string, body?: unknown): Promise<SendResult> {
	const token = env('MESSENGER_PAGE_TOKEN');
	if (!token) return { ok: false, error: 'MESSENGER_PAGE_TOKEN not set' };
	const version = env('MESSENGER_GRAPH_VERSION') || 'v23.0';
	try {
		const sep = path.includes('?') ? '&' : '?';
		const resp = await fetch(`https://graph.facebook.com/${version}/${path}${sep}access_token=${encodeURIComponent(token)}`, body === undefined
			? { method: 'GET' }
			: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
		if (resp.ok) return { ok: true, data: await resp.json().catch(() => ({})) };
		const data: any = await resp.json().catch(() => ({}));
		const err = data?.error ?? {};
		// Subcode 2018278: outside the 24-hour window (other code-10 errors are permission problems).
		const outsideWindow = err.error_subcode === 2018278;
		return { ok: false, outsideWindow, error: `${err.code ?? resp.status}/${err.error_subcode ?? '-'}: ${err.message ?? 'unknown error'}` };
	} catch (e: any) {
		return { ok: false, error: e?.message || String(e) };
	}
}

function sendMessage(psid: string, message: Record<string, unknown>): Promise<SendResult> {
	return graph('me/messages', {
		recipient: { id: psid },
		messaging_type: 'RESPONSE',
		message: { ...message, metadata: BOT_METADATA }
	});
}

export function sendText(psid: string, text: string): Promise<SendResult> {
	return sendMessage(psid, { text: text.slice(0, 2000) });
}

export function sendButton(psid: string, text: string, title: string, url: string): Promise<SendResult> {
	return sendMessage(psid, {
		attachment: {
			type: 'template',
			payload: {
				template_type: 'button',
				text: text.slice(0, 640),
				buttons: [{ type: 'web_url', url, title: title.slice(0, 20) }]
			}
		}
	});
}

/** One-time Page setup: the "Get Started" button (needed for the fallback link on a brand-new chat). */
export function setupMessengerProfile(): Promise<SendResult> {
	return graph('me/messenger_profile', {
		get_started: { payload: 'GET_STARTED' },
		greeting: [{ locale: 'default', text: "Hi {{user_first_name}}! Thanks for ordering from Montejo's Lechon & Food Trays - Argao." }]
	});
}

export const WEBHOOK_FIELDS = ['messages', 'message_echoes', 'messaging_postbacks', 'messaging_referrals'];

/**
 * Subscribe the Page to our app's webhook (Meta's "Add subscriptions" next to the Page).
 * Without it, Facebook sends no events for the Page even when the webhook itself is verified.
 */
export async function subscribePage(): Promise<SendResult & { fields?: string[] }> {
	const sub = await graph(`me/subscribed_apps?subscribed_fields=${WEBHOOK_FIELDS.join(',')}`, {});
	if (!sub.ok) return sub;
	const check = await graph('me/subscribed_apps');
	const fields: string[] = (check.data?.data ?? []).flatMap((app: any) => app.subscribed_fields ?? []);
	return { ok: WEBHOOK_FIELDS.every(f => fields.includes(f)), fields, error: check.ok ? undefined : check.error };
}

/** Which Page this token belongs to (to confirm it's the Montejo's Page). */
export async function tokenPage(): Promise<{ id?: string; name?: string; error?: string }> {
	const r = await graph('me?fields=id,name');
	return r.ok ? { id: r.data?.id, name: r.data?.name } : { error: r.error };
}

// ---------- The confirmation message ----------

const peso = (n: number) => `₱${(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function confirmationText(row: any): string {
	const o = receiptOrderFromRow(row);
	const method = o.fulfillmentType || 'Delivery';
	const feePending = deliveryFeePending(o);
	const fee = o.deliveryFee || 0;
	const lines: string[] = [
		`✅ ORDER CONFIRMED`,
		`Montejo's Lechon & Food Trays - Argao`,
		``,
		`Order #${o.id.replace('ORD-', '')}`,
		`👤 ${o.customer}`,
		`📦 ${method} · ${formatReceiptDateTime(o.deliveryDateTime)}`
	];
	if (method !== 'Pickup' && o.address) lines.push(`📍 ${o.address}`);
	lines.push('', '🛒 Order:');
	const items = o.items.map(it => `• ${it.quantity}x ${it.name} – ${peso(it.total)}`);
	lines.push(...(items.length > 15 ? [...items.slice(0, 15), `…and ${items.length - 15} more (see receipt)`] : items));
	lines.push('');
	if (feePending) lines.push(`Delivery fee: to be determined`);
	else if (fee) lines.push(`${method === 'Meetup' ? 'Meetup' : 'Delivery'} fee: ${peso(fee)}`);
	lines.push(`Total: ${peso(o.total)}${feePending ? ' + delivery fee' : ''}`);
	lines.push(`Downpayment: ${peso(o.downpayment)}`);
	lines.push(`Balance: ${feePending ? 'to be determined' : peso(o.balance)}`);
	lines.push('', `To lock in your slot, please send your downpayment via GCash or Maribank and reply here with the screenshot. Thank you! 🐷`);
	return lines.join('\n');
}

export type ConfirmationOutcome = 'sent' | 'already_sent' | 'not_linked' | 'not_submitted' | 'outside_window' | 'failed' | 'not_configured';

/**
 * Send the confirmation + receipt button to the order's linked Messenger account, once.
 * `force` resends even if it was sent before (the customer asked for it again via the link).
 */
export async function sendOrderConfirmation(db: SupabaseClient, orderId: string, opts: { force?: boolean } = {}): Promise<ConfirmationOutcome> {
	if (!messengerConfigured()) return 'not_configured';
	const { data: row } = await db.from('orders').select('*, order_items(*)').eq('id', orderId).maybeSingle();
	if (!row?.messenger_psid) return 'not_linked';
	if (isAwaitingCustomer(row) || row.status === 'Cancelled') return 'not_submitted';

	// Claim the send first (unique per order/channel/kind), so two webhook calls can't both send.
	const claim = await db.from('order_notifications').insert({ order_id: orderId, channel: 'messenger', kind: 'confirmation' });
	if (claim.error) {
		if (claim.error.code !== '23505') { console.error('messenger: claim failed', claim.error); return 'failed'; }
		if (!opts.force) return 'already_sent';
	}
	const release = () => db.from('order_notifications').delete().match({ order_id: orderId, channel: 'messenger', kind: 'confirmation' });

	const first = await sendText(row.messenger_psid, confirmationText(row));
	if (!first.ok) {
		if (!claim.error) await release();
		console.error('messenger: confirmation failed', orderId, first.error);
		return first.outsideWindow ? 'outside_window' : 'failed';
	}
	console.log('messenger: confirmation sent', orderId);
	const second = await sendButton(row.messenger_psid, '🧾 Your e-receipt is ready. You can view, download or save it as PDF anytime.', 'View Receipt', receiptUrl(orderId));
	if (!second.ok) console.error('messenger: receipt button failed', orderId, second.error);
	return 'sent';
}

/** Short heads-up to the owners' Telegram when something needs a human (doesn't touch the reminders). */
export async function warnOwners(text: string): Promise<void> {
	const token = env('TELEGRAM_BOT_TOKEN');
	const chats = (env('TELEGRAM_CHAT_ID') || '').split(',').map(s => s.trim()).filter(Boolean);
	if (!token || !chats.length) return;
	await Promise.all(chats.map(chat_id =>
		fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ chat_id, text: `⚠️ Messenger: ${text}`, disable_web_page_preview: true })
		}).catch(() => {})
	));
}
