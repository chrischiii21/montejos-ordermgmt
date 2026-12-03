import type { APIRoute } from 'astro';
import { serviceClient } from '../../lib/family-link';
import { isAwaitingCustomer } from '../../lib/order-access';
import {
	verifyToken, isValidWebhookSignature, orderIdFromText, orderIdFromRef,
	sendOrderConfirmation, sendText, warnOwners, BOT_METADATA, PAGE_ID
} from '../../lib/messenger';

// Facebook Messenger webhook: https://order.montejoslechon.com/api/messenger-webhook
// Subscribed fields: messages, message_echoes, messaging_postbacks, messaging_referrals.
// See src/lib/messenger.ts for how customers get linked to their order.
//
//   GET  → Facebook's one-time check when the webhook is saved (hub.verify_token must match).
//   POST → events. Always answers 200 quickly; Facebook retries and eventually disables
//          webhooks that keep failing.

export const GET: APIRoute = ({ url }) => {
	const mode = url.searchParams.get('hub.mode');
	const token = url.searchParams.get('hub.verify_token');
	const challenge = url.searchParams.get('hub.challenge') ?? '';
	const expected = verifyToken();
	if (mode === 'subscribe' && expected && token === expected) {
		return new Response(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } });
	}
	return new Response('Forbidden', { status: 403 });
};

type LinkResult = 'linked' | 'same' | 'taken' | 'missing' | 'closed';

/** Attach a Messenger account to an order. First link wins. */
async function linkOrder(db: NonNullable<ReturnType<typeof serviceClient>>, orderId: string, psid: string): Promise<{ result: LinkResult; order?: any }> {
	const { data: order } = await db.from('orders').select('id, customer, delivery_date_time, status, messenger_psid').eq('id', orderId).maybeSingle();
	if (!order) return { result: 'missing' };
	if (order.messenger_psid === psid) return { result: 'same', order };
	if (order.messenger_psid) return { result: 'taken', order };
	if (order.status === 'Completed' || order.status === 'Cancelled') return { result: 'closed', order };
	// Only set it if it's still empty (another event may have linked it a moment ago).
	const { data: updated, error } = await db.from('orders')
		.update({ messenger_psid: psid, messenger_linked_at: new Date().toISOString() })
		.eq('id', orderId).is('messenger_psid', null)
		.select('id').maybeSingle();
	if (error) console.error('messenger-webhook: link failed', orderId, error);
	return { result: updated ? 'linked' : 'taken', order };
}

const orderNo = (id: string) => id.replace('ORD-', '');

export const POST: APIRoute = async ({ request }) => {
	const raw = await request.text();
	if (!isValidWebhookSignature(raw, request.headers.get('x-hub-signature-256'))) {
		return new Response('Bad signature', { status: 401 });
	}
	let body: any;
	try { body = JSON.parse(raw); } catch { return new Response('ok'); }
	if (body?.object !== 'page') return new Response('ok');

	const db = serviceClient();
	if (!db) { console.error('messenger-webhook: missing Supabase service env vars'); return new Response('ok'); }

	for (const entry of body.entry ?? []) {
		for (const ev of entry.messaging ?? []) {
			try {
				// 1. The Page sent a message (from the Page inbox): link the order if it contains an order link.
				if (ev.message?.is_echo) {
					if (ev.message.metadata === BOT_METADATA) continue; // our own confirmation
					const orderId = orderIdFromText(ev.message.text);
					const psid = ev.recipient?.id;
					if (!orderId || !psid || psid === entry.id || psid === PAGE_ID) continue;
					const { result, order } = await linkOrder(db, orderId, psid);
					if (result === 'taken') {
						await warnOwners(`Order #${orderNo(orderId)}'s link was sent to a different Messenger chat than the first one. Confirmations still go to the first chat.`);
					} else if (result === 'linked' && order && !isAwaitingCustomer(order)) {
						// Link sent after the customer already filled in the form: send the confirmation now.
						await sendOrderConfirmation(db, orderId);
					}
					continue;
				}

				// 2. Customer came from the "Get my confirmation on Messenger" link.
				//    Existing chat → messaging_referrals; new chat → Get Started postback carrying the referral.
				const ref = ev.referral?.ref ?? ev.postback?.referral?.ref;
				const psid = ev.sender?.id;
				if (ref && psid) {
					const orderId = orderIdFromRef(ref);
					if (!orderId) continue;
					const { result } = await linkOrder(db, orderId, psid);
					if (result === 'linked' || result === 'same') {
						const outcome = await sendOrderConfirmation(db, orderId, { force: true });
						if (outcome === 'not_submitted') {
							await sendText(psid, `Thanks! We'll send your confirmation and receipt here once you submit your details on your order link.`);
						} else if (outcome === 'failed') {
							await warnOwners(`Couldn't send the confirmation for order #${orderNo(orderId)}. Please send the receipt manually.`);
						}
					} else if (result === 'taken') {
						await sendText(psid, `This order is already linked to another Messenger account. Please message us here if you need help.`);
					}
					continue;
				}
				// 3. Ordinary customer messages: nothing to do; the shop replies from the Page inbox as usual.
			} catch (err) {
				console.error('messenger-webhook: event error', err);
			}
		}
	}
	return new Response('ok');
};
