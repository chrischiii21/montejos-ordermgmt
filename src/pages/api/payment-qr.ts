import type { APIRoute } from 'astro';
import { serviceClient } from '../../lib/family-link';
import { getPaymentMethods, isMethod, QR_BUCKET } from '../../lib/payment-methods';
import { detectImageType } from '../../lib/payment-proof';

// GET ?m=gcash|maribank[&download=1] → the shop's QR image for that account (public: it is shown
// to customers on the order page). The bucket is private; this route is the only way in.
// URLs carry a version (?v=…) that changes with each upload, so the image can be cached.
export const GET: APIRoute = async ({ url }) => {
	const m = url.searchParams.get('m');
	if (!isMethod(m)) return new Response('Not found', { status: 404 });
	const { methods } = await getPaymentMethods();
	const path = methods[m].qr;
	const db = serviceClient();
	if (!path || !db) return new Response('Not found', { status: 404 });

	const { data, error } = await db.storage.from(QR_BUCKET).download(path);
	if (error || !data) return new Response('Not found', { status: 404 });
	const bytes = new Uint8Array(await data.arrayBuffer());
	const type = detectImageType(bytes);
	if (!type) return new Response('Not found', { status: 404 });

	const headers: Record<string, string> = {
		'Content-Type': type.mime,
		'Cache-Control': 'public, max-age=3600',
		'X-Content-Type-Options': 'nosniff'
	};
	if (url.searchParams.get('download')) {
		headers['Content-Disposition'] = `attachment; filename="montejos-${m}-qr.${type.ext}"`;
	}
	return new Response(bytes, { headers });
};
