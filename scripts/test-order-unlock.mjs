// Checks the "already filled up" lock on the order link: the order key, the first name shown, and
// the last-4-digits unlock with its wrong-try limit. No network: Supabase is faked.
// Run: node scripts/test-order-unlock.mjs
import assert from 'node:assert/strict';
process.env.ORDER_LINK_SECRET = 'test-secret';
const { getOrderKey, isValidOrderKey, getOrderSignature, firstName } = await import('../src/lib/order-access.ts');
const { contactLast4, tryUnlock, MAX_TRIES, BLOCK_MINUTES } = await import('../src/lib/order-unlock.ts');

// The order key is not the link signature, and only fits its own order.
const key = getOrderKey('ORD-101');
assert.notEqual(key, getOrderSignature('ORD-101'), 'link signature alone does not open the details');
assert.ok(isValidOrderKey('ORD-101', key));
assert.ok(!isValidOrderKey('ORD-102', key), 'key of another order');
assert.ok(!isValidOrderKey('ORD-101', ''));
assert.ok(!isValidOrderKey('ORD-101', null));

// First name only.
assert.equal(firstName('  Juan Dela Cruz '), 'Juan');
assert.equal(firstName(''), '');
assert.equal(firstName(null), '');

assert.equal(contactLast4('0917 123 4567'), '4567');
assert.equal(contactLast4('+63 917-123-4567'), '4567');
assert.equal(contactLast4('12'), null);
assert.equal(contactLast4(null), null);

// Fake app_settings table.
const store = new Map();
const db = {
	from: () => ({
		select: () => ({ eq: (_c, k) => ({ maybeSingle: async () => ({ data: store.has(k) ? { value: store.get(k) } : null }) }) }),
		upsert: async row => { store.set(row.key, row.value); },
		delete: () => ({ eq: async (_c, k) => { store.delete(k); } })
	})
};
const contact = '09171234567';
let now = Date.parse('2026-12-22T12:00:00+08:00');

assert.deepEqual(await tryUnlock(db, 'ORD-1', contact, '4567', now), { ok: true });
assert.deepEqual(await tryUnlock(db, 'ORD-1', '', '4567', now), { ok: false, reason: 'no_contact' });
assert.equal((await tryUnlock(db, 'ORD-1', contact, 4567, now)).reason, 'wrong', 'number, not string');

// Wrong tries count down, then block — even the right digits — until the block runs out.
store.clear();
for (let i = 1; i < MAX_TRIES; i++) {
	assert.deepEqual(await tryUnlock(db, 'ORD-1', contact, '0000', now), { ok: false, reason: 'wrong', triesLeft: MAX_TRIES - i });
}
assert.deepEqual(await tryUnlock(db, 'ORD-1', contact, '0000', now), { ok: false, reason: 'blocked', minutes: BLOCK_MINUTES });
assert.equal((await tryUnlock(db, 'ORD-1', contact, '4567', now + 60000)).reason, 'blocked', 'right digits while blocked');
assert.equal((await tryUnlock(db, 'ORD-2', contact, '4567', now)).ok, true, 'other orders unaffected');

now += BLOCK_MINUTES * 60000 + 1;
assert.deepEqual(await tryUnlock(db, 'ORD-1', contact, '0000', now), { ok: false, reason: 'wrong', triesLeft: MAX_TRIES - 1 }, 'fresh count after the block');
assert.deepEqual(await tryUnlock(db, 'ORD-1', contact, '4567', now), { ok: true });
assert.ok(!store.has('order_unlock:ORD-1'), 'success clears the count');

console.log('order unlock: all checks passed');
