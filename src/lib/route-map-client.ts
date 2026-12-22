// Browser-only: the delivery route map in the dashboard Calendar's day panel, its full-view modal and
// the "Save image" download.
//
// - Map: Leaflet + OpenStreetMap tiles (free, no API key), loaded on first use so the dashboard doesn't
//   carry it until the Calendar shows a day with deliveries. Pins are at barangay level
//   (src/lib/barangay-points.ts).
// - Line: the stops in delivery-time order from the shop, along the roads, from the public OSRM
//   routing service (router.project-osrm.org, OpenStreetMap roads). Only barangay points are sent,
//   never names or addresses. If it can't be reached, a straight dashed line is drawn instead.
// - Image: drawn on a canvas from the map's own tiles, line and pins, plus the stop list. Tiles are
//   loaded with CORS (OSM allows it) so the canvas can be saved.
// - Pickup orders sit on the shop pin (count badge) and in the list; they are not part of the drive.
import type * as Leaflet from 'leaflet';
import { SHOP_LOCATION, type AddressPoint } from './barangay-points';

export interface RouteStop {
	n: number;             // stop number, in delivery-time order
	orderId: string;
	customer: string;
	time: string;          // "9:00 AM", or '' when no time is set
	point: AddressPoint;
}

/** A Pickup order: collected at the shop, so it sits on the shop pin and isn't part of the drive. */
export interface RoutePickup { orderId: string; customer: string; time: string }

/** Driving distance and time along the roads, for the whole route. */
export interface RouteSummary { km: number; min: number }

type LatLon = [number, number];

interface Drawn {
	map: Leaflet.Map;
	stops: RouteStop[];
	line: LatLon[];        // what is drawn: road geometry, or the straight path until/unless it arrives
	road: boolean;
	summary: RouteSummary | null;
	ready: Promise<void>;  // tiles loaded and the road route tried
}

const RED = '#d6361f';
const SHOP: LatLon = [SHOP_LOCATION.lat, SHOP_LOCATION.lon];
const drawn = new Map<HTMLElement, Drawn>();
const roadCache = new Map<string, Promise<{ line: LatLon[]; summary: RouteSummary } | null>>();
let leaflet: Promise<typeof Leaflet> | null = null;

function loadLeaflet() {
	leaflet ??= Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]).then(([L]) => (L as any).default ?? L);
	return leaflet;
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** "≈ 42 km · 1 h 5 min driving" */
export function summaryText(s: RouteSummary | null): string {
	if (!s) return '';
	const h = Math.floor(s.min / 60), m = s.min % 60;
	return `≈ ${s.km < 10 ? s.km.toFixed(1) : Math.round(s.km)} km · ${h ? `${h} h ${m} min` : `${m} min`} driving`;
}

/** Shop first, then each stop, skipping a stop in the same barangay as the one before. */
function straightPath(stops: RouteStop[]): LatLon[] {
	const path: LatLon[] = [SHOP];
	for (const s of stops) {
		const last = path[path.length - 1];
		if (last[0] !== s.point.lat || last[1] !== s.point.lon) path.push([s.point.lat, s.point.lon]);
	}
	return path;
}

/** Stops in the same barangay share one pin; a town-only guess keeps its own dashed pin. */
function pinGroups(stops: RouteStop[]): { point: AddressPoint; label: string; stops: RouteStop[] }[] {
	const groups = new Map<string, RouteStop[]>();
	for (const s of stops) {
		const key = `${s.point.barangay}|${s.point.town}|${s.point.approximate}`;
		groups.set(key, [...(groups.get(key) ?? []), s]);
	}
	return [...groups.values()].map(g => ({ point: g[0].point, label: g.map(s => s.n).join(','), stops: g }));
}

function roadRoute(path: LatLon[]) {
	const key = path.map(p => p.join(',')).join(';');
	let hit = roadCache.get(key);
	if (!hit) {
		hit = (async () => {
			const ctrl = new AbortController();
			const timer = setTimeout(() => ctrl.abort(), 10000);
			try {
				const coords = path.map(([lat, lon]) => `${lon},${lat}`).join(';');
				const res = await fetch(`https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`, { signal: ctrl.signal });
				const body = await res.json();
				const r = body?.code === 'Ok' ? body.routes?.[0] : null;
				if (!r?.geometry?.coordinates?.length) return null;
				return {
					line: r.geometry.coordinates.map(([lon, lat]: number[]) => [lat, lon] as LatLon),
					summary: { km: r.distance / 1000, min: Math.max(1, Math.round(r.duration / 60)) }
				};
			} catch { return null; }
			finally { clearTimeout(timer); }
		})();
		roadCache.set(key, hit);
		hit.then(v => { if (!v) roadCache.delete(key); }); // try again next time
	}
	return hit;
}

/** Removes maps whose element was taken off the page, plus any inside `root` (call before replacing its HTML). */
export function clearRouteMaps(root?: Element | null) {
	for (const [el, d] of drawn) {
		if (!el.isConnected || (root && root.contains(el))) { d.map.remove(); drawn.delete(el); }
	}
}

export interface RenderOptions {
	onOpenOrder: (id: string) => void;
	/** Called once the road route is in (or failed: null). */
	onSummary?: (s: RouteSummary | null) => void;
	interactive?: boolean; // scroll-wheel zoom (full view)
	pickups?: RoutePickup[];
}

/** Draws the stops into `el`. */
export async function renderRouteMap(el: HTMLElement, stops: RouteStop[], opts: RenderOptions): Promise<Drawn | null> {
	clearRouteMaps();
	drawn.get(el)?.map.remove();
	const L = await loadLeaflet();
	if (!el.isConnected) return null; // the day changed while Leaflet was loading

	const map = L.map(el, { scrollWheelZoom: !!opts.interactive, attributionControl: true });
	const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
		maxZoom: 18,
		crossOrigin: true, // lets "Save image" read the tiles
		attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · route: <a href="https://project-osrm.org" target="_blank" rel="noopener">OSRM</a>'
	});
	const tilesLoaded = new Promise<void>(res => { tiles.once('load', () => res()); setTimeout(res, 8000); });
	tiles.addTo(map);

	const pickups = opts.pickups ?? [];
	L.marker(SHOP, {
		icon: L.divIcon({
			className: 'route-pin-wrap',
			html: `<span class="route-pin route-pin-shop" title="Shop">🏠${pickups.length ? `<b class="route-pin-badge">${pickups.length}</b>` : ''}</span>`,
			iconSize: [30, 30], iconAnchor: [15, 15]
		}),
		zIndexOffset: 1000
	}).addTo(map).bindPopup(`<div class="route-pop"><div class="route-pop-where">Montejo's Lechon (shop)</div>${stops.length ? '<div>Start of the delivery route</div>' : ''}${pickups.length
		? `<div class="route-pop-sub">Pickup at the shop</div><ul>${pickups.map(p => `<li><button type="button" class="route-pop-order" data-id="${esc(p.orderId)}"><b>P</b> ${esc(p.customer)}${p.time ? ` · ${esc(p.time)}` : ''}</button></li>`).join('')}</ul>`
		: ''}</div>`);

	for (const g of pinGroups(stops)) {
		const extra = Math.max(0, g.label.length - 1);
		const marker = L.marker([g.point.lat, g.point.lon], {
			icon: L.divIcon({
				className: 'route-pin-wrap',
				html: `<span class="route-pin${g.point.approximate ? ' is-approx' : ''}">${g.label}</span>`,
				iconSize: [26 + extra * 7, 26],
				iconAnchor: [13 + extra * 3.5, 13]
			})
		}).addTo(map);
		const where = `${esc(g.point.barangay)}, ${esc(g.point.town)}${g.point.approximate ? ' <i>(town only, approximate)</i>' : ''}`;
		const rows = g.stops.map(s => `<li><button type="button" class="route-pop-order" data-id="${esc(s.orderId)}"><b>${s.n}.</b> ${esc(s.customer)}${s.time ? ` · ${esc(s.time)}` : ''}</button></li>`).join('');
		marker.bindPopup(`<div class="route-pop"><div class="route-pop-where">${where}</div><ul>${rows}</ul></div>`);
	}
	map.on('popupopen', e => {
		e.popup.getElement()?.querySelectorAll<HTMLButtonElement>('.route-pop-order').forEach(b =>
			b.addEventListener('click', () => opts.onOpenOrder(b.dataset.id!)));
	});

	// Straight dashed line right away; the road line replaces it when it arrives.
	const path = straightPath(stops);
	let line = path.length > 1 ? L.polyline(path, { color: RED, weight: 3, opacity: 0.7, dashArray: '6 8' }).addTo(map) : null;
	map.fitBounds(L.latLngBounds(path), { padding: [28, 28], maxZoom: 14 });

	const d: Drawn = { map, stops, line: path, road: false, summary: null, ready: Promise.resolve() };
	drawn.set(el, d);
	const routed = path.length > 1 ? roadRoute(path).then(r => {
		if (!drawn.has(el)) return;
		if (r) {
			line?.remove();
			// White casing under the red line keeps it readable over roads of the same colour.
			L.polyline(r.line, { color: '#fff', weight: 7, opacity: 0.9 }).addTo(map);
			line = L.polyline(r.line, { color: RED, weight: 4, opacity: 0.9 }).addTo(map);
			Object.assign(d, { line: r.line, road: true, summary: r.summary });
		}
		opts.onSummary?.(r?.summary ?? null);
	}) : Promise.resolve(opts.onSummary?.(null));
	d.ready = Promise.all([tilesLoaded, routed]).then(() => {});
	return d;
}

// ---------- Full view modal ----------

export interface RouteViewInfo {
	title: string;     // "Thursday, December 24, 2026"
	fileName: string;  // "delivery-route-2026-12-24.png"
	stops: RouteStop[];
	pickups: RoutePickup[];
	onOpenOrder: (id: string) => void;
	onError?: (message: string) => void;
}

const ICON_DOWNLOAD = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/></svg>';
const ICON_CLOSE = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';

/** Pickup orders as list rows (same look as the stops, "P" instead of a number). */
export function pickupListHtml(pickups: RoutePickup[]) {
	return pickups.map(p => `<li><button type="button" class="cal-route-stop" data-id="${esc(p.orderId)}"><span class="cal-route-n is-pickup">P</span><span class="cal-route-where">Pickup at the shop</span><span class="cal-route-who">${esc(p.customer)}${p.time ? ` · ${esc(p.time)}` : ''}</span></button></li>`).join('');
}

/** "3 stops · 2 pickups" */
export function routeCountText(stops: number, pickups: number) {
	return [stops ? `${stops} stop${stops === 1 ? '' : 's'}` : '', pickups ? `${pickups} pickup${pickups === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
}

export function stopListHtml(stops: RouteStop[]) {
	return stops.map(s => `<li><button type="button" class="cal-route-stop" data-id="${esc(s.orderId)}"><span class="cal-route-n${s.point.approximate ? ' is-approx' : ''}">${s.n}</span><span class="cal-route-where">${esc(s.point.barangay)}, ${esc(s.point.town)}${s.point.approximate ? ' <i>(town only)</i>' : ''}</span><span class="cal-route-who">${esc(s.customer)}${s.time ? ` · ${esc(s.time)}` : ''}</span></button></li>`).join('');
}

/** Opens the route large, over the dashboard, with the stop list beside it. */
export function openRouteModal(info: RouteViewInfo) {
	document.querySelector('.route-modal')?.remove();
	const back = document.activeElement as HTMLElement | null;
	const stopsLabel = routeCountText(info.stops.length, info.pickups.length);
	const overlay = document.createElement('div');
	overlay.className = 'route-modal';
	overlay.innerHTML = `
		<div class="route-modal-box" role="dialog" aria-modal="true" aria-labelledby="route-modal-title">
			<header class="route-modal-head">
				<div class="route-modal-titles">
					<h3 id="route-modal-title">Delivery route</h3>
					<p class="route-modal-sub">${esc(info.title)} · ${stopsLabel}<span class="route-modal-sum"></span></p>
				</div>
				<div class="route-modal-actions">
					<button type="button" class="route-btn" data-act="download">${ICON_DOWNLOAD}<span>Save image</span></button>
					<button type="button" class="route-btn route-btn-icon" data-act="close" aria-label="Close full view">${ICON_CLOSE}</button>
				</div>
			</header>
			<div class="route-modal-body">
				<div class="route-modal-map" role="img" aria-label="Map of the delivery stops"></div>
				<ol class="cal-route-list route-modal-list">${stopListHtml(info.stops)}${pickupListHtml(info.pickups)}</ol>
			</div>
		</div>`;
	document.body.appendChild(overlay);
	document.body.style.overflow = 'hidden';

	const mapEl = overlay.querySelector<HTMLElement>('.route-modal-map')!;
	const sumEl = overlay.querySelector<HTMLElement>('.route-modal-sum')!;
	const close = () => {
		drawn.get(mapEl)?.map.remove();
		drawn.delete(mapEl);
		overlay.remove();
		document.body.style.overflow = '';
		document.removeEventListener('keydown', onKey);
		back?.focus?.();
	};
	const openOrder = (id: string) => { close(); info.onOpenOrder(id); };
	const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
	document.addEventListener('keydown', onKey);
	overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
	overlay.querySelector('[data-act="close"]')!.addEventListener('click', close);
	overlay.querySelectorAll<HTMLElement>('.route-modal-list .cal-route-stop').forEach(b => b.addEventListener('click', () => openOrder(b.dataset.id!)));
	const dl = overlay.querySelector<HTMLButtonElement>('[data-act="download"]')!;
	dl.addEventListener('click', async () => {
		dl.disabled = true;
		try { await downloadRouteImage(mapEl, info); }
		catch (err) { info.onError?.(err instanceof Error ? err.message : 'Could not save the image.'); }
		finally { dl.disabled = false; }
	});
	(overlay.querySelector('[data-act="close"]') as HTMLElement).focus();

	requestAnimationFrame(() => renderRouteMap(mapEl, info.stops, {
		onOpenOrder: openOrder,
		pickups: info.pickups,
		interactive: true,
		onSummary: s => { sumEl.textContent = s ? ` · ${summaryText(s)}` : ''; }
	}).catch(err => {
		console.error('Route map failed to load', err);
		mapEl.innerHTML = '<p class="cal-route-missing">The map could not load. Check the internet connection.</p>';
	}));
}

// ---------- Save image ----------

/**
 * Saves a PNG of the map in `el` as it is framed now (tiles, line, pins), with a title band and the
 * stop list under it. With no map in `el` yet (the day panel's button), a large map is drawn off-screen
 * just for the picture.
 */
export async function downloadRouteImage(el: HTMLElement | null, info: RouteViewInfo) {
	let d = el ? drawn.get(el) : undefined;
	let temp: HTMLElement | null = null;
	if (!d) {
		temp = document.createElement('div');
		temp.style.cssText = 'position:fixed;left:-12000px;top:0;width:1000px;height:680px;';
		document.body.appendChild(temp);
		d = (await renderRouteMap(temp, info.stops, { onOpenOrder: () => {}, pickups: info.pickups })) ?? undefined;
		el = temp;
	}
	try {
		if (!d || !el) throw new Error('The map could not load. Check the internet connection.');
		await d.ready;
		const blob = await composeImage(el, d, info);
		const url = URL.createObjectURL(blob);
		const a = Object.assign(document.createElement('a'), { href: url, download: info.fileName });
		document.body.appendChild(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(url), 10000);
	} finally {
		if (temp) { drawn.get(temp)?.map.remove(); drawn.delete(temp); temp.remove(); }
	}
}

async function composeImage(el: HTMLElement, d: Drawn, info: RouteViewInfo): Promise<Blob> {
	const box = el.getBoundingClientRect();
	const W = Math.round(box.width), MAP_H = Math.round(box.height);
	const HEAD = 64, ROW = 24, PAD = 16;
	type Row = { badge: string; approx: boolean; pickup: boolean; where: string; who: string };
	const listRows: Row[] = [
		...info.stops.map(s => ({ badge: String(s.n), approx: s.point.approximate, pickup: false, where: `${s.point.barangay}, ${s.point.town}${s.point.approximate ? ' (town only)' : ''}`, who: `${s.customer}${s.time ? ` · ${s.time}` : ''}` })),
		...info.pickups.map(p => ({ badge: 'P', approx: false, pickup: true, where: 'Pickup at the shop', who: `${p.customer}${p.time ? ` · ${p.time}` : ''}` }))
	];
	const cols = W >= 760 && listRows.length > 6 ? 2 : 1;
	const rows = Math.ceil(listRows.length / cols);
	const LIST = listRows.length ? PAD * 2 + rows * ROW : 0;
	const FOOT = 26;
	const H = HEAD + MAP_H + LIST + FOOT;
	const scale = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
	const canvas = Object.assign(document.createElement('canvas'), { width: W * scale, height: H * scale });
	const c = canvas.getContext('2d')!;
	c.scale(scale, scale);
	const font = (w: number, px: number) => `${w} ${px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;

	c.fillStyle = '#fff';
	c.fillRect(0, 0, W, H);

	// Title band
	c.fillStyle = RED;
	c.fillRect(0, 0, W, HEAD);
	c.fillStyle = '#fff';
	c.font = font(800, 18);
	c.textBaseline = 'alphabetic';
	c.fillText(`Delivery route · ${info.title}`, PAD, 28, W - PAD * 2);
	c.font = font(500, 13);
	c.fillText([routeCountText(info.stops.length, info.pickups.length), summaryText(d.summary)].filter(Boolean).join(' · ') + (d.road || d.line.length < 2 ? '' : ' · straight lines (road route unavailable)'), PAD, 50, W - PAD * 2);

	// Map: tiles where Leaflet placed them, then line and pins at their screen points.
	c.save();
	c.translate(0, HEAD);
	c.beginPath();
	c.rect(0, 0, W, MAP_H);
	c.clip();
	c.fillStyle = '#e8e4dc';
	c.fillRect(0, 0, W, MAP_H);
	for (const img of el.querySelectorAll<HTMLImageElement>('img.leaflet-tile')) {
		if (!img.complete || !img.naturalWidth) continue;
		const r = img.getBoundingClientRect();
		c.drawImage(img, r.left - box.left, r.top - box.top, r.width, r.height);
	}
	const pt = (ll: LatLon) => d.map.latLngToContainerPoint(ll);
	if (d.line.length > 1) {
		const trace = () => { c.beginPath(); d.line.forEach((ll, i) => { const p = pt(ll); i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y); }); };
		c.lineJoin = 'round'; c.lineCap = 'round';
		if (d.road) { trace(); c.strokeStyle = '#fff'; c.lineWidth = 7; c.stroke(); }
		trace();
		c.strokeStyle = RED; c.lineWidth = d.road ? 4 : 3; c.setLineDash(d.road ? [] : [6, 8]); c.stroke(); c.setLineDash([]);
	}
	const shop = pt(SHOP);
	c.beginPath(); c.arc(shop.x, shop.y, 15, 0, Math.PI * 2);
	c.fillStyle = '#fff'; c.fill(); c.lineWidth = 2; c.strokeStyle = RED; c.stroke();
	c.font = font(400, 15); c.textAlign = 'center'; c.textBaseline = 'middle';
	c.fillText('🏠', shop.x, shop.y + 1);
	if (info.pickups.length) drawPin(c, { x: shop.x + 14, y: shop.y - 14 }, String(info.pickups.length), false, font(800, 10), 18, '#2b1410');
	for (const g of pinGroups(d.stops)) drawPin(c, pt([g.point.lat, g.point.lon]), g.label, g.point.approximate, font(800, 12));
	c.textAlign = 'left'; c.textBaseline = 'alphabetic';
	c.restore();

	// Stop list
	const colW = (W - PAD * 2) / cols;
	listRows.forEach((r, i) => {
		const x = PAD + Math.floor(i / rows) * colW, y = HEAD + MAP_H + PAD + (i % rows) * ROW + ROW / 2;
		drawPin(c, { x: x + 11, y }, r.badge, r.approx, font(800, 11), 20, r.pickup ? '#2b1410' : RED);
		c.textBaseline = 'middle'; c.textAlign = 'left';
		c.fillStyle = '#2b1410'; c.font = font(700, 13);
		c.fillText(r.where, x + 28, y, colW * 0.5);
		const ww = Math.min(c.measureText(r.where).width, colW * 0.5);
		c.fillStyle = '#7a625b'; c.font = font(500, 12);
		c.fillText(r.who, x + 36 + ww, y, colW - ww - 48);
	});

	c.fillStyle = '#9a7d74'; c.font = font(500, 10); c.textBaseline = 'middle'; c.textAlign = 'right';
	c.fillText('Map © OpenStreetMap contributors · Route: OSRM · Pins mark the barangay, not the house', W - PAD, H - FOOT / 2, W - PAD * 2);

	return new Promise((resolve, reject) => {
		try {
			canvas.toBlob(b => b ? resolve(b) : reject(new Error('Could not make the image.')), 'image/png');
		} catch {
			reject(new Error('Could not make the image (the map tiles were blocked). Try again after the map finishes loading.'));
		}
	});
}

function drawPin(c: CanvasRenderingContext2D, p: { x: number; y: number }, label: string, approx: boolean, f: string, h = 26, color = RED) {
	c.font = f;
	const w = Math.max(h, c.measureText(label).width + 14);
	const x = p.x - w / 2, y = p.y - h / 2, r = h / 2;
	c.beginPath();
	c.roundRect(x, y, w, h, r);
	c.fillStyle = approx ? '#fff' : color;
	c.fill();
	c.lineWidth = 2;
	c.strokeStyle = approx ? color : '#fff';
	c.setLineDash(approx ? [3, 2] : []);
	c.stroke();
	c.setLineDash([]);
	c.fillStyle = approx ? color : '#fff';
	c.textAlign = 'center';
	c.textBaseline = 'middle';
	c.fillText(label, p.x, p.y + 0.5);
}
