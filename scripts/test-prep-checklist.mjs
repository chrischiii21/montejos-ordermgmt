// Offline test for the Live Kitchen checklist (src/lib/prep-checklist.ts).
// Run: node scripts/test-prep-checklist.mjs   (Node 23.6+ runs the .ts imports directly)
import assert from 'node:assert/strict';
import { scheduledStatusAllows } from '../src/lib/order-access.ts';
import { buildOrderChecklist, needsDeliveryConfirm } from '../src/lib/prep-checklist.ts';

const keys = items => buildOrderChecklist(items).flatMap(g => g.tasks.map(t => t.key));
const lines = g => g.tasks.map(t => [t.amount, t.dish]);

// Packages split into dishes (× quantity), then the dishes ordered alone in one untitled group.
const p2 = { name: 'P2 Package (Bilao) [Dessert: Fruit Salad] [Belly: Chopped]', quantity: 2 };
const [pkg, alone, ...rest] = buildOrderChecklist([{ name: 'Fruit Salad (Tray)', quantity: 1 }, p2, { name: 'Family Lechon (XS)', quantity: 1 }]);
assert.equal(rest.length, 0);
assert.equal(pkg.title, '2× P2 Package (Bilao)');
assert.deepEqual(lines(pkg), [
	['2× 3 kilos', 'Lechon Belly, chopped'], ['60 pcs', 'Lumpia Shanghai'], ['20 pcs', 'Battered Chicken'],
	['1 kilo', 'Buttered Shrimps'], ['50 pcs', 'Calamares'], ['1 tray', 'Special Bam-i'], ['2 trays', 'Fruit Salad'],
]);
assert.equal(alone.title, '');
assert.deepEqual(lines(alone), [['', 'Family Lechon (XS)'], ['1 tray', 'Fruit Salad']]);

// Old Set A orders are recognised by price; inclusions edited by the shop win over the standard ones.
assert.equal(buildOrderChecklist([{ name: '1 Whole Lechon Baboy', quantity: 1, price: 15999 }])[0].tasks.length, 7);
assert.deepEqual(lines(buildOrderChecklist([{ name: 'P1 Package (Bilao)', quantity: 1, customInclusions: ['Escabeche (Tray)', '10 pieces Calamares'] }])[0]),
	[['1 tray', 'Escabeche'], ['10 pcs', 'Calamares']]);

// Keys: same whatever order the rows come in, unique even for the same package twice.
const twice = [{ name: 'P1 Package (Bilao) [Dessert: Fruit Salad]', quantity: 1 }, { name: 'P1 Package (Bilao)', quantity: 1 }];
assert.deepEqual(keys(twice), keys([...twice].reverse()));
assert.equal(new Set(keys(twice)).size, 14);

// Editing the order: picking the dessert only changes the dessert; a new quantity unticks that dish.
const before = keys([{ name: 'P1 Package (Bilao)', quantity: 1 }]);
const after = keys([{ name: 'P1 Package (Bilao) [Dessert: Fruit Salad]', quantity: 1 }]);
assert.equal(after.filter(k => !before.includes(k)).length, 1);
assert.notDeepEqual(keys([{ name: 'Lumpia Shanghai (100pcs)', quantity: 1 }]), keys([{ name: 'Lumpia Shanghai (100pcs)', quantity: 2 }]));

assert.deepEqual(buildOrderChecklist([]), []);

// "Delivery confirmed" switch: Dec 24 and Dec 31 only, any year, never for pickups.
const confirm = (deliveryDateTime, fulfillmentType = 'Delivery') => needsDeliveryConfirm({ deliveryDateTime, fulfillmentType });
assert.deepEqual(['2026-12-24T09:00', '2026-12-31T23:30', '2027-12-24T09:00'].map(d => confirm(d)), [true, true, true]);
assert.deepEqual(['2026-12-23T23:59', '2026-12-25T00:00', '2026-11-24T09:00', '', null].map(d => confirm(d)), [false, false, false, false, false]);
assert.equal(confirm('2026-12-24T09:00', 'Pickup'), false);

// Those two days are never completed by the clock (past years, so the time has passed); other days are.
assert.deepEqual(['2025-12-24 09:00', '2025-12-31T09:00', '2025-12-25 09:00'].map(d => scheduledStatusAllows(d, 'Completed')), [false, false, true]);
assert.equal(scheduledStatusAllows('2025-12-24 09:00', 'Preparing'), true);
console.log('Prep checklist: all good');
