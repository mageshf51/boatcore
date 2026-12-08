import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { emptySnapshot, type User } from '../shared/models.ts';
import {
  upsert,
  addPayment,
  completeTrip,
  settlementFor,
} from '../api/src/services/business-service.ts';
import { assignExpenses } from '../api/src/services/expense-assignment-service.ts';
import { normalizeSnapshot } from '../shared/normalize-snapshot.ts';

const user: User = { id: randomUUID(), name: 'Expense operator', role: 'operator' };
function setup() {
  const state = emptySnapshot();
  const boat = upsert(state, user, 'boats', { name: 'Test boat' });
  const crew = upsert(state, user, 'crew', { name: 'Crew', serial: 1 });
  const product = upsert(state, user, 'products', { name: 'Diesel', unit: 'litre' });
  const trip = upsert(state, user, 'trips', {
    boatId: boat.id,
    name: 'Actual voyage',
    departure: '2026-12-11',
    crewIds: [crew.id],
  });
  return { state, boat, crew, product, trip };
}
test('pre-trip expense retains its date, bill, payments and ID when assigned; settlement counts it once', () => {
  const { state, boat, product, trip } = setup();
  const attachmentId = randomUUID();
  (state as any).attachments = [{ id: attachmentId, userId: user.id }];
  let expense = upsert(state, user, 'expenses', {
    boatId: boat.id,
    tripId: null,
    date: '2026-12-09',
    productId: product.id,
    quantity: '10',
    unitPrice: '50',
    initialPaid: '100',
    attachmentId,
  });
  expense = addPayment(state, user, expense.id, {
    amount: '150',
    date: '2026-12-10',
    version: expense.version,
  });
  const original = structuredClone(expense);
  assert.equal(settlementFor(state, trip).expenses, '0.00');
  const [assigned] = assignExpenses(state, user, trip.id, {
    tripVersion: trip.version,
    expenses: [{ id: expense.id, version: expense.version }],
  });
  assert.equal(assigned.id, original.id);
  assert.equal(assigned.createdAt, original.createdAt);
  assert.equal(assigned.date, '2026-12-09');
  assert.equal(assigned.attachmentId, attachmentId);
  assert.deepEqual(assigned.payments, original.payments);
  assert.equal(state.entities.expenses.length, 1);
  assert.equal(settlementFor(state, trip).expenses, '500.00');
  assert.throws(
    () =>
      assignExpenses(state, user, trip.id, {
        tripVersion: trip.version,
        expenses: [{ id: expense.id, version: assigned.version }],
      }),
    /already been assigned/,
  );
  assert.equal(settlementFor(state, trip).expenses, '500.00');
  assert(state.audit.some((a) => a.after?.id === assigned.id && a.after?.tripId === trip.id));
  // A valid pre-departure expense must not prevent correcting the true departure date.
  upsert(state, user, 'trips', { ...trip, departure: '2026-12-12' }, trip.id);
});
test('assignment rejects wrong boats, stale records and archived trips atomically', () => {
  const { state, boat, product, trip } = setup();
  const other = upsert(state, user, 'boats', { name: 'Other boat' });
  const expense = (boatId: string) =>
    upsert(state, user, 'expenses', {
      boatId,
      date: '2026-12-09',
      productId: product.id,
      quantity: '1',
      unitPrice: '100',
    });
  const a = expense(boat.id),
    b = expense(other.id);
  const body = {
    tripVersion: trip.version,
    expenses: [a, b].map((e) => ({ id: e.id, version: e.version })),
  };
  const before = structuredClone(state);
  assert.throws(() => assignExpenses(state, user, trip.id, body), /same boat/);
  assert.deepEqual(state, before);
  assert.throws(
    () =>
      assignExpenses(state, user, trip.id, {
        tripVersion: trip.version,
        expenses: [{ id: a.id, version: 0 }],
      }),
    /changed/,
  );
  assert.deepEqual(state, before);
  assert.throws(
    () => assignExpenses(state, { ...user, role: 'guest' }, trip.id, body),
    /read only/,
  );
  assert.throws(
    () =>
      assignExpenses(state, { ...user, role: 'operator' }, trip.id, { ...body, tripVersion: 0 }),
    /Trip changed/,
  );
  trip.completed = true;
  assert.throws(() => assignExpenses(state, user, trip.id, body), /archived/);
});
test('new expenses can precede departure; later-than-return costs and changing linked trips remain blocked', () => {
  const { state, boat, product, trip } = setup();
  let expense = upsert(state, user, 'expenses', {
    boatId: boat.id,
    tripId: trip.id,
    date: '2026-12-09',
    productId: product.id,
    quantity: '1',
    unitPrice: '100',
  });
  upsert(state, user, 'trips', { ...trip, returnDate: '2026-12-15' }, trip.id);
  assert.throws(
    () => upsert(state, user, 'expenses', { ...expense, date: '2026-12-16' }, expense.id),
    /return date/,
  );
  assert.throws(
    () => upsert(state, user, 'expenses', { ...expense, tripId: null }, expense.id),
    /another trip/,
  );
  assert.throws(
    () =>
      upsert(state, user, 'expenses', {
        date: '2026-12-09',
        productId: product.id,
        quantity: '1',
        unitPrice: '100',
      }),
    /active boat/,
  );
  state.settings.fieldVisibility.operator = ['operations'];
  assert.throws(
    () =>
      assignExpenses(state, user, trip.id, {
        tripVersion: trip.version,
        expenses: [{ id: expense.id, version: expense.version }],
      }),
    /already been assigned|Finance access/,
  );
});
test('legacy normalization adds an empty boat master without changing old trip or expense data', () => {
  const { state } = setup();
  const previous = structuredClone(state.entities.trips);
  delete (state.entities as any).boats;
  normalizeSnapshot(state);
  assert.deepEqual(state.entities.boats, []);
  assert.deepEqual(state.entities.trips, previous);
});
