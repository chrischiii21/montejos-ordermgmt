// Customer emails (only for orders where the customer gave an email), sent with Resend.
//
//   confirmation  right after the customer submits their details   (src/pages/api/update-order.ts)
//   cancelled     when the shop marks the order Cancelled           (src/pages/api/update-order.ts)
//   reminder      6 PM the day before the order                      (src/pages/api/customer-emails.ts, cron)
//   completed     thank-you, after the order's date & time passed    (src/pages/api/customer-emails.ts, cron)
//
// Each one is sent at most once per order: `order_notifications` (order_id, channel, kind) is unique.
// Sending never blocks saving an order; failures are logged and the owners get a Telegram note.
//
// Vercel env vars: RESEND_API_KEY (required), EMAIL_FROM (default "Montejo's Lechon <orders@montejoslechon.com>"),
// EMAIL_REPLY_TO (optional: where customer replies go), PUBLIC_SITE_URL (default https://order.montejoslechon.com).

import type { SupabaseClient } from '@supabase/supabase-js';
import { isManualDay } from './manual-days.ts';
import { getOrderKey, isAwaitingCustomer } from './order-access';
import { receiptOrderFromRow, formatReceiptDateTime, type ReceiptOrder } from './receipt';
import { deliveryFeePending } from './service-areas';
import { isValidEmail } from './email-address';

export type EmailKind = 'confirmation' | 'reminder' | 'completed' | 'cancelled';
export type EmailOutcome = 'sent' | 'already_sent' | 'no_email' | 'not_ready' | 'failed' | 'not_configured';

const SHOP = "Montejo's Lechon & Food Trays - Argao";
const FB_PAGE = 'https://m.me/100064148257945';
const BRAND = '#d6361f';

function env(name: string): string | undefined {
	return (import.meta.env as Record<string, string | undefined>)[name] ?? process.env[name];
}

export function emailConfigured(): boolean {
	return !!env('RESEND_API_KEY');
}

function siteUrl(): string {
	return (env('PUBLIC_SITE_URL') || 'https://order.montejoslechon.com').replace(/\/+$/, '');
}

export function receiptUrl(orderId: string): string {
	return `${siteUrl()}/receipt?id=${encodeURIComponent(orderId)}&k=${getOrderKey(orderId)}`;
}

// ---------- Sending (Resend REST API) ----------

async function sendEmail(msg: { to: string; subject: string; html: string; text: string; idempotencyKey: string }): Promise<{ ok: boolean; error?: string }> {
	const key = env('RESEND_API_KEY');
	if (!key) return { ok: false, error: 'RESEND_API_KEY not set' };
	const replyTo = env('EMAIL_REPLY_TO');
	try {
		const resp = await fetch('https://api.resend.com/emails', {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${key}`,
				'Content-Type': 'application/json',
				'Idempotency-Key': msg.idempotencyKey
			},
			body: JSON.stringify({
				from: env('EMAIL_FROM') || "Montejo's Lechon <orders@montejoslechon.com>",
				to: [msg.to],
				subject: msg.subject,
				html: msg.html,
				text: msg.text,
				...(replyTo ? { reply_to: replyTo } : {})
			})
		});
		if (resp.ok) return { ok: true };
		return { ok: false, error: `${resp.status}: ${await resp.text().catch(() => '')}`.slice(0, 500) };
	} catch (e: any) {
		return { ok: false, error: e?.message || String(e) };
	}
}

/**
 * Send one kind of email for an order, once. `row` is an orders row with order_items
 * (fetched here when only the ID is given).
 */
export async function sendOrderEmail(db: SupabaseClient, orderOrId: any, kind: EmailKind): Promise<EmailOutcome> {
	if (!emailConfigured()) return 'not_configured';
	let row = orderOrId;
	if (typeof orderOrId === 'string' || !orderOrId?.order_items) {
		const id = typeof orderOrId === 'string' ? orderOrId : orderOrId?.id;
		const { data } = await db.from('orders').select('*, order_items(*)').eq('id', id).maybeSingle();
		row = data;
	}
	if (!row) return 'not_ready';
	const to = String(row.email ?? '').trim();
	if (!to || !isValidEmail(to)) return 'no_email';
	if (isAwaitingCustomer(row)) return 'not_ready';
	if (kind !== 'cancelled' && row.status === 'Cancelled') return 'not_ready';

	// Claim first (unique per order/channel/kind) so two runs can't both send it.
	const claim = await db.from('order_notifications').insert({ order_id: row.id, channel: 'email', kind });
	if (claim.error) {
		if (claim.error.code === '23505') return 'already_sent';
		console.error('email: claim failed', row.id, kind, claim.error);
		return 'failed';
	}

	const content = buildEmail(receiptOrderFromRow(row), kind, row.downpayment_required !== false);
	const result = await sendEmail({ to, ...content, idempotencyKey: `${row.id}-${kind}` });
	if (!result.ok) {
		await db.from('order_notifications').delete().match({ order_id: row.id, channel: 'email', kind });
		console.error('email: send failed', row.id, kind, result.error);
		await warnOwners(`Couldn't email the ${kind} for order #${String(row.id).replace('ORD-', '')} to the customer (${result.error?.slice(0, 120)}).`);
		return 'failed';
	}
	console.log(`email: ${kind} sent for ${row.id}`);
	return 'sent';
}

/** Short note to the owners' Telegram when an email fails (doesn't touch the reminders). */
async function warnOwners(text: string): Promise<void> {
	const token = env('TELEGRAM_BOT_TOKEN');
	const chats = (env('TELEGRAM_CHAT_ID') || '').split(',').map(s => s.trim()).filter(Boolean);
	if (!token || !chats.length) return;
	await Promise.all(chats.map(chat_id =>
		fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ chat_id, text: `⚠️ Email: ${text}`, disable_web_page_preview: true })
		}).catch(() => {})
	));
}

// ---------- Content ----------

const esc = (v: unknown) => String(v ?? '')
	.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const peso = (n: number) => `₱${(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const firstName = (name: string) => (name || '').trim().split(/\s+/)[0] || 'there';

// dpRequired false = the shop turned the downpayment off for this order (suki / arranged).
function buildEmail(o: ReceiptOrder, kind: EmailKind, dpRequired = true): { subject: string; html: string; text: string } {
	const no = o.id.replace('ORD-', '');
	const method = o.fulfillmentType || 'Delivery';
	const when = formatReceiptDateTime(o.deliveryDateTime);
	const feePending = deliveryFeePending(o);
	const fee = o.deliveryFee || 0;
	const receipt = receiptUrl(o.id);
	const hi = `Hi ${firstName(o.customer)},`;

	const copy: Record<EmailKind, { subject: string; heading: string; intro: string; button: string; outro: string }> = {
		confirmation: {
			subject: `Order #${no} confirmed – ${method} on ${when}`,
			heading: 'Your order is confirmed!',
			intro: dpRequired
				? `${hi} thank you for ordering from Montejo's! Here are your order details. Your slot is locked in once we've checked your downpayment in our account. If your payment screenshot didn't go through, you can upload it again on your order page.`
				: `${hi} thank you for ordering from Montejo's! Here are your order details. No downpayment is needed for this order.`,
			button: 'View / Download Receipt',
			outro: `We'll also email you a reminder the day before your order.`
		},
		reminder: {
			subject: `Reminder: your order #${no} is tomorrow`,
			heading: 'Your order is tomorrow',
			intro: `${hi} just a reminder that your Montejo's order is scheduled for <strong>${esc(when)}</strong>.${o.balance > 0 && !feePending ? ` Please prepare the remaining balance of <strong>${peso(o.balance)}</strong>.` : ''}`,
			button: 'View Receipt',
			outro: `Need to change something? Message our Facebook page as soon as possible.`
		},
		completed: {
			subject: `Thank you for your order #${no}!`,
			heading: 'Thank you!',
			intro: `${hi} thank you for choosing Montejo's! We hope you and your guests enjoyed the food. Your final receipt is below.`,
			button: 'View Final Receipt',
			outro: `We'd love to hear what you think. Message or review us on our Facebook page anytime. See you again!`
		},
		cancelled: {
			subject: `Order #${no} has been cancelled`,
			heading: 'Your order has been cancelled',
			intro: `${hi} your order #${esc(no)} for ${esc(when)} has been cancelled. If you didn't expect this or have questions about your payment, please message our Facebook page.`,
			button: 'View Order',
			outro: `We hope to serve you another time.`
		}
	};
	const c = copy[kind];

	// Order summary (not for cancelled: the receipt link has it)
	const rows: [string, string][] = [
		['Order', `#${no}`],
		[method === 'Pickup' ? 'Pickup' : method === 'Meetup' ? 'Meetup' : 'Delivery', when]
	];
	if (method === 'Pickup') rows.push(['Pickup at', 'Poblacion, Argao, Cebu']);
	else if (o.address) rows.push([method === 'Meetup' ? 'Meetup place' : 'Address', o.address]);

	const items = o.items.map(it => `<tr><td style="padding:4px 0;color:#2a1510;">${esc(it.quantity)}× ${esc(it.name)}</td><td style="padding:4px 0;text-align:right;color:#2a1510;white-space:nowrap;">${peso(it.total)}</td></tr>`).join('');
	const money: [string, string, boolean?][] = [];
	if (feePending) money.push(['Delivery fee', 'To be determined']);
	else if (fee) money.push([method === 'Meetup' ? 'Meetup fee' : 'Delivery fee', peso(fee)]);
	money.push(['Total', `${peso(o.total)}${feePending ? ' + delivery fee' : ''}`, true]);
	money.push(['Downpayment', peso(o.downpayment)]);
	money.push([kind === 'completed' ? 'Balance' : 'Remaining balance', feePending ? 'To be determined' : `${peso(o.balance)}${kind === 'completed' ? ' (settled)' : ''}`, true]);

	const showSummary = kind !== 'cancelled';
	const payment = kind === 'confirmation' ? `
		<tr><td style="padding:16px 24px 0;">
			<div style="background:#fdf3ef;border:1px solid #f3d6cc;border-radius:10px;padding:14px 16px;font-size:14px;line-height:1.5;color:#2a1510;">
				<strong>Payment options</strong><br>
				GCash: 0976 072 1404 (Christy Montejo)<br>
				Maribank: 11953471393 (Christy Montejo)<br>
				<span style="color:#5c3b32;">Send the screenshot to our <a href="${FB_PAGE}" style="color:${BRAND};">Facebook page</a> with your order number #${esc(no)}.</span>
			</div>
		</td></tr>` : '';

	const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(c.subject)}</title></head>
<body style="margin:0;padding:0;background:#f6efe9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;">${esc(c.heading)} – Order #${esc(no)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6efe9;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden;">
	<tr><td style="padding:22px 24px 8px;text-align:center;">
		<img src="${siteUrl()}/logo.jpg" width="56" height="56" alt="Montejo's" style="border-radius:12px;display:inline-block;">
		<div style="font-size:13px;color:#5c3b32;margin-top:6px;">${esc(SHOP)}</div>
	</td></tr>
	<tr><td style="padding:8px 24px 0;">
		<h1 style="margin:0 0 10px;font-size:22px;line-height:1.3;color:#2a1510;">${esc(c.heading)}</h1>
		<p style="margin:0;font-size:15px;line-height:1.6;color:#2a1510;">${c.intro}</p>
	</td></tr>
	${showSummary ? `
	<tr><td style="padding:18px 24px 0;">
		<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;line-height:1.45;">
			${rows.map(([k, v]) => `<tr><td style="padding:3px 12px 3px 0;color:#5c3b32;vertical-align:top;white-space:nowrap;">${esc(k)}</td><td style="padding:3px 0;color:#2a1510;font-weight:600;">${esc(v)}</td></tr>`).join('')}
		</table>
	</td></tr>
	<tr><td style="padding:14px 24px 0;">
		<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;border-top:1px dashed #d9c7bf;border-bottom:1px dashed #d9c7bf;">
			<tr><td style="padding:8px 0 4px;color:#5c3b32;font-size:12px;text-transform:uppercase;letter-spacing:.05em;" colspan="2">Items</td></tr>
			${items}
			<tr><td colspan="2" style="padding:4px 0;"></td></tr>
		</table>
		<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;margin-top:8px;">
			${money.map(([k, v, strong]) => `<tr><td style="padding:3px 0;color:${strong ? '#2a1510' : '#5c3b32'};${strong ? 'font-weight:700;' : ''}">${esc(k)}</td><td style="padding:3px 0;text-align:right;color:#2a1510;${strong ? 'font-weight:700;' : ''}">${esc(v)}</td></tr>`).join('')}
		</table>
	</td></tr>` : ''}
	${payment}
	<tr><td style="padding:22px 24px 4px;text-align:center;">
		<a href="${receipt}" style="display:inline-block;background:${BRAND};color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:13px 26px;border-radius:999px;">${esc(c.button)}</a>
	</td></tr>
	<tr><td style="padding:14px 24px 22px;">
		<p style="margin:0;font-size:14px;line-height:1.6;color:#5c3b32;">${esc(c.outro)}</p>
	</td></tr>
	<tr><td style="padding:14px 24px 20px;background:#faf6f3;font-size:12px;line-height:1.5;color:#7a5a50;text-align:center;">
		${esc(SHOP)} · Poblacion, Argao, Cebu · 0976 261 6583 · 0976 072 1404<br>
		Questions? <a href="${FB_PAGE}" style="color:${BRAND};">Message our Facebook page</a> · <a href="${siteUrl()}/privacy" style="color:#7a5a50;">Privacy</a><br>
		You're getting this because you added your email to order #${esc(no)}.
	</td></tr>
</table>
</td></tr>
</table>
</body></html>`;

	const strip = (s: string) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&');
	const text = [
		c.heading,
		'',
		strip(c.intro),
		'',
		...(showSummary ? [
			...rows.map(([k, v]) => `${k}: ${v}`),
			'',
			'Items:',
			...o.items.map(it => `- ${it.quantity}x ${it.name}: ${peso(it.total)}`),
			'',
			...money.map(([k, v]) => `${k}: ${v}`),
			''
		] : []),
		...(kind === 'confirmation' ? ['Payment: GCash 0976 072 1404 / Maribank 11953471393 (Christy Montejo). Send the screenshot to our Facebook page.', ''] : []),
		`${c.button}: ${receipt}`,
		'',
		c.outro,
		'',
		`${SHOP} · Poblacion, Argao, Cebu · 0976 261 6583 · 0976 072 1404`,
		`Facebook: ${FB_PAGE}`
	].join('\n');

	return { subject: c.subject, html, text };
}

/** For previews/tests: the email for an order row, without sending. */
export function previewEmail(row: any, kind: EmailKind) {
	return buildEmail(receiptOrderFromRow(row), kind, row.downpayment_required !== false);
}

// ---------- Daily run (cron) ----------

/** Philippine date (YYYY-MM-DD) and "YYYY-MM-DD HH:MM" for now + offsetDays. */
function pht(offsetDays = 0): { date: string; stamp: string } {
	const d = new Date(Date.now() + 8 * 3600e3 + offsetDays * 864e5).toISOString();
	return { date: d.slice(0, 10), stamp: `${d.slice(0, 10)} ${d.slice(11, 16)}` };
}

/**
 * 6 PM run: day-before reminders for tomorrow's orders, and thank-yous for orders whose
 * date & time has passed (last 3 days, so a missed run catches up). Only orders with an email.
 */
export async function runCustomerEmails(db: SupabaseClient): Promise<Record<string, number>> {
	const counts: Record<string, number> = {};
	const tally = (k: string) => { counts[k] = (counts[k] ?? 0) + 1; };
	if (!emailConfigured()) return { not_configured: 1 };

	const tomorrow = pht(1).date;
	const { data: upcoming, error: e1 } = await db.from('orders').select('*, order_items(*)')
		.not('email', 'is', null)
		.gte('delivery_date_time', `${tomorrow} 00:00`).lte('delivery_date_time', `${tomorrow} 23:59`)
		.neq('status', 'Cancelled');
	if (e1) throw e1;
	for (const row of upcoming ?? []) tally(`reminder_${await sendOrderEmail(db, row, 'reminder')}`);

	const { data: done, error: e2 } = await db.from('orders').select('*, order_items(*)')
		.not('email', 'is', null)
		.gte('delivery_date_time', `${pht(-3).date} 00:00`).lte('delivery_date_time', pht(0).stamp)
		.neq('status', 'Cancelled');
	if (e2) throw e2;
	for (const row of done ?? []) {
		// Dec 24 / 31: the time passing doesn't mean it was delivered, so wait until the shop marks it.
		if (isManualDay(row.delivery_date_time) && row.status !== 'Completed') { tally('completed_waiting'); continue; }
		tally(`completed_${await sendOrderEmail(db, row, 'completed')}`);
	}

	return counts;
}
