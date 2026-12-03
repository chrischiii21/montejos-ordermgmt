// Customer email (optional): where the order confirmation, receipt and reminders are sent.
// Used by the customer order link, the dashboard and the server.

export const EMAIL_MAX_LENGTH = 254;

/** Trim and lowercase what was typed. */
export function normalizeEmail(raw: unknown): string {
	return String(raw ?? '').trim().toLowerCase().slice(0, EMAIL_MAX_LENGTH);
}

/** A plausible address: something@domain.tld, no spaces. Catches typos like "juan@gmail" or "juan gmail.com". */
export function isValidEmail(value: string): boolean {
	return /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(String(value ?? ''));
}

export const EMAIL_HINT = 'valid email address, e.g. juan@gmail.com';
