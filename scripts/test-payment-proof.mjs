// Checks the payment proof rules: image detection, amount limits, and which screenshots the
// daily cleanup deletes. No network: Supabase is faked. Run: node scripts/test-payment-proof.mjs
import assert from 'node:assert/strict';
import { detectImageType, cleanAmount, cleanupOldProofs, RETENTION_DAYS } from '../src/lib/payment-proof.ts';
import { slipCaption } from '../src/lib/order-slip.ts';

// Image type comes from the bytes, not the file name.
assert.equal(detectImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))?.mime, 'image/jpeg');
assert.equal(detectImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))?.mime, 'image/png');
assert.equal(detectImageType(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))?.mime, 'image/webp');
assert.equal(detectImageType(new TextEncoder().encode('<svg onload=alert(1)>')), null, 'SVG/HTML rejected');
assert.equal(detectImageType(new TextEncoder().encode('%PDF-1.7')), null, 'PDF rejected');

// Amounts: positive, rounded to centavos, never above the order total.
assert.equal(cleanAmount('2000', 4000), 2000);
assert.equal(cleanAmount('₱2,000.50', 4000), 2000.5);
assert.equal(cleanAmount(1999.999, 4000), 2000);
assert.equal(cleanAmount('4000', 4000), 4000, 'full payment allowed');
assert.equal(cleanAmount('4000.01', 4000), null, 'above total');
assert.equal(cleanAmount('0', 4000), null);
assert.equal(cleanAmount('-5', 4000), null);
assert.equal(cleanAmount('abc', 4000), null);
assert.equal(cleanAmount('', 4000), null);
assert.equal(cleanAmount('500', 0), 500, 'no total yet → any positive amount');

// Cleanup: fake Supabase that records what gets removed.
const NOW = Date.parse('2026-12-17T12:00:00+08:00');
const day = 864e5;
const phDate = ms => new Date(ms + 8 * 36e5).toISOString().slice(0, 16).replace('T', ' '); // 'YYYY-MM-DD HH:mm' PH time
const rows = [
	{ id: 'OLD', status: 'Completed', delivery_date_time: phDate(NOW - (RETENTION_DAYS + 1) * day), payment_proof_path: 'OLD/a.jpg', payment_proof_at: new Date(NOW - 40 * day).toISOString() },
	{ id: 'RECENT', status: 'Completed', delivery_date_time: phDate(NOW - 5 * day), payment_proof_path: 'RECENT/b.jpg', payment_proof_at: new Date(NOW - 10 * day).toISOString() },
	{ id: 'UPCOMING', status: 'Pending', delivery_date_time: phDate(NOW + 20 * day), payment_proof_path: 'UPCOMING/c.jpg', payment_proof_at: new Date(NOW - 50 * day).toISOString() },
	{ id: 'CANCELLED-OLD', status: 'Cancelled', delivery_date_time: phDate(NOW + 60 * day), payment_proof_path: 'CO/d.jpg', payment_proof_at: new Date(NOW - 31 * day).toISOString() },
	{ id: 'CANCELLED-NEW', status: 'Cancelled', delivery_date_time: phDate(NOW + 60 * day), payment_proof_path: 'CN/e.jpg', payment_proof_at: new Date(NOW - 3 * day).toISOString() },
];
const removed = [];
const cleared = [];
const fakeDb = {
	from: () => {
		const q = {
			select: () => q, not: () => q,
			update: () => ({ in: async (_col, ids) => { cleared.push(...ids); return { error: null }; } }),
			then: resolve => resolve({ data: rows, error: null })
		};
		return q;
	},
	storage: { from: () => ({ remove: async paths => { removed.push(...paths); return { error: null }; } }) }
};

const result = await cleanupOldProofs(fakeDb, NOW);
assert.deepEqual(result, { checked: 5, removed: 2 });
assert.deepEqual(removed.sort(), ['CO/d.jpg', 'OLD/a.jpg']);
assert.deepEqual(cleared.sort(), ['CANCELLED-OLD', 'OLD']);

// Slip as the screenshot's caption: within Telegram's 1024 visible characters, shortened only when needed.
const visible = h => h.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt);/g, '_').length;
const base = { id: 'ORD-1', customer: 'Ana', contact: '09171234567', fulfillment_type: 'Pickup', address: '', delivery_date_time: '2026-12-20 10:00', total: 3100, delivery_fee: 0, downpayment: 1550, customer_note: '' };
const small = slipCaption({ ...base, order_items: [{ quantity: 1, name: 'P1 Package (Bilao) [Dessert: Fruit Macaroni Salad]', custom_inclusions: [] }] }, 1550);
assert.ok(small && visible(small) <= 1024 && small.includes('Inclusions'), 'small order: full slip with inclusions');
const big = slipCaption({ ...base, order_items: ['Set A Lechon Package', 'Set B Lechon Package', 'Lechon Belly'].map(name => ({ quantity: 1, name, custom_inclusions: [] })) }, 1550);
assert.ok(big && visible(big) <= 1024 && !big.includes('Inclusions'), 'big packages: inclusions dropped to fit');
const many = slipCaption({ ...base, customer_note: 'x'.repeat(300), order_items: Array.from({ length: 30 }, (_, i) => ({ quantity: 1, name: `Tray ${i}`, custom_inclusions: [] })) }, 1550);
assert.ok(many && visible(many) <= 1024 && /and \d+ more items/.test(many), 'many items: list shortened');
assert.ok(many.includes('SENT BY CUSTOMER'), 'amounts always kept');

console.log('payment proof checks passed');
