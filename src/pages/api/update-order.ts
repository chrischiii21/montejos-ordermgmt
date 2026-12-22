import type { APIRoute } from 'astro';
import { createClient } from '@supabase/supabase-js';
import { sendTelegramMessage, getInclusionsForTelegram } from '../../lib/telegram';
import { markOrdersChanged } from '../../lib/reminders.js';
import { customerNoteBlock, confirmationSlip } from '../../lib/order-slip';
import { DESSERT_OPTIONS, needsDessertChoice, applyDessertChoice, BELLY_CUT_OPTIONS, needsBellyCut, applyBellyCut } from '../../lib/menu';
import { isDashboardSession } from '../../lib/family-link';
import { looksLikeOrderLink, canUseOrderLink, isAwaitingCustomer, scheduledStatusAllows, getOrderKey } from '../../lib/order-access';
import { findZone, OTHER_ZONE } from '../../lib/delivery-zones';
import { normalizePhMobile, isValidPhMobile, PH_MOBILE_HINT } from '../../lib/phone';
import { deleteDraft } from '../../lib/order-drafts';
import { normalizeEmail, isValidEmail, EMAIL_HINT } from '../../lib/email-address';
import { syncOrderToGoogle } from '../../lib/google-calendar';
import { sendOrderEmail } from '../../lib/email';
import { cleanAddedItems, addedTotal } from '../../lib/added-items';
import { getBlockedDates, isBlocked } from '../../lib/blocked-dates';

const deny = (error: string, status = 403) => new Response(JSON.stringify({ error }), { status });

// Fields a customer may fill in from their order link. Everything else (items, totals,
// fees, status, notes) can only be changed from the logged-in dashboard.
const CUSTOMER_FIELDS = ['customer', 'contact', 'facebook_name', 'email', 'address', 'delivery_date_time', 'downpayment'] as const;
// The customer's optional note to the shop (special requests). Same limit as the textarea on the order link.
const CUSTOMER_NOTE_MAX = 500;

/** Optional email: blank → null, otherwise normalized. `false` when it isn't a valid address. */
function cleanEmail(value: unknown): string | null | false {
  const email = normalizeEmail(value);
  if (!email) return null;
  return isValidEmail(email) ? email : false;
}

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

function getDiffText(oldVal: any, newVal: any, label: string, formatter?: (val: any) => string): string | null {
  const oldStr = oldVal === null || oldVal === undefined ? '' : String(oldVal).trim();
  const newStr = newVal === null || newVal === undefined ? '' : String(newVal).trim();
  
  if (oldStr === newStr) return null;
  
  const oldFormatted = formatter ? formatter(oldVal) : oldStr;
  const newFormatted = formatter ? formatter(newVal) : newStr;
  return `• <b>${label}:</b> ${oldFormatted || 'N/A'} ➡️ ${newFormatted || 'N/A'}`;
}

const formatCurrency = (val: any) => {
  const num = parseFloat(val);
  return isNaN(num) ? '₱0.00' : `₱${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

export const POST: APIRoute = async ({ request, cookies }) => {
  const SUPABASE_URL = process.env.PUBLIC_SUPABASE_URL || import.meta.env.PUBLIC_SUPABASE_URL;
  const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || import.meta.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return new Response(JSON.stringify({ error: 'Missing Supabase service env vars' }), { status: 500 });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

  try {
    const payload = await request.json().catch(() => ({}));
    const { id, items, isCustomerVerification, dessertChoices, bellyChoices, t, deliveryZone, fulfillmentType, addedItems } = payload as any;
    let { orderUpdates } = payload as any;

    if (!id) return new Response(JSON.stringify({ error: 'Missing order ID' }), { status: 400 });

    // Who is calling: the logged-in dashboard can change anything; anyone else must come
    // from a valid customer order link and may only do what a customer is meant to do.
    const isAdmin = isDashboardSession(cookies.get('dashboard_token')?.value);
    if (!isAdmin && !looksLikeOrderLink(id, t)) return deny('Unauthorized', 401);

    // 1. Fetch old order details first
    const { data: oldOrder, error: oldFetchErr } = await supabase
      .from('orders')
      .select('*, order_items(*)')
      .eq('id', id)
      .single();

    if (oldFetchErr || !oldOrder) {
      console.error('Failed to fetch old order details', oldFetchErr);
      return new Response(JSON.stringify({ error: 'Order not found' }), { status: 404 });
    }

    if (!isAdmin) {
      if (!canUseOrderLink(id, t, oldOrder)) return deny('This link has expired. Please ask us for a new link.', 401);
      if (Array.isArray(items)) return deny('Items can only be changed by the shop.');
      if (oldOrder.status === 'Completed' || oldOrder.status === 'Cancelled') return deny('This order is already closed.');
      const updates = orderUpdates && typeof orderUpdates === 'object' ? orderUpdates : {};

      if (isCustomerVerification) {
        // Customer filling in their details: only once, only the allowed fields.
        if (!isAwaitingCustomer(oldOrder)) return deny('This order has already been submitted.');
        const clean: Record<string, unknown> = {};
        for (const key of CUSTOMER_FIELDS) {
          if (!(key in updates)) continue;
          if (key === 'downpayment') continue;
          const v = updates[key];
          clean[key] = v === null ? null : String(v ?? '').slice(0, key === 'address' ? 500 : 200);
        }
        // Only sent when the customer wrote something, so an empty note never touches the column.
        const customerNote = String(updates.customer_note ?? '').trim().slice(0, CUSTOMER_NOTE_MAX);
        if (customerNote) clean.customer_note = customerNote;
        if (!String(clean.customer ?? '').trim() || !String(clean.delivery_date_time ?? '').trim()) {
          return deny('Please fill in your name and the date & time.', 400);
        }
        // Days the shop blocked in Settings can't be booked from the order link.
        const blockedDay = (await getBlockedDates()).find(b => isBlocked(String(clean.delivery_date_time), [b]));
        if (blockedDay) {
          return deny(`Sorry, we are not taking orders on that date${blockedDay.reason ? ` (${blockedDay.reason})` : ''}. Please choose another day.`, 400);
        }
        // PH mobile number: 11 digits starting with 09 (+63 / 63 forms are converted).
        const contact = normalizePhMobile(String(clean.contact ?? ''));
        if (!isValidPhMobile(contact)) return deny(`Please enter a valid ${PH_MOBILE_HINT}.`, 400);
        clean.contact = contact;
        if ('email' in clean) {
          const email = cleanEmail(clean.email);
          if (email === false) return deny(`Please enter a ${EMAIL_HINT}, or leave it blank.`, 400);
          clean.email = email;
        }
        // Money is worked out here, never taken from the page.
        const total = parseFloat(oldOrder.total ?? 0) || 0;
        const dp = Math.min(Math.max(parseFloat(updates.downpayment) || 0, 0), total);
        clean.downpayment = dp;
        clean.balance = Math.max(0, parseFloat((total - dp).toFixed(2)));
        orderUpdates = clean;
      } else {
        // The order page moving the status forward as the delivery time approaches.
        const keys = Object.keys(updates);
        if (keys.length !== 1 || keys[0] !== 'status' || !scheduledStatusAllows(oldOrder.delivery_date_time, updates.status)) {
          return deny('Not allowed.');
        }
        orderUpdates = { status: updates.status };
      }
    } else if (orderUpdates && typeof orderUpdates === 'object' && 'email' in orderUpdates) {
      // Dashboard edit of the customer's email: same rules as the order link.
      const email = cleanEmail(orderUpdates.email);
      if (email === false) return deny(`Please enter a ${EMAIL_HINT}, or leave it blank.`, 400);
      orderUpdates = { ...orderUpdates, email };
    }

    // Pickup / Meetup / Delivery chosen by the customer on the order link, and the fee that goes with it:
    //   - same method the shop set, and the shop set a fee → keep the shop's fee
    //   - Pickup → no fee;  Meetup → 0 for now (agreed by message, added later)
    //   - Delivery → fee of the chosen barangay (Settings → Delivery Fees); "not on the list" → 0 for now
    // Total and balance are recalculated here; the downpayment stays as entered.
    // Items the customer added on the order link: menu items and menu prices only (src/lib/added-items.ts).
    const added = isCustomerVerification ? cleanAddedItems(addedItems) : { items: [] };
    if (added.error) return deny(added.error, 400);
    // Orders sent out with no items (customer still deciding): the customer must add at least one.
    if (isCustomerVerification && !(oldOrder.order_items || []).length && !added.items.length) {
      return deny('Please add at least one item to your order.', 400);
    }
    // Lechon belly (à la carte or in a Bilao package): the customer picks whole or chopped for each one
    // that doesn't have it yet. Checked here, before anything is saved.
    const bellyPicks = new Map<string, string>();
    if (isCustomerVerification) {
      for (const c of Array.isArray(bellyChoices) ? bellyChoices : []) {
        const cut = typeof c?.cut === 'string' ? c.cut.trim() : '';
        if (BELLY_CUT_OPTIONS.includes(cut) && c?.itemId != null) bellyPicks.set(String(c.itemId), cut);
      }
      const missing = (oldOrder.order_items || []).find((it: any) => needsBellyCut(it.name) && !bellyPicks.has(String(it.id)));
      if (missing) return deny(`Please choose whole or chopped for the ${missing.name}.`, 400);
    }

    if (isCustomerVerification && orderUpdates) {
      const METHODS = ['Pickup', 'Meetup', 'Delivery'];
      // Set by the shop → fixed, whatever the page sends. Empty → the customer's choice (required).
      const locked = METHODS.includes(oldOrder.fulfillment_type);
      if (!locked && !METHODS.includes(fulfillmentType)) return deny('Please choose Pickup, Meetup or Delivery.', 400);
      const oldMethod = oldOrder.fulfillment_type || 'Delivery';
      const method = locked ? oldOrder.fulfillment_type : fulfillmentType;
      const oldFee = parseFloat(oldOrder.delivery_fee ?? 0) || 0;
      const subtotal = (parseFloat(oldOrder.total ?? 0) || 0) - oldFee + addedTotal(added.items);

      let fee = 0;
      if (method === oldMethod && oldFee > 0) {
        fee = oldFee;
      } else if (method === 'Delivery' && deliveryZone && deliveryZone !== OTHER_ZONE) {
        const zone = await findZone(deliveryZone);
        if (!zone) return deny('Please choose your service area from the list.', 400);
        fee = zone.fee;
      }

      const total = parseFloat((subtotal + fee).toFixed(2));
      const dp = Math.min(Math.max(parseFloat(orderUpdates.downpayment) || 0, 0), total);
      orderUpdates = {
        ...orderUpdates,
        fulfillment_type: method,
        delivery_fee: fee,
        total,
        downpayment: dp,
        balance: Math.max(0, parseFloat((total - dp).toFixed(2))),
        ...(method === 'Pickup' ? { address: '' } : {})
      };
    }

    // 2a. Customer's dessert picks for Bilao packages and whole/chopped for lechon belly (from the order link).
    // Desserts only for Bilao items that still need one, from the menu list; the cut only for belly items
    // without one. Both go on the item name, so they're applied together and saved once per item.
    if (isCustomerVerification) {
      const desserts = new Map<string, string>();
      for (const choice of Array.isArray(dessertChoices) ? dessertChoices : []) {
        const dessert = typeof choice?.dessert === 'string' ? choice.dessert.trim() : '';
        if (choice?.itemId == null) continue;
        if (!DESSERT_OPTIONS.includes(dessert)) {
          return new Response(JSON.stringify({ error: 'Please choose a dessert from the list.' }), { status: 400 });
        }
        desserts.set(String(choice.itemId), dessert);
      }
      for (const item of (oldOrder.order_items || []) as any[]) {
        const key = String(item.id);
        const dessert = needsDessertChoice(item.name, item.custom_inclusions) ? desserts.get(key) : undefined;
        const cut = needsBellyCut(item.name) ? bellyPicks.get(key) : undefined;
        if (!dessert && !cut) continue;
        let updated = { name: item.name as string, customInclusions: (item.custom_inclusions ?? []) as string[] };
        if (dessert) updated = applyDessertChoice(updated.name, updated.customInclusions, dessert);
        if (cut) updated = { ...updated, name: applyBellyCut(updated.name, cut) };
        const { error: choiceErr } = await supabase
          .from('order_items')
          .update({ name: updated.name, custom_inclusions: updated.customInclusions })
          .eq('id', item.id)
          .eq('order_id', id);
        if (choiceErr) {
          console.error('Item choice update error', choiceErr);
          return new Response(JSON.stringify({ error: choiceErr.message || choiceErr }), { status: 500 });
        }
      }
    }

    // 2-pre. Save the customer's added items (before the order, so a failure leaves the order untouched).
    if (added.items.length) {
      const { error: addErr } = await supabase.from('order_items').insert(added.items.map(it => ({
        order_id: id,
        name: it.name,
        quantity: it.quantity,
        price: it.price,
        total: it.total,
        custom_inclusions: it.customInclusions
      })));
      if (addErr) {
        console.error('Added items insert error', addErr);
        return new Response(JSON.stringify({ error: 'Could not add your extra items. Please try again.' }), { status: 500 });
      }
    }

    // 2. Perform updates
    if (orderUpdates) {
      const { error: orderErr } = await supabase.from('orders').update(orderUpdates).eq('id', id);
      if (orderErr) {
        console.error('Order update error', orderErr);
        return new Response(JSON.stringify({ error: orderErr.message || orderErr }), { status: 500 });
      }
    }

    if (Array.isArray(items)) {
      const { error: deleteErr } = await supabase.from('order_items').delete().eq('order_id', id);
      if (deleteErr) {
        console.error('Order items delete error', deleteErr);
        return new Response(JSON.stringify({ error: deleteErr.message || deleteErr }), { status: 500 });
      }

      if (items.length > 0) {
        const { error: itemsErr } = await supabase.from('order_items').insert(
          items.map((it: any) => ({
            order_id: id,
            name: it.name,
            quantity: it.quantity,
            price: it.price,
            total: it.total,
            custom_inclusions: it.customInclusions ?? it.custom_inclusions ?? []
          }))
        );
        if (itemsErr) {
          console.error('Order items insert error', itemsErr);
          return new Response(JSON.stringify({ error: itemsErr.message || itemsErr }), { status: 500 });
        }
      }
    }

    // The customer submitted: their saved draft (order link progress) is no longer needed.
    if (isCustomerVerification) await deleteDraft(id).catch(() => {});

    await syncOrderToGoogle(supabase, id); // live family calendar (also removes it when cancelled); never throws

    // 3. Trigger notification
    if (isCustomerVerification) {
      // Flow 3a: customer submitted their details
      const { data: orderData, error: fetchErr } = await supabase
        .from('orders')
        .select('*, order_items(*)')
        .eq('id', id)
        .single();

      if (!fetchErr && orderData) {
        // Usually no Telegram here: the confirmation slip goes out with the customer's payment
        // screenshot (src/pages/api/payment-proof.ts), so the shop gets one alert per order.
        // Orders with the downpayment turned off (suki / arranged) send it now, as a screenshot may never come.
        if (orderData.downpayment_required === false) {
          await sendTelegramMessage(confirmationSlip(orderData, null)); // also counts as a change for the daily reminder
        } else {
          // The submit still counts as a change for the 2 AM daily reminder.
          await markOrdersChanged(supabase).catch((e: unknown) => console.error('markOrdersChanged failed:', e));
        }

        // Customer's email (if they gave one): confirmation + receipt link. Never blocks the submit.
        if (orderData.email) {
          const outcome = await sendOrderEmail(supabase, orderData, 'confirmation').catch(e => { console.error('Confirmation email error:', e); return 'failed'; });
          console.log(`Confirmation email for ${id}: ${outcome}`);
        }
      }
    } else {
      // Flow 3b: Admin manual update comparison and notification.
      // Skip while the order is still awaiting customer details — the customer's
      // form submission sends the confirmation slip; only edits after that notify.
      const isPendingCustomer = !oldOrder.customer ||
        oldOrder.customer.trim() === 'Pending Customer Details' ||
        oldOrder.customer.trim() === '' ||
        !oldOrder.delivery_date_time;
      if (isPendingCustomer) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }

      const { data: newOrder, error: newFetchErr } = await supabase
        .from('orders')
        .select('*, order_items(*)')
        .eq('id', id)
        .single();

      if (!newFetchErr && newOrder) {
        // Just cancelled: tell the customer by email (if they gave one).
        if (oldOrder.status !== 'Cancelled' && newOrder.status === 'Cancelled' && newOrder.email) {
          const outcome = await sendOrderEmail(supabase, newOrder, 'cancelled').catch(e => { console.error('Cancelled email error:', e); return 'failed'; });
          console.log(`Cancelled email for ${id}: ${outcome}`);
        }

        const changes: string[] = [];

        const diffStatus = getDiffText(oldOrder.status, newOrder.status, 'Status');
        if (diffStatus) changes.push(diffStatus);

        const diffCustomer = getDiffText(oldOrder.customer, newOrder.customer, 'Customer Name');
        if (diffCustomer) changes.push(diffCustomer);

        const diffFacebook = getDiffText(oldOrder.facebook_name, newOrder.facebook_name, 'Facebook Name');
        if (diffFacebook) changes.push(diffFacebook);

        const diffContact = getDiffText(oldOrder.contact, newOrder.contact, 'Contact Number');
        if (diffContact) changes.push(diffContact);

        const diffAddress = getDiffText(oldOrder.address, newOrder.address, 'Address');
        if (diffAddress) changes.push(diffAddress);

        const diffFulfillment = getDiffText(oldOrder.fulfillment_type, newOrder.fulfillment_type, 'Fulfillment Type');
        if (diffFulfillment) changes.push(diffFulfillment);

        const diffDeliveryDateTime = getDiffText(oldOrder.delivery_date_time, newOrder.delivery_date_time, 'Delivery Date/Time', formatDateTime12h);
        if (diffDeliveryDateTime) changes.push(diffDeliveryDateTime);

        const diffTotal = getDiffText(oldOrder.total, newOrder.total, 'Total Amount', formatCurrency);
        if (diffTotal) changes.push(diffTotal);

        const diffDownpayment = getDiffText(oldOrder.downpayment, newOrder.downpayment, 'Downpayment', formatCurrency);
        if (diffDownpayment) changes.push(diffDownpayment);

        const diffBalance = getDiffText(oldOrder.balance, newOrder.balance, 'Balance', formatCurrency);
        if (diffBalance) changes.push(diffBalance);

        const diffDeliveryFee = getDiffText(oldOrder.delivery_fee, newOrder.delivery_fee, 'Delivery Fee', formatCurrency);
        if (diffDeliveryFee) changes.push(diffDeliveryFee);

        const diffNote = getDiffText(oldOrder.note, newOrder.note, 'Owner Note');
        if (diffNote) changes.push(diffNote);

        const diffCustomerNote = getDiffText(escapeHtml(oldOrder.customer_note), escapeHtml(newOrder.customer_note), 'Customer Note');
        if (diffCustomerNote) changes.push(diffCustomerNote);

        let itemsChanged = false;
        if (Array.isArray(items)) {
          const oldItems = oldOrder.order_items || [];
          const newItems = newOrder.order_items || [];
          if (oldItems.length !== newItems.length) {
            itemsChanged = true;
          } else {
            for (const oIt of oldItems) {
              const nIt = newItems.find((n: any) => n.name === oIt.name);
              if (!nIt || nIt.quantity !== oIt.quantity || parseFloat(nIt.price) !== parseFloat(oIt.price)) {
                itemsChanged = true;
                break;
              }
              const oInc = oIt.custom_inclusions ?? [];
              const nInc = nIt.custom_inclusions ?? nIt.customInclusions ?? [];
              if (JSON.stringify(oInc) !== JSON.stringify(nInc)) {
                itemsChanged = true;
                break;
              }
            }
          }
        }
        if (itemsChanged) {
          changes.push(`• <b>Order Items:</b> Updated (see below)`);
        }

        if (changes.length > 0) {
          const idNumber = newOrder.id.replace('ORD-', '');
          const isCancelled = newOrder.status === 'Cancelled';
          const title = isCancelled ? `❌ <b>ORDER CANCELLED</b>` : `🔄 <b>ORDER UPDATED</b>`;

          const itemsText = (newOrder.order_items || []).map((it: any) => {
            let text = `<b>${it.quantity}x ${escapeHtml(it.name)}</b>`;
            const inclusions = getInclusionsForTelegram(it.name, it.custom_inclusions ?? it.customInclusions);
            if (inclusions.length > 0) {
              text += `\n  (Inclusions:\n` + inclusions.map((inc: any) => `   - ${escapeHtml(inc)}`).join('\n') + `)`;
            }
            return text;
          }).join('\n');

          const formattedDateTime = formatDateTime12h(newOrder.delivery_date_time);
          const deliveryFee = parseFloat(newOrder.delivery_fee ?? 0);
          const total = parseFloat(newOrder.total ?? 0);
          const downpayment = parseFloat(newOrder.downpayment ?? 0);
          const balance = parseFloat(newOrder.balance ?? 0);
          const subtotal = total - deliveryFee;

          const formattedSubtotal = subtotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          const formattedDeliveryFee = deliveryFee.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          const formattedTotal = total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          const formattedDownpayment = downpayment.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          const formattedBalance = balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

          const fbName = newOrder.facebook_name;
          const fbSuffix = fbName ? ` (FB: <b>${escapeHtml(fbName)}</b>)` : '';

          const message = `${title}\n\n` +
            `🎟️ Order ID: <b>${idNumber}</b>\n\n` +
            `🛠️ <b>Changes:</b>\n` +
            `${changes.join('\n')}\n\n` +
            `📋 <b>C U R R E N T   S U M M A R Y</b>\n\n` +
            `👤 Name: <b>${escapeHtml(newOrder.customer || '')}</b>${fbSuffix}\n` +
            `📦 Fulfillment: <b>${escapeHtml(newOrder.fulfillment_type || 'Delivery')}</b>\n` +
            `📍 Exact Address: ${escapeHtml(newOrder.address || '')}\n` +
            `📞 Contact Number of the Receiver/s: ${escapeHtml(newOrder.contact || '')}\n` +
            `⏰ Time & Date: <b>${escapeHtml(formattedDateTime)}</b>\n` +
            customerNoteBlock(newOrder.customer_note) +
            `🛒 List of Order/s:\n` +
            `${itemsText || 'No items'}\n\n` +
            `💰 Subtotal: <b>₱${formattedSubtotal}</b>\n` +
            `🛵 Delivery/Meetup Fee: <b>₱${formattedDeliveryFee}</b>\n` +
            `💵 TOTAL: <b>₱${formattedTotal}</b>\n` +
            `💳 DOWNPAYMENT: <b>₱${formattedDownpayment}</b>\n` +
            `⚖️ BALANCE: <b>₱${formattedBalance}${newOrder.status === 'Completed' ? ' (Settled)' : ''}</b>`;

          await sendTelegramMessage(message);
        }
      }
    }

    // The submitting browser keeps access to the details it just sent (see getOrderKey).
    return new Response(JSON.stringify(isCustomerVerification ? { ok: true, key: getOrderKey(id) } : { ok: true }), { status: 200 });
  } catch (err: any) {
    console.error('update-order API error', err);
    return new Response(JSON.stringify({ error: err.message || String(err) }), { status: 500 });
  }
};
