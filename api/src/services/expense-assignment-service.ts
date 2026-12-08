import { z } from 'zod';
import type { Snapshot, User } from '../../../shared/models.ts';
import { upsert } from './business-service.ts';
import { assert, HttpError, requireWrite, tripFor } from './service-utils.ts';

// Assignment updates the original expenses, retaining receipts and attachment IDs.
export function assignExpenses(s: Snapshot, user: User, tripId: string, body: unknown) {
  requireWrite(user);
  if (!s.settings.fieldVisibility[user.role].some((v) => v === '*' || v === 'finance'))
    throw new HttpError(403, 'Finance access required');
  const value = z
    .object({
      tripVersion: z.number().int(),
      expenses: z
        .array(z.object({ id: z.uuid(), version: z.number().int() }))
        .min(1)
        .max(100),
    })
    .parse(body);
  const trip = tripFor(s, tripId);
  if (trip.version !== value.tripVersion) throw new HttpError(409, 'Trip changed; reload');
  assert(!trip.completed, 'Completed trips are archived');
  assert(trip.boatId, 'Choose a boat for this trip first');
  assert(
    new Set(value.expenses.map((e) => e.id)).size === value.expenses.length,
    'Duplicate expense selection',
  );

  const staged = structuredClone(s);
  const assigned = value.expenses.map((selected) => {
    const expense = staged.entities.expenses.find((e) => e.id === selected.id);
    if (!expense) throw new HttpError(404, 'Expense not found');
    if (expense.tripId) throw new HttpError(409, 'Expense has already been assigned');
    assert(expense.boatId === trip.boatId, 'Expense and trip must belong to the same boat');
    return upsert(
      staged,
      user,
      'expenses',
      {
        ...expense,
        version: selected.version,
        tripId,
      },
      expense.id,
    );
  });
  s.entities = staged.entities;
  s.audit = staged.audit;
  return assigned;
}
