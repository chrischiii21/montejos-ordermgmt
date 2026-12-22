// Map points for the delivery route map (Calendar → selected day). No database column needed:
// the order link already saves the picked barangay at the end of the address ("…, Bogo, Argao"),
// so the barangay is read back out of the address text.
//
// Points: OpenStreetMap Nominatim (Dec 2026), the barangay's place node (usually its centre or
// barangay hall), so a pin marks the barangay, not the house. Tapun (Dalaguete) has no place node;
// it uses Tapon Covered Court. Areas typed in by hand (custom areas, "not on the list") have no point.
import { SERVICE_AREA_TOWNS, SHOP_LOCATION } from './service-areas.ts';

export { SHOP_LOCATION };

/** [lat, lon] per "Barangay|Town". */
export const BARANGAY_POINTS: Record<string, [number, number]> = {
	'Alambijud|Argao': [9.9518, 123.51784],
	'Anajao|Argao': [9.98623, 123.50735],
	'Apo|Argao': [9.98937, 123.52114],
	'Balaas|Argao': [9.87685, 123.48915],
	'Balisong|Argao': [9.83982, 123.55461],
	'Binlod|Argao': [9.91514, 123.60871],
	'Bogo|Argao': [9.85946, 123.5725],
	'Bug-ot|Argao': [9.87527, 123.57238],
	'Bulasa|Argao': [9.92727, 123.61618],
	'Butong|Argao': [9.91011, 123.48649],
	'Calagasan|Argao': [9.90144, 123.49901],
	'Canbantug|Argao': [9.87484, 123.50207],
	'Canbanua|Argao': [9.88525, 123.59803],
	'Cansuje|Argao': [9.92397, 123.5244],
	'Capio-an|Argao': [9.95613, 123.5748],
	'Casay|Argao': [9.84015, 123.56241],
	'Catang|Argao': [9.89669, 123.55589],
	'Colawin|Argao': [9.97414, 123.5513],
	'Conalum|Argao': [9.90984, 123.52813],
	'Guiwanon|Argao': [9.9623, 123.6192],
	'Gutlang|Argao': [9.96763, 123.56201],
	'Jampang|Argao': [9.91175, 123.59285],
	'Jomgao|Argao': [9.89138, 123.57989],
	'Lamacan|Argao': [9.87845, 123.59502],
	'Langtad|Argao': [9.89064, 123.60658],
	'Langub|Argao': [9.97369, 123.57383],
	'Lapay|Argao': [9.88696, 123.55029],
	'Lengigon|Argao': [9.97632, 123.54334],
	'Linut-od|Argao': [9.88908, 123.48668],
	'Mabasa|Argao': [9.93228, 123.56367],
	'Mandilikit|Argao': [9.94863, 123.57284],
	'Mompeller|Argao': [9.97894, 123.5291],
	'Panadtaran|Argao': [9.89541, 123.57107],
	'Poblacion|Argao': [9.88021, 123.6059],
	'Sua|Argao': [9.94047, 123.57825],
	'Sumaguan|Argao': [9.96315, 123.59401],
	'Tabayag|Argao': [9.88867, 123.53163],
	'Talaga|Argao': [9.84957, 123.56547],
	'Talaytay|Argao': [9.89264, 123.59772],
	'Talo-ot|Argao': [9.95484, 123.61831],
	'Tiguib|Argao': [9.87254, 123.54525],
	'Tulang|Argao': [9.96076, 123.51168],
	'Tulic|Argao': [9.86936, 123.58553],
	'Ubaub|Argao': [9.93876, 123.53511],
	'Usmad|Argao': [9.90983, 123.55586],
	'Ablayan|Dalaguete': [9.83906, 123.46367],
	'Babayongan|Dalaguete': [9.83785, 123.49247],
	'Balud|Dalaguete': [9.752, 123.52372],
	'Banhigan|Dalaguete': [9.7955, 123.53397],
	'Bulak|Dalaguete': [9.85122, 123.49733],
	'Caleriohan|Dalaguete': [9.76631, 123.4324],
	'Caliongan|Dalaguete': [9.77347, 123.46573],
	'Casay|Dalaguete': [9.82248, 123.54992],
	'Catolohan|Dalaguete': [9.75217, 123.444],
	'Cawayan|Dalaguete': [9.80744, 123.53504],
	'Consolacion|Dalaguete': [9.74779, 123.51492],
	'Coro|Dalaguete': [9.78785, 123.53198],
	'Dugyan|Dalaguete': [9.76233, 123.41796],
	'Dumalan|Dalaguete': [9.82285, 123.48312],
	'Jolomaynon|Dalaguete': [9.76447, 123.5018],
	'Lanao|Dalaguete': [9.80196, 123.51156],
	'Langkas|Dalaguete': [9.78574, 123.4565],
	'Lumbang|Dalaguete': [9.82293, 123.53844],
	'Malones|Dalaguete': [9.81854, 123.52531],
	'Maloray|Dalaguete': [9.8583, 123.46249],
	'Mananggal|Dalaguete': [9.78129, 123.52138],
	'Manlapay|Dalaguete': [9.87332, 123.47772],
	'Mantalongon|Dalaguete': [9.81316, 123.46229],
	'Nalhub|Dalaguete': [9.76969, 123.45264],
	'Obo|Dalaguete': [9.79975, 123.47919],
	'Obong|Dalaguete': [9.74152, 123.51087],
	'Panas|Dalaguete': [9.83271, 123.52416],
	'Poblacion|Dalaguete': [9.76248, 123.53154],
	'Sacsac|Dalaguete': [9.77922, 123.50755],
	'Salug|Dalaguete': [9.85086, 123.47794],
	'Tabon|Dalaguete': [9.79203, 123.4512],
	'Tuba|Dalaguete': [9.83217, 123.54117],
	'Tapun|Dalaguete': [9.76804, 123.53328],
	'Abugon|Sibonga': [10.0574, 123.62549],
	'Bae|Sibonga': [10.00553, 123.53414],
	'Bagacay|Sibonga': [9.98633, 123.61562],
	'Bahay|Sibonga': [10.00175, 123.61352],
	'Banlot|Sibonga': [10.04537, 123.58778],
	'Basak|Sibonga': [10.04133, 123.54472],
	'Bato|Sibonga': [10.01401, 123.58042],
	'Cagay|Sibonga': [10.02464, 123.5411],
	'Can-aga|Sibonga': [9.99697, 123.55718],
	'Candaguit|Sibonga': [10.0433, 123.62208],
	'Cantolaroy|Sibonga': [10.00485, 123.52411],
	'Dugoan|Sibonga': [10.01582, 123.53174],
	'Guimbangco-an|Sibonga': [10.03354, 123.60213],
	'Lamacan|Sibonga': [10.02731, 123.59746],
	'Libo|Sibonga': [10.03047, 123.5579],
	'Lindogon|Sibonga': [9.9806, 123.6096],
	'Magcagong|Sibonga': [10.00823, 123.5862],
	'Manatad|Sibonga': [10.01535, 123.56546],
	'Mangyan|Sibonga': [10.05171, 123.59864],
	'Papan|Sibonga': [10.01408, 123.54473],
	'Poblacion|Sibonga': [10.01678, 123.61568],
	'Sabang|Sibonga': [10.03164, 123.61865],
	'Sayao|Sibonga': [10.05997, 123.57565],
	'Simala|Sibonga': [9.96767, 123.62006],
	'Tubod|Sibonga': [9.99465, 123.58313],
};

export interface AddressPoint {
	barangay: string;
	town: string;
	lat: number;
	lon: number;
	/** true when only the town was found, so the pin sits on its Poblacion. */
	approximate: boolean;
}

/** Lower-case, punctuation (hyphens, commas, dots) to single spaces, padded so ` word ` matches whole words. */
function norm(s: string): string {
	return ` ${s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()} `;
}

const AREAS = SERVICE_AREA_TOWNS.flatMap(({ town, barangays }) =>
	barangays.map(barangay => ({ barangay, town, n: norm(barangay), t: norm(town) })));

function point(barangay: string, town: string, approximate = false): AddressPoint | null {
	const p = BARANGAY_POINTS[`${barangay}|${town}`];
	return p ? { barangay, town, lat: p[0], lon: p[1], approximate } : null;
}

/**
 * Where an order's address is on the map, at barangay level. In order of trust:
 * 1. "Barangay, Town" written together (what the order link saves), the last one in the address;
 * 2. a barangay name and its town both somewhere in the address;
 * 3. a barangay name found in only one town;
 * 4. only a town → its Poblacion, marked approximate.
 */
export function findAddressPoint(address: string | null | undefined): AddressPoint | null {
	const a = norm(address ?? '');
	if (!a.trim()) return null;

	let best: { at: number; area: (typeof AREAS)[number] } | null = null;
	for (const area of AREAS) {
		const at = a.lastIndexOf(area.n.trimEnd() + area.t);
		if (at >= 0 && (!best || at > best.at || (at === best.at && area.n.length > best.area.n.length))) best = { at, area };
	}
	if (best) return point(best.area.barangay, best.area.town);

	const named = AREAS.filter(x => a.includes(x.n));
	const withTown = named.filter(x => a.includes(x.t));
	if (withTown.length) {
		const x = withTown.sort((p, q) => q.n.length - p.n.length)[0];
		return point(x.barangay, x.town);
	}
	const towns = new Set(named.map(x => x.town));
	if (towns.size === 1 && named.length) {
		const x = named.sort((p, q) => q.n.length - p.n.length)[0];
		return point(x.barangay, x.town);
	}

	const town = SERVICE_AREA_TOWNS.find(t => a.includes(norm(t.town)));
	return town ? point('Poblacion', town.town, true) : null;
}
