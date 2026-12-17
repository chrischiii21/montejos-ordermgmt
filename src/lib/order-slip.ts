// Telegram confirmation slip for an order the customer filled in on their link.
// Usually sent together with their payment screenshot (src/pages/api/payment-proof.ts), not at
// submit, so the shop gets one alert per order, when there is a payment to check. Orders with the
// downpayment turned off (suki / arranged) send it at submit instead (amountSent = null), since a
// screenshot may never come.
import { getInclusionsForTelegram } from './reminders.js';

function escapeHtml(text: string | null | undefined): string {
	if (!text) return '';
	return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatDateTime12h(dateTimeStr: string | null | undefined): string {
	if (!dateTimeStr) return '';
	const d = new Date(dateTimeStr.replace(' ', 'T'));
	if (isNaN(d.getTime())) return dateTimeStr;
	return d.toLocaleString('en-US', { year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
}

const money = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = (v: unknown) => parseFloat(String(v ?? 0)) || 0;

/** Telegram block for the customer's note, or '' when there is none. Shown big so it isn't missed. */
export function customerNoteBlock(note: string | null | undefined): string {
	const text = (note ?? '').trim();
	return text ? `\n📝 <b>CUSTOMER NOTE / SPECIAL REQUEST:</b>\n<i>${escapeHtml(text)}</i>\n\n` : '';
}

/**
 * The slip for `order` (a row with `order_items`), headed by the amount the customer says they sent,
 * or, with `amountSent` null, as an order that needs no downpayment.
 * `opts` shortens it to fit a photo caption (see slipCaption): no package inclusions, fewer items.
 */
export function confirmationSlip(order: any, amountSent: number | null, opts: { inclusions?: boolean; maxItems?: number } = {}): string {
	const all = order.order_items || [];
	const shown = opts.maxItems !== undefined ? all.slice(0, opts.maxItems) : all;
	const hidden = all.length - shown.length;
	const itemsText = shown.map((it: any) => {
		let text = `<b>${it.quantity}x ${escapeHtml(it.name)}</b>`;
		const inclusions = opts.inclusions === false ? [] : getInclusionsForTelegram(it.name, it.custom_inclusions ?? it.customInclusions);
		if (inclusions.length > 0) {
			text += `\n  (Inclusions:\n` + inclusions.map((inc: any) => `   - ${escapeHtml(inc)}`).join('\n') + `)`;
		}
		return text;
	}).join('\n') + (hidden > 0 ? `\n…and ${hidden} more item${hidden === 1 ? '' : 's'} (see the dashboard)` : '');

	const deliveryFee = num(order.delivery_fee);
	const total = num(order.total);
	const fb = order.facebook_name ? ` (FB: <b>${escapeHtml(order.facebook_name)}</b>)` : '';
	// Meetup, or Delivery to a barangay not on the list: the shop still has to agree the fee by message.
	const method = order.fulfillment_type || 'Delivery';
	const feeToConfirm = method !== 'Pickup' && deliveryFee === 0;
	const feeReason = method === 'Meetup' ? 'meetup fee, to agree by message' : 'service area not on the list';

	const id = escapeHtml(String(order.id).replace('ORD-', ''));
	const head = amountSent === null
		? `🎉 <b>Order ID - ${id}: details submitted.</b>\nNo downpayment required for this order (turned off in the dashboard).\n\n`
		: `💸 <b>Order ID - ${id}: details submitted and payment sent.</b>\n` +
			`Customer says they sent <b>₱${money(amountSent)}</b>. Check your GCash / Maribank, then confirm it in the dashboard.\n\n`;
	const payLines = amountSent === null
		? `💳 DOWNPAYMENT: <b>Not required</b>\n⚖️ BALANCE: <b>₱${money(Math.max(0, total - num(order.downpayment)))}</b>`
		: `💳 SENT BY CUSTOMER: <b>₱${money(amountSent)}</b> (not yet confirmed)\n⚖️ BALANCE AFTER THIS: <b>₱${money(Math.max(0, total - amountSent))}</b>`;

	return head +
		`📋 <b>C O N F I R M A T I O N   S L I P</b>\n\n` +
		`👤 Name: <b>${escapeHtml(order.customer || '')}</b>${fb}\n` +
		`📦 Fulfillment: <b>${escapeHtml(method)}</b>\n` +
		`📍 Exact Address: ${escapeHtml(order.address || '')}\n` +
		`📞 Contact Number of the Receiver/s: ${escapeHtml(order.contact || '')}\n` +
		`⏰ Time & Date: <b>${escapeHtml(formatDateTime12h(order.delivery_date_time))}</b>\n` +
		customerNoteBlock(order.customer_note) +
		`🛒 List of Order/s:\n` +
		`${itemsText || 'No items'}\n\n` +
		`💰 Subtotal: <b>₱${money(total - deliveryFee)}</b>\n` +
		`🛵 Delivery/Meetup Fee: <b>${feeToConfirm ? `TO BE CONFIRMED (${feeReason})` : `₱${money(deliveryFee)}`}</b>\n` +
		`💵 TOTAL: <b>₱${money(total)}</b>${feeToConfirm ? ' + delivery fee' : ''}\n` +
		payLines;
}

/** Telegram's limit for text under a photo, counted on the text without the HTML tags. */
const CAPTION_MAX = 1024;
function visibleLength(html: string): number {
	return html.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt);/g, '_').length;
}

/**
 * The slip as a caption for the customer's payment screenshot, so the shop gets one message.
 * Full slip when it fits; otherwise without package inclusions; then with fewer items listed.
 * null when even that is too long (very long address or note): send the slip as text instead.
 */
export function slipCaption(order: any, amountSent: number | null): string | null {
	const full = confirmationSlip(order, amountSent);
	if (visibleLength(full) <= CAPTION_MAX) return full;
	const count = (order.order_items || []).length;
	for (let n = count; n >= 1; n--) {
		const short = confirmationSlip(order, amountSent, { inclusions: false, maxItems: n });
		if (visibleLength(short) <= CAPTION_MAX) return short;
	}
	return null;
}
