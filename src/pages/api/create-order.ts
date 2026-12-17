import type { APIRoute } from 'astro';
import { createClient } from '@supabase/supabase-js';
import { isDashboardSession } from '../../lib/family-link';
import { getInclusionsForTelegram, sendTelegramMessage } from '../../lib/telegram';
import { syncOrderToGoogle } from '../../lib/google-calendar';
import { getOrderSignature } from '../../lib/order-access';

function escapeHtml(text: string | null | undefined): string {
  if (!text) return '';
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatDateTime12h(dateTimeStr: string | null | undefined): string {
  if (!dateTimeStr) return '';
  const d = new Date(dateTimeStr.replace(' ', 'T'));
  if (isNaN(d.getTime())) return dateTimeStr;
  return d.toLocaleString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  });
}

export const POST: APIRoute = async ({ request, cookies }) => {
  // Only the logged-in dashboard may create or delete orders (/api is exempt from the middleware).
  if (!isDashboardSession(cookies.get('dashboard_token')?.value)) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
  }
  const SUPABASE_URL = process.env.PUBLIC_SUPABASE_URL || import.meta.env.PUBLIC_SUPABASE_URL;
  const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || import.meta.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return new Response(JSON.stringify({ error: 'Missing Supabase service env vars' }), { status: 500 });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

  try {
    const payload = await request.json().catch(() => ({}));
    const { order, items, isOwnerFill } = payload as any;

    if (!order) return new Response(JSON.stringify({ error: 'Missing order details' }), { status: 400 });

    const row = {
      date: order.date,
      customer: order.customer,
      address: order.address,
      contact: order.contact,
      note: order.note ?? null,
      delivery_date_time: order.deliveryDateTime ?? order.delivery_date_time ?? null,
      // null = the customer chooses Pickup / Meetup / Delivery on their order link
      fulfillment_type: ['Pickup', 'Meetup', 'Delivery'].includes(order.fulfillmentType ?? order.fulfillment_type) ? (order.fulfillmentType ?? order.fulfillment_type) : null,
      status: order.status,
      total: order.total,
      downpayment: order.downpayment,
      balance: order.balance,
      delivery_fee: order.deliveryFee ?? order.delivery_fee ?? 0,
      facebook_name: order.facebook_name ?? order.facebookName ?? null,
      // Off for suki / orders already arranged (the customer may submit without paying). Only sent when off,
      // so creating orders keeps working before the column exists (scripts/add-payment-proof.sql).
      ...(order.downpaymentRequired === false ? { downpayment_required: false } : {}),
    };

    // The server picks the order id (next ORD-nnn). Two orders created at the same moment can pick
    // the same id: the primary key rejects the second one (23505), and it retries with the next id.
    // Ids are text (ORD-999 sorts after ORD-1000), so take the max over the newest rows instead of ordering by id.
    // ponytail: assumes the highest id is among the 50 newest orders; move to a DB sequence if ids get imported out of order.
    let orderErr: any = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const { data: ids, error: idsErr } = await supabase.from('orders').select('id').order('created_at', { ascending: false }).limit(50);
      if (idsErr) { orderErr = idsErr; break; }
      const max = Math.max(0, ...(ids ?? []).map((r: any) => parseInt(String(r.id).replace('ORD-', ''), 10) || 0));
      order.id = `ORD-${String(max + 1).padStart(3, '0')}`;
      ({ error: orderErr } = await supabase.from('orders').insert({ id: order.id, ...row }));
      if (orderErr?.code !== '23505') break;
    }

    if (orderErr) {
      console.error('Order insert error', orderErr);
      return new Response(JSON.stringify({ error: orderErr.message || orderErr }), { status: 500 });
    }

    if (Array.isArray(items) && items.length > 0) {
      const { error: itemsErr } = await supabase.from('order_items').insert(
        items.map((it: any) => ({
          order_id: order.id,
          name: it.name,
          quantity: it.quantity,
          price: it.price,
          total: it.total,
          custom_inclusions: it.customInclusions ?? []
        }))
      );
      if (itemsErr) {
        console.error('Order items insert error', itemsErr);
        return new Response(JSON.stringify({ error: itemsErr.message || itemsErr }), { status: 500 });
      }
    }

    await syncOrderToGoogle(supabase, order.id); // live family calendar; never throws

    if (isOwnerFill) {
      const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || import.meta.env.TELEGRAM_BOT_TOKEN;
      const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || import.meta.env.TELEGRAM_CHAT_ID;

      if (TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID) {
        try {
          const itemsText = (items || []).map((it: any) => {
            let text = `<b>${it.quantity}x ${escapeHtml(it.name)}</b>`;
            const inclusions = getInclusionsForTelegram(it.name, it.customInclusions ?? it.custom_inclusions);
            if (inclusions.length > 0) {
              text += `\n  (Inclusions:\n` + inclusions.map((inc: any) => `   - ${escapeHtml(inc)}`).join('\n') + `)`;
            }
            return text;
          }).join('\n');

          const idNumber = order.id.replace('ORD-', '');
          const formattedDateTime = formatDateTime12h(order.deliveryDateTime ?? order.delivery_date_time);
          const deliveryFee = parseFloat(order.deliveryFee ?? order.delivery_fee ?? 0);
          const total = parseFloat(order.total ?? 0);
          const downpayment = parseFloat(order.downpayment ?? 0);
          const balance = parseFloat(order.balance ?? 0);
          const subtotal = total - deliveryFee;

          const formattedSubtotal = subtotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          const formattedDeliveryFee = deliveryFee.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          const formattedTotal = total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          const formattedDownpayment = downpayment.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          const formattedBalance = balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

          const fbName = order.facebook_name ?? order.facebookName;
          const fbSuffix = fbName ? ` (FB: <b>${escapeHtml(fbName)}</b>)` : '';

          const message = `🔔 <b>NEW ORDER ALERT</b>\n\n` +
            `🎉 <b>Order ID - ${idNumber} successfully added.</b>\n\n` +
            `📋 <b>C O N F I R M A T I O N   S L I P</b>\n\n` +
            `👤 Name: <b>${escapeHtml(order.customer || '')}</b>${fbSuffix}\n` +
            `📦 Fulfillment: <b>${escapeHtml(order.fulfillmentType ?? order.fulfillment_type ?? 'Delivery')}</b>\n` +
            `📍 Exact Address: ${escapeHtml(order.address || '')}\n` +
            `📞 Contact Number of the Receiver/s: ${escapeHtml(order.contact || '')}\n` +
            `⏰ Time & Date: <b>${escapeHtml(formattedDateTime)}</b>\n` +
            `🛒 List of Order/s:\n` +
            `${itemsText || 'No items'}\n\n` +
            `💰 Subtotal: <b>₱${formattedSubtotal}</b>\n` +
            `🛵 Delivery/Meetup Fee: <b>₱${formattedDeliveryFee}</b>\n` +
            `💵 TOTAL: <b>₱${formattedTotal}</b>\n` +
            `💳 DOWNPAYMENT: <b>₱${formattedDownpayment}</b>\n` +
            `⚖️ BALANCE: <b>₱${formattedBalance}${order.status === 'Completed' ? ' (Settled)' : ''}</b>`;

          await sendTelegramMessage(message);
        } catch (teleErr) {
          console.error('Failed to send Telegram notification:', teleErr);
        }
      }
    }

    return new Response(JSON.stringify({ ok: true, id: order.id, link_t: getOrderSignature(order.id) }), { status: 200 });
  } catch (err: any) {
    console.error('create-order API error', err);
    return new Response(JSON.stringify({ error: err.message || String(err) }), { status: 500 });
  }
};
