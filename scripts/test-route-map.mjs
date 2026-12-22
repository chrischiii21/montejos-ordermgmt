// Offline: reading the barangay out of an order address for the Calendar route map.
// Run: node scripts/test-route-map.mjs   (Node 23.6+ for the .ts import)
import assert from 'node:assert/strict';
import { findAddressPoint, BARANGAY_POINTS } from '../src/lib/barangay-points.ts';
import { SERVICE_AREA_TOWNS } from '../src/lib/service-areas.ts';

const where = a => { const p = findAddressPoint(a); return p && `${p.barangay}|${p.town}${p.approximate ? '~' : ''}`; };

// Every preset barangay has a point.
for (const { town, barangays } of SERVICE_AREA_TOWNS) for (const b of barangays) assert.ok(BARANGAY_POINTS[`${b}|${town}`], `${b}|${town}`);

// What the order link saves: details, then "Barangay, Town".
assert.equal(where('Purok 3, near the chapel, Bogo, Argao'), 'Bogo|Argao');
assert.equal(where('Sitio Mangga, Bug-ot, Argao'), 'Bug-ot|Argao');
assert.equal(where('blue gate, BUG OT ARGAO'), 'Bug-ot|Argao');
// Same barangay name in two towns: the town decides.
assert.equal(where('house 5, Casay, Dalaguete'), 'Casay|Dalaguete');
assert.equal(where('house 5, Casay, Argao'), 'Casay|Argao');
assert.equal(where('Poblacion, Sibonga'), 'Poblacion|Sibonga');
// The last "Barangay, Town" wins (details may mention another place).
assert.equal(where('across Talaga, Argao school, Lamacan, Sibonga'), 'Lamacan|Sibonga');
// Typed by hand: name and town apart, or a name only one town has.
assert.equal(where('Mantalongon market, Dalaguete Cebu'), 'Mantalongon|Dalaguete');
assert.equal(where('near Talaga elementary school'), 'Talaga|Argao');
// Only the town → its Poblacion, approximate.
assert.equal(where('somewhere in Sibonga'), 'Poblacion|Sibonga~');
// Not placeable.
assert.equal(where('Cebu City, Lahug'), null);
assert.equal(where(''), null);
assert.equal(where(null), null);
// "Casay" alone is in two towns and no town given → not guessed.
assert.equal(where('Casay'), null);

console.log('route map address matching: all passed');
