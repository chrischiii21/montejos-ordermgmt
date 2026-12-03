// The customer's e-receipt card. One design for every place it shows:
//   - the order link after submitting (src/pages/order.astro, in the browser)
//   - the receipt page /receipt?id=…&t=… (src/pages/receipt.astro, on the server), which keeps
//     working after the order is Completed or Cancelled, for the emails and Messenger.
// Styles: src/styles/receipt.css

import { deliveryFeePending } from './service-areas';

export interface ReceiptItem {
	name: string;
	quantity: number;
	total: number;
}

export interface ReceiptOrder {
	id: string;
	date: string;
	customer: string;
	contact: string;
	address: string;
	deliveryDateTime: string;
	fulfillmentType?: string;
	items: ReceiptItem[];
	total: number;
	downpayment: number;
	balance: number;
	deliveryFee?: number;
	status?: string;
}

function esc(value: unknown): string {
	return String(value ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

const peso = (n: number) => `₱${(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Order dates are stored as Philippine local time without a timezone ("2026-12-05 15:00").
// Read and print them as written, so the result is the same on a phone and on the server.
function wallClock(value: string): Date | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(String(value ?? ''));
	if (!m) return null;
	return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0)));
}

export function formatReceiptDate(value: string): string {
	const d = wallClock(value);
	return d ? d.toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' }) : value || '-';
}

export function formatReceiptDateTime(value: string): string {
	const d = wallClock(value);
	if (!d) return 'Not set';
	return d.toLocaleString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
}

export function receiptHtml(order: ReceiptOrder): string {
	const method = order.fulfillmentType || 'Delivery';
	const fee = order.deliveryFee || 0;
	const completed = order.status === 'Completed';
	const cancelled = order.status === 'Cancelled';
	// Area not on the delivery list: no balance until the shop sets the fee.
	const feePending = deliveryFeePending(order);

	const itemsHtml = order.items.map(it => `
			<div class="receipt-item-row">
				<span>${esc(it.quantity)}x ${esc(it.name)}</span>
				<span>${peso(it.total)}</span>
			</div>
		`).join('');

	const stamp = completed
		? `<div class="receipt-stamp is-paid">COMPLETED</div>`
		: cancelled
			? `<div class="receipt-stamp is-cancelled">CANCELLED</div>`
			: '';

	const footer = completed
		? `<div>Your order has been completed. We hope you enjoyed it!</div>`
		: cancelled
			? `<div>This order was cancelled. Message our Facebook page if you have questions.</div>`
			: `<div>Please send a screenshot of this receipt and proof of downpayment to confirm your slot.</div>`;

	return `
			<div class="receipt-card" id="receipt-card-element">
				${stamp}
				<div class="receipt-card-header">
					<img src="/logo.jpg" alt="Logo" class="receipt-card-logo" />
					<div class="receipt-card-title">MONTEJO'S LECHON</div>
					<div class="receipt-card-subtitle">&amp; FOOD TRAYS - ARGAO</div>
					<div class="receipt-card-subtitle" style="font-size: 0.65rem; margin-top: 2px;">Poblacion, Argao, Cebu | 0976 072 1404</div>
				</div>

				<div class="receipt-info-row">
					<span>Order ID:</span>
					<strong>${esc(order.id)}</strong>
				</div>
				<div class="receipt-info-row">
					<span>Order Date:</span>
					<span>${esc(formatReceiptDate(order.date))}</span>
				</div>
				<div class="receipt-info-row">
					<span>Customer Name:</span>
					<strong>${esc(order.customer || 'Guest')}</strong>
				</div>
				<div class="receipt-info-row">
					<span>Contact No:</span>
					<span>${esc(order.contact || '-')}</span>
				</div>
				<div class="receipt-info-row">
					<span>Fulfillment:</span>
					<strong>${esc(method)}</strong>
				</div>
				${method !== 'Pickup' ? `
					<div class="receipt-info-row" style="text-align: left; display: block;">
						<span style="display: block;">${method === 'Meetup' ? 'Meetup Place' : 'Delivery Address'}:</span>
						<strong style="font-size: 0.75rem; white-space: pre-wrap; display: block; margin-top: 2px;">${esc(order.address || '-')}</strong>
					</div>
				` : ''}
				<div class="receipt-info-row">
					<span>Fulfillment Date:</span>
					<strong>${esc(formatReceiptDateTime(order.deliveryDateTime))}</strong>
				</div>

				<div class="receipt-divider"></div>

				<div style="font-weight: bold; font-size: 0.8rem; margin-bottom: 8px; text-transform: uppercase; letter-spacing: 0.05em; text-align: left;">Items Ordered</div>
				${itemsHtml}

				<div class="receipt-divider"></div>

				<div class="receipt-totals">
					<div class="receipt-total-row">
						<span>Subtotal:</span>
						<span>${peso(order.total - fee)}</span>
					</div>
					${feePending ? `
						<div class="receipt-total-row">
							<span>Delivery Fee:</span>
							<span>To be determined</span>
						</div>
					` : fee ? `
						<div class="receipt-total-row">
							<span>Delivery/Meetup Fee:</span>
							<span>${peso(fee)}</span>
						</div>
					` : ''}
					<div class="receipt-total-row" style="font-weight: bold;">
						<span>Total Bill:</span>
						<span>${peso(order.total)}${feePending ? ' + delivery fee' : ''}</span>
					</div>
					<div class="receipt-total-row" style="color: #d6361f !important; font-weight: bold;">
						<span>Downpayment${completed ? '' : ' Selected'}:</span>
						<span>${peso(order.downpayment)}</span>
					</div>
					<div class="receipt-total-row grand-total">
						<span>${completed ? 'Balance:' : 'Remaining Balance:'}</span>
						<span>${feePending ? 'To be determined' : peso(order.balance) + (completed ? ' (Settled)' : '')}</span>
					</div>
				</div>

				<div class="receipt-footer">
					<div style="font-weight: bold; margin-bottom: 4px;">THANK YOU FOR YOUR PATRONAGE!</div>
					${footer}
				</div>
			</div>
		`;
}

/** Map a Supabase `orders` row (with `order_items`) to the receipt shape. */
export function receiptOrderFromRow(row: any): ReceiptOrder {
	return {
		id: row.id,
		date: row.date ?? '',
		customer: row.customer ?? '',
		contact: row.contact ?? '',
		address: row.address ?? '',
		deliveryDateTime: row.delivery_date_time ?? '',
		fulfillmentType: row.fulfillment_type ?? undefined,
		items: (row.order_items ?? []).map((it: any) => ({
			name: it.name,
			quantity: it.quantity,
			total: parseFloat(it.total) || 0
		})),
		total: parseFloat(row.total) || 0,
		downpayment: parseFloat(row.downpayment) || 0,
		balance: parseFloat(row.balance) || 0,
		deliveryFee: parseFloat(row.delivery_fee ?? 0) || 0,
		status: row.status
	};
}
