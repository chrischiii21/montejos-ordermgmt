import type { APIRoute } from 'astro';
import { isDashboardSession } from '../../lib/family-link';
import {
	getPaymentMethods, savePaymentDetails, saveQr, removeQr, publicMethods, isMethod, MAX_QR_BYTES
} from '../../lib/payment-methods';

// The shop's payment accounts (src/lib/payment-methods.ts).
//   GET                                   public: names, numbers, QR URLs (order page, dashboard)
//   PUT    { maribank:{name,num}, gcash:{name,num} }   dashboard: save names and numbers
//   POST   multipart { method, file }     dashboard: upload / replace a QR code
//   DELETE { method }                     dashboard: remove a QR code

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

async function current(extra: Record<string, unknown> = {}) {
	const { methods, saved } = await getPaymentMethods();
	return json({ methods: publicMethods(methods), saved, ...extra });
}

const isAdmin = (cookies: Parameters<APIRoute>[0]['cookies']) => isDashboardSession(cookies.get('dashboard_token')?.value);

export const GET: APIRoute = async () => current();

export const PUT: APIRoute = async ({ request, cookies }) => {
	if (!isAdmin(cookies)) return json({ error: 'Unauthorized' }, 401);
	const body = await request.json().catch(() => null);
	if (!body) return json({ error: 'Bad request' }, 400);
	try {
		await savePaymentDetails(body);
		return current();
	} catch (err) {
		return json({ error: err instanceof Error ? err.message : String(err) }, 500);
	}
};

export const POST: APIRoute = async ({ request, cookies }) => {
	if (!isAdmin(cookies)) return json({ error: 'Unauthorized' }, 401);
	if (Number(request.headers.get('content-length') || 0) > MAX_QR_BYTES + 64 * 1024) return json({ error: 'The QR picture is too large (max 2 MB).' }, 413);
	const form = await request.formData().catch(() => null);
	const method = form?.get('method');
	const file = form?.get('file');
	if (!isMethod(method) || !(file instanceof File) || file.size === 0) return json({ error: 'Choose a QR picture.' }, 400);
	const problem = await saveQr(method, new Uint8Array(await file.arrayBuffer()));
	if (problem) return json({ error: problem }, 400);
	return current();
};

export const DELETE: APIRoute = async ({ request, cookies }) => {
	if (!isAdmin(cookies)) return json({ error: 'Unauthorized' }, 401);
	const body = await request.json().catch(() => null);
	if (!isMethod(body?.method)) return json({ error: 'Bad request' }, 400);
	try {
		await removeQr(body.method);
		return current();
	} catch (err) {
		return json({ error: err instanceof Error ? err.message : String(err) }, 500);
	}
};
