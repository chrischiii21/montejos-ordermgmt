// The e-receipt. One design for every place it shows:
//   - the order link after submitting (src/pages/order.astro, in the browser)
//   - the receipt page /receipt?id=…&k=… (src/pages/receipt.astro, on the server), which keeps
//     working after the order is Completed or Cancelled, so the emails can link to it
//   - the dashboard's Download Receipt (src/pages/index.astro)
// Styles: src/styles/receipt.css. Narrow screens get a stacked layout; downloadReceiptImage
// always renders the full 800px layout so the saved image looks the same from any device.

import { isManualDay } from './manual-days.ts';
import { deliveryFeePending } from './service-areas';
import { getInclusionsForForm, resolveChosenDessert } from './menu';

export interface ReceiptItem {
	name: string;
	quantity: number;
	total: number;
	price?: number;
	customInclusions?: string[] | null;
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

const SHOP = "Montejo's Lechon &amp; Food Trays";
const SHOP_LINE = 'Poblacion, Argao, Cebu • Cel. No. 0976 261 6583 · 0976 072 1404';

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

/** "ORD-10078" ordered on 2026-11-27 → "20261127-10078". */
export function receiptNumber(order: Pick<ReceiptOrder, 'id' | 'date'>): string {
	const no = String(order.id).replace('ORD-', '');
	const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(order.date ?? ''));
	return m ? `${m[1]}${m[2]}${m[3]}-${no}` : no;
}

/**
 * The status the receipt shows. The dashboard only moves an order to Completed when someone
 * opens it after the order's time, so an order whose date & time has passed counts as Completed
 * here too (same rule as the dashboard and the thank-you email).
 */
export function receiptStatus(order: Pick<ReceiptOrder, 'status' | 'deliveryDateTime'>, now = Date.now()): string {
	const status = order.status || 'Pending';
	if (status === 'Completed' || status === 'Cancelled' || isManualDay(order.deliveryDateTime)) return status;
	const when = wallClock(order.deliveryDateTime);
	const phtNow = now + 8 * 3600 * 1000; // compare as Philippine wall-clock time
	return when && phtNow >= when.getTime() ? 'Completed' : status;
}

function inclusionsFor(it: ReceiptItem): string[] {
	if (it.customInclusions && it.customInclusions.length) return resolveChosenDessert(it.name, it.customInclusions);
	return getInclusionsForForm(it.name) || [];
}

export function receiptHtml(order: ReceiptOrder, now = Date.now()): string {
	const method = order.fulfillmentType || 'Delivery';
	const fee = order.deliveryFee || 0;
	const status = receiptStatus(order, now);
	const completed = status === 'Completed';
	const cancelled = status === 'Cancelled';
	// Area not on the delivery list: no balance until the shop sets the fee.
	const feePending = deliveryFeePending(order);
	const settled = !cancelled && (completed || (!feePending && order.total > 0 && order.downpayment >= order.total));
	const amountPaid = settled ? order.total : order.downpayment;
	const balanceDue = settled ? 0 : order.balance;

	let badge: { text: string; cls: string; note: string };
	if (cancelled) {
		badge = { text: 'Cancelled', cls: 'is-cancelled', note: 'This order was cancelled. Message our Facebook page if you have questions.' };
	} else if (settled) {
		badge = { text: 'Paid', cls: 'is-paid', note: completed ? 'Order completed and fully paid. Thank you!' : 'Order fully paid. Thank you!' };
	} else {
		badge = {
			text: 'Balance due',
			cls: 'is-due',
			note: `To confirm your slot, send your downpayment and a screenshot of this receipt to our Facebook page. The remaining balance is paid upon ${method === 'Pickup' ? 'pickup' : method === 'Meetup' ? 'meetup' : 'delivery'}.`
		};
	}

	const dateLabel = method === 'Pickup' ? 'Pickup Date' : method === 'Meetup' ? 'Meetup Date' : 'Delivery Date';
	const addressLine = method === 'Pickup'
		? ''
		: `<p class="rc-address">${esc(order.address || '-')}</p>`;

	const itemsHtml = order.items.map(it => {
		const incl = inclusionsFor(it);
		const price = it.price ?? (it.quantity ? it.total / it.quantity : it.total);
		return `
					<tr>
						<td class="rc-col-desc">
							<div class="rc-item-name">${esc(it.name)}</div>
							${incl.length ? `<div class="rc-incl"><strong>Inclusions:</strong> ${esc(incl.join(', '))}</div>` : ''}
							<div class="rc-item-mobile">${esc(it.quantity)} × ${peso(price)}</div>
						</td>
						<td class="rc-num rc-col-qty">${esc(it.quantity)}</td>
						<td class="rc-num rc-col-price">${peso(price)}</td>
						<td class="rc-num rc-col-total">${peso(it.total)}</td>
					</tr>`;
	}).join('');

	return `
		<div class="receipt-card" id="receipt-card-element">
			<div class="rc">
				<header class="rc-header">
					<div>
						<h2 class="rc-title">${SHOP}</h2>
						<p class="rc-sub">${esc(SHOP_LINE)}</p>
					</div>
					<div class="rc-meta">
						<div class="rc-label">Receipt No.</div>
						<div class="rc-meta-value">${esc(receiptNumber(order))}</div>
						<div class="rc-label">Issued</div>
						<div class="rc-meta-date">${esc(formatReceiptDateTime(order.date))}</div>
					</div>
				</header>

				<div class="rc-details">
					<section>
						<h3 class="rc-label rc-section-title">Billed To</h3>
						<div class="rc-text">
							<p>${esc(order.customer || 'Guest')}</p>
							${addressLine}
							<p>${esc(order.contact || '-')}</p>
						</div>
					</section>
					<section>
						<h3 class="rc-label rc-section-title">Order Details</h3>
						<div class="rc-text">
							<p><strong>Fulfillment:</strong> ${esc(method)}</p>
							<p><strong>${dateLabel}:</strong> ${esc(formatReceiptDateTime(order.deliveryDateTime))}</p>
							${method === 'Pickup' ? '<p><strong>Pickup at:</strong> Poblacion, Argao, Cebu</p>' : ''}
							<p><strong>Status:</strong> ${esc(status)}</p>
						</div>
					</section>
				</div>

				<table class="rc-items">
					<thead>
						<tr>
							<th class="rc-col-desc">Item Description</th>
							<th class="rc-num rc-col-qty">Qty</th>
							<th class="rc-num rc-col-price">Price</th>
							<th class="rc-num rc-col-total">Total</th>
						</tr>
					</thead>
					<tbody>${itemsHtml}
					</tbody>
				</table>

				<div class="rc-summary">
					<div class="rc-payment">
						<h4 class="rc-label rc-section-title-plain">Payment Summary</h4>
						<div class="rc-field"><span class="rc-field-label">${settled ? 'Amount Paid' : 'Downpayment'}:</span><span>${peso(amountPaid)}</span></div>
						<div class="rc-field"><span class="rc-field-label">Balance:</span><span class="${balanceDue > 0 && !feePending ? 'rc-due' : ''}">${feePending && !settled ? 'To be determined' : peso(balanceDue)}</span></div>
						<div class="rc-badge ${badge.cls}">${esc(badge.text)}</div>
						<p class="rc-note">${esc(badge.note)}</p>
					</div>
					<div class="rc-totals">
						<div class="rc-row"><span>Subtotal:</span><span>${peso(order.total - fee)}</span></div>
						${feePending
							? `<div class="rc-row"><span>Delivery Fee:</span><span>To be determined</span></div>`
							: fee ? `<div class="rc-row"><span>${method === 'Meetup' ? 'Meetup Fee' : 'Delivery Fee'}:</span><span>${peso(fee)}</span></div>` : ''}
						<div class="rc-row rc-grand"><span>Total Amount:</span><span class="rc-grand-val">${peso(order.total)}${feePending ? ' + fee' : ''}</span></div>
					</div>
				</div>

				<footer class="rc-footer">
					<div class="rc-footer-left">
						<p>For inquiries, please contact the numbers above.</p>
						<p>Thank you for choosing Montejo's!</p>
					</div>
					<div class="rc-footer-right">
						<div class="rc-label">Authorized by</div>
						<div class="rc-auth">${SHOP}</div>
					</div>
				</footer>
				<p class="rc-system">This is a system-generated e-receipt. No physical signature is required.</p>
			</div>
		</div>`;
}

/**
 * Browser only: save the receipt card as a PNG, always in the full-width layout.
 * Needs html2canvas loaded from the CDN on the page.
 */
export async function downloadReceiptImage(card: HTMLElement, fileName: string): Promise<void> {
	// @ts-ignore loaded from the CDN
	const h2c = (window as any).html2canvas;
	if (typeof h2c !== 'function') throw new Error('html2canvas not loaded');
	const holder = document.createElement('div');
	holder.style.cssText = 'position:absolute;left:-10000px;top:0;width:800px;';
	const clone = card.cloneNode(true) as HTMLElement;
	clone.removeAttribute('id');
	clone.classList.add('receipt-card--export');
	holder.appendChild(clone);
	document.body.appendChild(holder);
	try {
		const canvas: HTMLCanvasElement = await h2c(clone, { scale: 2, backgroundColor: '#ffffff', useCORS: true });
		const blob: Blob | null = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
		if (!blob) throw new Error('Could not create the image');
		const url = URL.createObjectURL(blob);
		const link = document.createElement('a');
		link.download = fileName;
		link.href = url;
		document.body.appendChild(link);
		link.click();
		link.remove();
		URL.revokeObjectURL(url);
	} finally {
		holder.remove();
	}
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
			price: parseFloat(it.price) || 0,
			total: parseFloat(it.total) || 0,
			customInclusions: it.custom_inclusions ?? null
		})),
		total: parseFloat(row.total) || 0,
		downpayment: parseFloat(row.downpayment) || 0,
		balance: parseFloat(row.balance) || 0,
		deliveryFee: parseFloat(row.delivery_fee ?? 0) || 0,
		status: row.status
	};
}
