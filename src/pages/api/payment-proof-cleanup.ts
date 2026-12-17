import type { APIRoute } from 'astro';
import { createHash, timingSafeEqual } from 'node:crypto';
import { serviceClient } from '../../lib/family-link';
import { cleanupOldProofs, RETENTION_DAYS } from '../../lib/payment-proof';

// Vercel cron (vercel.json): 19:00 UTC = 3:00 AM Philippine time.
// Deletes payment screenshots RETENTION_DAYS after the order's date (src/lib/payment-proof.ts),
// so the payment-proofs bucket only ever holds about a month of orders.
export const GET: APIRoute = async ({ request }) => {
	const secret = process.env.CRON_SECRET || import.meta.env.CRON_SECRET;
	if (secret && !sameSecret(request.headers.get('authorization') || '', `Bearer ${secret}`)) {
		return json({ error: 'Unauthorized' }, 401);
	}
	const db = serviceClient();
	if (!db) return json({ error: 'Missing Supabase service env vars' }, 500);
	try {
		const result = await cleanupOldProofs(db);
		console.log('[payment-proof-cleanup]', { retentionDays: RETENTION_DAYS, ...result });
		return json({ ok: true, retentionDays: RETENTION_DAYS, ...result });
	} catch (err) {
		console.error('[payment-proof-cleanup] failed:', err);
		return json({ error: err instanceof Error ? err.message : String(err) }, 500);
	}
};

/** Constant-time compare (hashing first makes the lengths equal). */
function sameSecret(a: string, b: string): boolean {
	const h = (s: string) => createHash('sha256').update(s).digest();
	return timingSafeEqual(h(a), h(b));
}

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
