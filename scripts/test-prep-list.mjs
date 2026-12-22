// Offline test for the Prep List dish totals (src/lib/prep-list.ts): packages broken into dishes,
// added to the same dish ordered alone, Lechon Belly sizes, tray halves, and the noon split.
// Run: node scripts/test-prep-list.mjs   (Node 23.6+ runs the .ts imports directly)
import assert from 'node:assert/strict';
import { buildDishTotals, buildPrepSections, splitByHalfDay, groupByHour } from '../src/lib/prep-list.ts';

const totals = buildDishTotals([
	{ id: 'a', items: [{ name: 'P2 Package (Bilao) [Dessert: Fruit Salad]', quantity: 2 }, { name: 'Lechon Belly (4 Kilos)', quantity: 1 }] },
	{ id: 'b', items: [{ name: 'Lechon Belly (5 Kilos)', quantity: 1 }, { name: 'Escabeche (Tray) (Half Tray)', quantity: 1 }, { name: 'Escabeche (Tray) (Full Tray)', quantity: 1 }, { name: 'Fruit Salad (Tray)', quantity: 1 }] },
	{ id: 'c', items: [{ name: '1 Whole Lechon Baboy', quantity: 1, price: 15999 }, { name: 'P1 Package (Bilao)', quantity: 1 }] },
]);
const get = dish => totals.find(t => t.dish === dish);

// Bellies from packages (2× P2 = 2× 3 kilos) and on their own (4 + 5 kilos) are one line, with sizes.
assert.deepEqual(get('Lechon Belly').amounts, ['15 kilos']);
assert.deepEqual(get('Lechon Belly').sizes, ['1× 5 kilos', '1× 4 kilos', '2× 3 kilos']);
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

// Sections: lechon from everywhere on top, then the rest of each package kind, trays alone, combos.
const sec = buildPrepSections([
	{ id: 'a', items: [{ name: 'P2 Package (Bilao) [Dessert: Fruit Salad]', quantity: 2 }, { name: 'Lechon Belly (4 Kilos)', quantity: 1 }, { name: 'Lumpia Shanghai (100pcs)', quantity: 1 }] },
	{ id: 'b', items: [{ name: 'Set C Lechon Package', quantity: 1 }, { name: 'Family Lechon (XS)', quantity: 1 }, { name: 'SEAPORK Combo', quantity: 2 }, { name: 'Escabeche (Tray) (Half Tray)', quantity: 1 }] },
]);
const by = Object.fromEntries(sec.map(x => [x.key, x]));
assert.deepEqual(sec.map(x => x.key), ['lechon', 'bilao', 'set', 'trays', 'combos']);
const dish = (k, n) => by[k].dishes.find(t => t.dish === n);
assert.deepEqual(dish('lechon', 'Lechon Belly').amounts, ['10 kilos']);          // 2× 3 kilos (P2) + 4 kilos alone
assert.deepEqual(dish('lechon', 'Lechon Belly').sizes, ['1× 4 kilos', '2× 3 kilos']);
// Every whole pig on one line, listed by size: one sold alone, one in Set C (its size varies per order).
assert.deepEqual(dish('lechon', 'Whole Lechon').amounts, ['2 whole']);
assert.deepEqual(dish('lechon', 'Whole Lechon').sizes, ['1× Family Lechon (XS) · 13–14 kilos cooked', '1× from Set C · size not set']);
assert.equal(dish('lechon', 'Lechon Baboy'), undefined);
assert.equal(dish('bilao', 'Lechon Belly'), undefined);                           // not repeated under the package
assert.deepEqual(dish('bilao', 'Lumpia Shanghai').amounts, ['60 pcs']);           // bilao "Pork Lumpia", counted apart from trays
assert.deepEqual(dish('set', 'Lumpia Shanghai').amounts, ['200 pcs']);
assert.deepEqual(dish('trays', 'Lumpia Shanghai').amounts, ['100 pcs']);
assert.deepEqual(dish('trays', 'Escabeche').amounts, ['½ tray']);
assert.deepEqual(dish('combos', 'Seapork Combo').amounts, ['2×']);
assert.equal(by.bilao.packages, '2× P2');
assert.equal(by.set.packages, '1× Set C');
console.log('prep-list: sections OK');

// A Set whose inclusion was edited to name the pig's size shows that size instead of "size not set".
const named = buildDishTotals([{ id: 'z', items: [{ name: 'Set A Lechon Package', quantity: 1, customInclusions: ['1 whole Jumbo Lechon (M)', '1 tray Diniguan'] }] }]);
assert.deepEqual(named.find(t => t.dish === 'Whole Lechon').sizes, ['1× Jumbo Lechon (M) · 17–18 kilos cooked']);
console.log('prep-list: set lechon size from inclusions');
