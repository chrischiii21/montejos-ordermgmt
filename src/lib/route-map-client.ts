// Browser-only: the delivery route map in the dashboard Calendar's day panel.
// Leaflet + OpenStreetMap tiles (free, no API key), loaded on first use so the dashboard doesn't
// carry it until the Calendar shows a day with deliveries. Pins are at barangay level
// (src/lib/barangay-points.ts); the dashed line joins the stops in delivery-time order from the shop.
import type { Map as LeafletMap } from 'leaflet';
import { SHOP_LOCATION, type AddressPoint } from './barangay-points';

export interface RouteStop {
	n: number;             // stop number, in delivery-time order
	orderId: string;
	customer: string;
	time: string;          // "9:00 AM", or '' when no time is set
	point: AddressPoint;
}

let current: LeafletMap | null = null;
let leaflet: Promise<typeof import('leaflet')> | null = null;

function loadLeaflet() {
	leaflet ??= Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]).then(([L]) => (L as any).default ?? L);
	return leaflet;
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** Removes the previous day's map (call before the panel's HTML is replaced). */
export function clearRouteMap() {
	current?.remove();
	current = null;
}

/** Draws the stops into `el`. Stops in the same barangay share one pin labelled with all their numbers. */
export async function renderRouteMap(el: HTMLElement, stops: RouteStop[], onOpenOrder: (id: string) => void) {
	clearRouteMap();
	const L = await loadLeaflet();
	if (!el.isConnected) return; // the day changed while Leaflet was loading

	const map = L.map(el, { scrollWheelZoom: false, attributionControl: true });
	current = map;
	L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
		maxZoom: 18,
		attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
	}).addTo(map);

	const shop: [number, number] = [SHOP_LOCATION.lat, SHOP_LOCATION.lon];
	L.marker(shop, {
		icon: L.divIcon({ className: 'route-pin-wrap', html: '<span class="route-pin route-pin-shop" title="Shop">🏠</span>', iconSize: [30, 30], iconAnchor: [15, 15] }),
		zIndexOffset: 1000
	}).addTo(map).bindPopup('<b>Montejo\'s Lechon</b><br>Start');

	// One pin per barangay.
	const pins = new Map<string, RouteStop[]>();
	for (const s of stops) {
		const key = `${s.point.barangay}|${s.point.town}|${s.point.approximate}`; // a town-only guess keeps its own dashed pin
		pins.set(key, [...(pins.get(key) ?? []), s]);
	}
	for (const group of pins.values()) {
		const p = group[0].point;
		const label = group.map(s => s.n).join(',');
		const marker = L.marker([p.lat, p.lon], {
			icon: L.divIcon({
				className: 'route-pin-wrap',
				html: `<span class="route-pin${p.approximate ? ' is-approx' : ''}">${label}</span>`,
				iconSize: [26 + Math.max(0, label.length - 1) * 7, 26],
				iconAnchor: [13 + Math.max(0, label.length - 1) * 3.5, 13]
			})
		}).addTo(map);
		const where = `${esc(p.barangay)}, ${esc(p.town)}${p.approximate ? ' <i>(town only, approximate)</i>' : ''}`;
		const rows = group.map(s => `<li><button type="button" class="route-pop-order" data-id="${esc(s.orderId)}"><b>${s.n}.</b> ${esc(s.customer)}${s.time ? ` · ${esc(s.time)}` : ''}</button></li>`).join('');
		marker.bindPopup(`<div class="route-pop"><div class="route-pop-where">${where}</div><ul>${rows}</ul></div>`);
	}

	// Shop → stop 1 → stop 2 …, skipping repeats of the same barangay in a row.
	const path: [number, number][] = [shop];
	for (const s of stops) {
		const last = path[path.length - 1];
		if (last[0] !== s.point.lat || last[1] !== s.point.lon) path.push([s.point.lat, s.point.lon]);
	}
	if (path.length > 1) L.polyline(path, { color: '#d6361f', weight: 3, opacity: 0.75, dashArray: '6 8' }).addTo(map);

	map.on('popupopen', e => {
		e.popup.getElement()?.querySelectorAll<HTMLButtonElement>('.route-pop-order').forEach(b =>
			b.addEventListener('click', () => onOpenOrder(b.dataset.id!)));
	});

	map.fitBounds(L.latLngBounds(path), { padding: [28, 28], maxZoom: 14 });
}
