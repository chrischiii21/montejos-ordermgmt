// Offline test for the Prep List dish totals (src/lib/prep-list.ts): packages broken into dishes,
// added to the same dish ordered alone, Lechon Belly sizes, tray halves, and the noon split.
// Run: node scripts/test-prep-list.mjs   (Node 23.6+ runs the .ts imports directly)
import assert from 'node:assert/strict';
import { buildDishTotals, splitByHalfDay, groupByHour } from '../src/lib/prep-list.ts';

const totals = buildDishTotals([
	{ id: 'a', items: [{ name: 'P2 Package (Bilao) [Dessert: Fruit Salad]', quantity: 2 }, { name: 'Lechon Belly (4 Kilos)', quantity: 1 }] },
	{ id: 'b', items: [{ name: 'Lechon Belly (5 Kilos)', quantity: 1 }, { name: 'Escabeche (Tray) (Half Tray)', quantity: 1 }, { name: 'Escabeche (Tray) (Full Tray)', quantity: 1 }, { name: 'Fruit Salad (Tray)', quantity: 1 }] },
	{ id: 'c', items: [{ name: '1 Whole Lechon Baboy', quantity: 1, price: 15999 }, { name: 'P1 Package (Bilao)', quantity: 1 }] },
]);
const get = dish => totals.find(t => t.dish === dish);

// Bellies from packages (2× P2 = 2× 3 kilos) and on their own (4 + 5 kilos) are one line, with sizes.
assert.deepEqual(get('Lechon Belly').amounts, ['15 kilos']);
assert.equal(get('Lechon Belly').sizes, '1× 5 kilos · 1× 4 kilos · 2× 3 kilos');
assert.equal(get('Lechon Belly').orderCount, 2);
// Half + full tray; package dessert + the same dessert ordered alone.
assert.deepEqual(get('Escabeche').amounts, ['1½ trays']);
assert.deepEqual(get('Fruit Salad').amounts, ['3 trays']);
// Set A's "Bam-e" and the bilao "Bam-i" are the same dish: 1 + ½ + ½ + ½ trays.
assert.deepEqual(get('Special Bam-i').amounts, ['2½ trays']);
// Different units for one dish are listed side by side: ½ kilo ×3 from bilaos + 1 tray from Set A.
assert.deepEqual(get('Buttered Shrimps').amounts, ['1½ kilos', '1 tray']);
// No dessert picked yet is called out, not counted as a dish named "Chosen Dessert".
assert.deepEqual(get('Dessert (not picked yet)').amounts, ['1 tray']);
assert.equal(get('Chosen Dessert'), undefined);

// Noon split and hour groups.
const os = [{ deliveryDateTime: '2026-12-22T11:59' }, { deliveryDateTime: '2026-12-22T12:00' }, { deliveryDateTime: '2026-12-22T12:30' }, { deliveryDateTime: '2026-12-22' }];
const h = splitByHalfDay(os);
assert.deepEqual([h.morning.length, h.afternoon.length, h.unset.length], [1, 2, 1]);
assert.deepEqual(groupByHour(os).map(g => [g.hour, g.orders.length]), [[-1, 1], [11, 1], [12, 2]]);

console.log('prep-list: all checks passed');

// A dessert tray sold alone and the same dessert chosen for a bilao are one line.
const d = buildDishTotals([
	{ id: 'x', items: [{ name: 'Buko Pandan (Tray)', quantity: 1 }, { name: 'P2 Package (Bilao) [Dessert: Creamy Buko Pandan]', quantity: 1 }] },
]);
assert.deepEqual(d.find(t => t.dish === 'Creamy Buko Pandan')?.amounts, ['2 trays']);
assert.equal(d.find(t => t.dish === 'Buko Pandan'), undefined);
console.log('prep-list: dessert names merged');
