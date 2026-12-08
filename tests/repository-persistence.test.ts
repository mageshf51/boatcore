import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { seed } from '../api/src/services/seed-service.ts';
import { addAdvance, saveWages } from '../api/src/services/crew-payable-service.ts';
import { crewLedger, advanceRevision } from '../shared/crew-ledger.ts';
import { upsert } from '../api/src/services/business-service.ts';
import { assignExpenses } from '../api/src/services/expense-assignment-service.ts';
test('persistent adapter saves crew advances across restart, serializes writes and rolls back failure', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'boatcore-ledger-'));
  const previous = process.cwd();
  process.env.DATA_MODE = 'demo';
  process.chdir(directory);
  const { createRepository } = await import('../api/src/repositories/state-repository.ts');
  let repo = await createRepository();
  try {
    await repo.transaction((s) => seed(s, true, true));
    let state = await repo.read();
    const crewId = state.entities.crew[0].id;
    const user = { id: state.users[0].id, name: state.users[0].name, role: 'operator' as const };
    await Promise.all(
      ['100', '50'].map((amount) =>
        repo.transaction((s) =>
          addAdvance(s, user, { crewId, date: '2026-11-19', amount, notes: 'Adapter test' }),
        ),
      ),
    );
    await assert.rejects(
      repo.transaction((s) => {
        addAdvance(s, user, { crewId, date: '2026-11-19', amount: '999' });
        throw Error('Rollback test');
      }),
      /Rollback test/,
    );
    await repo.close();
    repo = await createRepository();
    state = await repo.read();
    assert.equal(state.entities.advances.length, 2);
    assert.equal(crewLedger(state).crew.find((c) => c.crewId === crewId)!.advance, '150.00');
    assert.equal(state.audit.filter((a) => a.kind === 'advances').length, 2);
    const batch = await repo.transaction((s) =>
      saveWages(s, user, {
        date: '2026-11-19',
        paymentDate: '2026-11-19',
        paymentMode: 'net',
        advanceRevisions: { [crewId]: advanceRevision(s, crewId) },
        members: [{ crewId, amount: '300', paid: true }],
      }),
    );
    const active = state.entities.trips.find((t) => !t.completed)!;
    const expense = await repo.transaction((s) =>
      upsert(s, user, 'expenses', {
        boatId: active.boatId,
        date: '2026-11-03',
        productId: s.entities.products[0].id,
        quantity: '1',
        unitPrice: '100',
        initialPaid: '20',
      }),
    );
    await repo.transaction((s) =>
      assignExpenses(s, user, active.id, {
        tripVersion: active.version,
        expenses: [{ id: expense.id, version: expense.version }],
      }),
    );
    await repo.close();
    repo = await createRepository();
    state = await repo.read();
    assert(!crewLedger(state).pending.some((r) => r.sourceId === batch.id));
    const payment = state.entities.crewPayments.find((p) => p.sourceId === batch.id)!;
    assert.equal(payment.amount, '150.00');
    assert.equal(payment.appliedAdvance, '150.00');
    assert.equal(state.entities.expenses.find((e) => e.id === expense.id)!.tripId, active.id);
    assert.equal(state.entities.expenses.find((e) => e.id === expense.id)!.date, '2026-11-03');
    assert.equal(
      state.entities.expenses.find((e) => e.id === expense.id)!.payments[0].amount,
      '20.00',
    );
  } finally {
    await repo.close();
    process.chdir(previous);
    await rm(directory, { recursive: true, force: true });
  }
});
