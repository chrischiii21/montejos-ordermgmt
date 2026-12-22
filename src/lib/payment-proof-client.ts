// Browser side of the payment proof card on the customer's order link (src/pages/order.astro).
// The customer types the amount they sent and picks their GCash/bank screenshot; the picture is
// shrunk on the phone first (a ~100-300 KB JPEG), then sent to POST /api/payment-proof.

export interface PaymentState {
	amount: number | null;      // amount the customer said they sent
	at: string | null;          // when they uploaded
	confirmedAt: string | null; // when the shop confirmed it
}

const MAX_SIDE = 1600;
const MAX_BYTES = 4 * 1024 * 1024;

const peso = (n: number) => `₱${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Resized JPEG of the picture; the original file when the browser can't read it (and it's small enough). */
async function shrinkImage(file: File): Promise<Blob> {
	try {
		const url = URL.createObjectURL(file);
		const img = new Image();
		img.decoding = 'async';
		img.src = url;
		await img.decode();
		URL.revokeObjectURL(url);
		const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
		const canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
		canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('no canvas');
		ctx.fillStyle = '#fff'; // transparent PNG areas would turn black in a JPEG
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
		const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
		if (blob) return blob;
	} catch { /* fall through to the original file */ }
	return file;
}

/** Shrinks the screenshot and sends it with the amount. Used by the Review step's Submit and by the card below. */
export async function sendPaymentProof(opts: { orderId: string; t: string; k: string; amount: number; file: File }):
	Promise<{ ok: true; payment: PaymentState } | { ok: false; error: string }> {
	if (!opts.file.type.startsWith('image/')) return { ok: false, error: 'Please choose a picture (screenshot) of your payment.' };
	try {
		const picture = await shrinkImage(opts.file);
		if (picture.size > MAX_BYTES) return { ok: false, error: 'The picture is too large. Please send a screenshot under 4 MB.' };
		const body = new FormData();
		body.append('id', opts.orderId);
		body.append('t', opts.t);
		body.append('k', opts.k); // order key: needed once the details are submitted (src/lib/order-access.ts)
		body.append('amount', String(opts.amount));
		body.append('file', picture, picture === opts.file ? opts.file.name : 'payment.jpg');
		const res = await fetch('/api/payment-proof', { method: 'POST', body });
		const result = await res.json().catch(() => ({}));
		if (!res.ok) return { ok: false, error: result.error || 'Could not send your screenshot. Please try again.' };
		const amount = Number(result.payment?.amount);
		return { ok: true, payment: { amount: Number.isFinite(amount) ? amount : opts.amount, at: result.payment?.at ?? new Date().toISOString(), confirmedAt: null } };
	} catch {
		return { ok: false, error: 'Could not send your screenshot. Please check your internet connection and try again.' };
	}
}

/**
 * Renders the card into `root`. `suggested` pre-fills the amount (the requested downpayment).
 * Safe to call again: it re-renders from scratch.
 */
export function mountPaymentProof(root: HTMLElement, opts: { orderId: string; t: string; k: string; suggested: number; state: PaymentState }) {
	const uid = (root.id || 'pp').replace(/[^\w-]/g, '');
	const toNum = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
	// Only numbers and ISO dates go into the HTML below.
	let state: PaymentState = { amount: toNum(opts.state.amount), at: opts.state.at, confirmedAt: opts.state.confirmedAt };

	const render = (showForm = false) => {
		if (state.confirmedAt && state.amount !== null) {
			root.innerHTML = `
				<div class="pp-card pp-done">
					<p class="pp-status"><span class="pp-tick" aria-hidden="true">✓</span> Payment confirmed. Thank you!</p>
				</div>`;
			return;
		}
		if (state.at && state.amount !== null && !showForm) {
			root.innerHTML = `
				<div class="pp-card pp-sent">
					<p class="pp-status"><span class="pp-tick" aria-hidden="true">✓</span> Payment screenshot sent: <strong>${peso(state.amount)}</strong></p>
					<p class="pp-sub">We'll confirm it once we see it in our account.</p>
					<button type="button" class="pp-link" data-pp-again>Sent the wrong screenshot? Send another</button>
				</div>`;
			root.querySelector('[data-pp-again]')?.addEventListener('click', () => render(true));
			return;
		}

		const suggested = toNum(opts.suggested);
		const amount = state.amount ?? (suggested && suggested > 0 ? suggested : '');
		root.innerHTML = `
			<form class="pp-card" novalidate>
				<h4 class="pp-title">Already paid? Send us your proof</h4>
				<p class="pp-sub">Enter the amount you sent and upload the screenshot of your GCash or Maribank transfer.</p>
				<div class="pp-field">
					<label for="${uid}-amount">Amount you sent (₱)</label>
					<input id="${uid}-amount" class="pp-input" type="number" inputmode="decimal" min="1" step="any" value="${amount}" required />
				</div>
				<div class="pp-field">
					<span class="pp-label">Payment screenshot</span>
					<label class="pp-file" for="${uid}-file">
						<img class="pp-preview" alt="Selected screenshot" hidden />
						<span class="pp-file-text">Tap to choose your screenshot</span>
					</label>
					<input id="${uid}-file" class="pp-file-input" type="file" accept="image/*" />
				</div>
				<button type="submit" class="btn btn-primary pp-submit">Send payment proof</button>
				<p class="pp-msg" role="status" aria-live="polite"></p>
			</form>`;

		const form = root.querySelector('form')!;
		const amountInput = root.querySelector<HTMLInputElement>(`#${uid}-amount`)!;
		const fileInput = root.querySelector<HTMLInputElement>(`#${uid}-file`)!;
		const preview = root.querySelector<HTMLImageElement>('.pp-preview')!;
		const fileText = root.querySelector<HTMLElement>('.pp-file-text')!;
		const submit = root.querySelector<HTMLButtonElement>('.pp-submit')!;
		const msg = root.querySelector<HTMLElement>('.pp-msg')!;
		const say = (text: string, bad = false) => { msg.textContent = text; msg.classList.toggle('is-error', bad); };

		fileInput.addEventListener('change', () => {
			const file = fileInput.files?.[0];
			if (preview.src) URL.revokeObjectURL(preview.src);
			if (!file) { preview.hidden = true; fileText.textContent = 'Tap to choose your screenshot'; return; }
			preview.src = URL.createObjectURL(file);
			preview.hidden = false;
			fileText.textContent = 'Tap to choose a different screenshot';
			say('');
		});

		form.addEventListener('submit', async e => {
			e.preventDefault();
			const value = parseFloat(amountInput.value);
			const file = fileInput.files?.[0];
			if (!(value > 0)) { say('Please enter the amount you sent.', true); amountInput.focus(); return; }
			if (!file) { say('Please choose your payment screenshot.', true); return; }
			if (!file.type.startsWith('image/')) { say('Please choose a picture (screenshot) of your payment.', true); return; }

			submit.disabled = true;
			say('Sending…');
			const result = await sendPaymentProof({ orderId: opts.orderId, t: opts.t, k: opts.k, amount: value, file });
			if (!result.ok) { say(result.error, true); submit.disabled = false; return; }
			state = result.payment;
			if (preview.src) URL.revokeObjectURL(preview.src);
			render();
		});
	};

	render();
}
