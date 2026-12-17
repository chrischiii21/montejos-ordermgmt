// Payment proof: the customer's GCash/bank screenshot and the amount they say they sent.
//
//   upload     customer, from the order link          POST   /api/payment-proof (multipart)
//   view       dashboard, short-lived signed URL      GET    /api/payment-proof?id=…
//   confirm    dashboard: sets the downpayment        PUT    /api/payment-proof { id, amount }
//   reject     dashboard: "not received", clears it   DELETE /api/payment-proof { id }
//   cleanup    daily cron, deletes old screenshots     GET    /api/payment-proof-cleanup
//
// Screenshots live in the private `payment-proofs` bucket (scripts/add-payment-proof.sql), at
// most one per order (a re-upload replaces the old file). The cleanup cron deletes them
// RETENTION_DAYS after the order's date, so storage stays at roughly a month of orders.
import type { SupabaseClient } from '@supabase/supabase-js';

export const PROOF_BUCKET = 'payment-proofs';
export const MAX_PROOF_BYTES = 4 * 1024 * 1024; // also the bucket's limit; Vercel caps request bodies at 4.5 MB
export const RETENTION_DAYS = 30;
/** Seconds a customer must wait between uploads (stops Telegram spam from one link). */
export const REUPLOAD_COOLDOWN_S = 60;

/** Real image type from the file's first bytes (the browser's claimed type is not trusted). */
export function detectImageType(bytes: Uint8Array): { mime: string; ext: string } | null {
	if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
	if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { mime: 'image/png', ext: 'png' };
	if (bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') {
		return { mime: 'image/webp', ext: 'webp' };
	}
	return null;
}

/** Amount typed by the customer or the shop: a positive peso amount, at most the order total. */
export function cleanAmount(value: unknown, total: number): number | null {
	const n = typeof value === 'number' ? value : parseFloat(String(value ?? '').replace(/[₱,\s]/g, ''));
	if (!Number.isFinite(n) || n <= 0) return null;
	const rounded = Math.round(n * 100) / 100;
	if (total > 0 && rounded > total) return null;
	return rounded;
}

/** Order date in PH time (UTC+8), from 'YYYY-MM-DD HH:mm' or 'YYYY-MM-DDTHH:mm'. */
function orderTime(deliveryDateTime: string | null | undefined): number {
	if (!deliveryDateTime) return NaN;
	return new Date(deliveryDateTime.replace(' ', 'T') + '+08:00').getTime();
}

/** Removes one stored screenshot. Never throws: a leftover file is cleaned up by the cron. */
export async function removeProofFile(db: SupabaseClient, path: string | null | undefined): Promise<void> {
	if (!path) return;
	const { error } = await db.storage.from(PROOF_BUCKET).remove([path]);
	if (error) console.error(`[payment-proof] could not remove ${path}:`, error.message);
}

/**
 * Deletes screenshots whose order date is RETENTION_DAYS or more in the past, and those of
 * cancelled orders uploaded that long ago. Amount and dates stay on the order; only the file goes.
 */
export async function cleanupOldProofs(db: SupabaseClient, now = Date.now()): Promise<{ checked: number; removed: number }> {
	const { data, error } = await db
		.from('orders')
		.select('id, status, delivery_date_time, payment_proof_path, payment_proof_at')
		.not('payment_proof_path', 'is', null);
	if (error) throw new Error(error.message);

	const cutoff = now - RETENTION_DAYS * 864e5;
	const old = (data ?? []).filter((o: any) => {
		const when = orderTime(o.delivery_date_time);
		if (Number.isFinite(when) && when < cutoff) return true;
		const uploaded = Date.parse(o.payment_proof_at ?? '');
		return o.status === 'Cancelled' && Number.isFinite(uploaded) && uploaded < cutoff;
	});
	if (!old.length) return { checked: data?.length ?? 0, removed: 0 };

	const { error: rmErr } = await db.storage.from(PROOF_BUCKET).remove(old.map((o: any) => o.payment_proof_path));
	if (rmErr) throw new Error(rmErr.message);
	const { error: updErr } = await db.from('orders').update({ payment_proof_path: null }).in('id', old.map((o: any) => o.id));
	if (updErr) throw new Error(updErr.message);
	return { checked: data?.length ?? 0, removed: old.length };
}
