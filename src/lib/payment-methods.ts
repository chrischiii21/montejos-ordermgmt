// The shop's payment accounts (Maribank, GCash): names, numbers and QR codes, edited in
// Settings → Payment Info. Stored on the server, in the existing `app_settings` table
// (row key 'payment_methods'), never in the customer's link: a link can be edited, and a
// forwarded link with someone else's GCash number must not show up as the shop's.
// QR images live in the private `payment-qr` bucket (scripts/add-payment-proof.sql) and are
// served by GET /api/payment-qr.
import { randomUUID } from 'node:crypto';
import { serviceClient } from './family-link';
import { detectImageType } from './payment-proof';

export const QR_BUCKET = 'payment-qr';
export const MAX_QR_BYTES = 2 * 1024 * 1024;
export const METHODS = ['maribank', 'gcash'] as const;
export type Method = typeof METHODS[number];

export interface PaymentAccount { name: string; num: string; qr: string | null } // qr: storage path
export type PaymentMethods = Record<Method, PaymentAccount>;

const SETTING_KEY = 'payment_methods';
// Used until the shop saves its own in Settings (same as the details that were in the page before).
export const DEFAULT_METHODS: PaymentMethods = {
	maribank: { name: 'Christy Montejo', num: '11953471393', qr: null },
	gcash: { name: 'Christy Montejo', num: '09760721404', qr: null }
};

export const isMethod = (m: unknown): m is Method => typeof m === 'string' && (METHODS as readonly string[]).includes(m);

function cleanAccount(a: any, fallback: PaymentAccount): PaymentAccount {
	const name = typeof a?.name === 'string' ? a.name.trim().slice(0, 60) : fallback.name;
	const num = typeof a?.num === 'string' ? a.num.replace(/[^\d\s-]/g, '').trim().slice(0, 30) : fallback.num;
	const qr = typeof a?.qr === 'string' && a.qr ? a.qr : null;
	return { name: name || fallback.name, num: num || fallback.num, qr };
}

/** The saved accounts, or the defaults. `saved` is false until the shop saves them once. */
export async function getPaymentMethods(): Promise<{ methods: PaymentMethods; saved: boolean }> {
	const db = serviceClient();
	if (!db) return { methods: DEFAULT_METHODS, saved: false };
	const { data, error } = await db.from('app_settings').select('value').eq('key', SETTING_KEY).maybeSingle();
	if (error || !data?.value) return { methods: DEFAULT_METHODS, saved: false };
	try {
		const raw = JSON.parse(data.value);
		return {
			methods: { maribank: cleanAccount(raw?.maribank, DEFAULT_METHODS.maribank), gcash: cleanAccount(raw?.gcash, DEFAULT_METHODS.gcash) },
			saved: true
		};
	} catch {
		return { methods: DEFAULT_METHODS, saved: false };
	}
}

async function store(methods: PaymentMethods): Promise<void> {
	const db = serviceClient();
	if (!db) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not configured on the server.');
	const { error } = await db.from('app_settings')
		.upsert({ key: SETTING_KEY, value: JSON.stringify(methods), updated_at: new Date().toISOString() });
	if (error) {
		const missingTable = /app_settings/.test(error.message) && /(does not exist|schema cache)/i.test(error.message);
		throw new Error(missingTable
			? 'The app_settings table does not exist yet. Create it in Supabase first (see src/lib/family-link.ts).'
			: error.message);
	}
}

/** Saves names and numbers from Settings (QR codes are kept). */
export async function savePaymentDetails(input: any): Promise<PaymentMethods> {
	const { methods } = await getPaymentMethods();
	const next: PaymentMethods = {
		maribank: { ...cleanAccount({ ...input?.maribank, qr: null }, methods.maribank), qr: methods.maribank.qr },
		gcash: { ...cleanAccount({ ...input?.gcash, qr: null }, methods.gcash), qr: methods.gcash.qr }
	};
	await store(next);
	return next;
}

/** Replaces one account's QR image. Returns an error message for the shop, or null when saved. */
export async function saveQr(method: Method, bytes: Uint8Array): Promise<string | null> {
	const db = serviceClient();
	if (!db) return 'SUPABASE_SERVICE_ROLE_KEY is not configured on the server.';
	if (bytes.length > MAX_QR_BYTES) return 'The QR picture is too large (max 2 MB).';
	const type = detectImageType(bytes);
	if (!type) return 'Please upload the QR as a JPG, PNG or WebP picture.';

	const path = `${method}/${randomUUID()}.${type.ext}`;
	const { error: upErr } = await db.storage.from(QR_BUCKET).upload(path, bytes, { contentType: type.mime, upsert: false });
	if (upErr) return /bucket not found/i.test(upErr.message)
		? 'The payment-qr storage bucket does not exist yet. Run scripts/add-payment-proof.sql in Supabase.'
		: upErr.message;

	const { methods } = await getPaymentMethods();
	const old = methods[method].qr;
	methods[method] = { ...methods[method], qr: path };
	try { await store(methods); } catch (err) {
		await db.storage.from(QR_BUCKET).remove([path]);
		return err instanceof Error ? err.message : String(err);
	}
	if (old) await db.storage.from(QR_BUCKET).remove([old]);
	return null;
}

export async function removeQr(method: Method): Promise<void> {
	const db = serviceClient();
	const { methods } = await getPaymentMethods();
	const old = methods[method].qr;
	methods[method] = { ...methods[method], qr: null };
	await store(methods);
	if (old && db) await db.storage.from(QR_BUCKET).remove([old]);
}

/** What pages may show: names, numbers, and a QR image URL (the version in it changes with each new upload). */
export function publicMethods(methods: PaymentMethods) {
	const view = (m: Method) => ({
		name: methods[m].name,
		num: methods[m].num,
		qr: methods[m].qr ? `/api/payment-qr?m=${m}&v=${encodeURIComponent(methods[m].qr!.split('/').pop()!.split('.')[0].slice(0, 8))}` : null
	});
	return { maribank: view('maribank'), gcash: view('gcash') };
}
