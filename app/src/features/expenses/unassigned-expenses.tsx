'use client';
import { useState } from 'react';
import Link from 'next/link';
import type { Entity } from '../../../../shared/models';
import { useWorkspace } from '../../components/providers/workspace-provider';
import { RecordModal } from '../../components/ui/record-modal';
import { Field } from '../../components/ui/form-controls';
import { confirmAction, failure, success } from '../../components/ui/action-feedback';
import { api, inr } from '../../lib/api-client';
import { useT } from '../../lib/translations';

export function UnassignedExpenses({ trip }: { trip: Entity }) {
  const { data } = useWorkspace();
  const t = useT();
  const [open, setOpen] = useState(false);
  if (
    !data ||
    trip.completed ||
    data.user.role === 'guest' ||
    !data.settings.fieldVisibility[data.user.role].some((v) => v === '*' || v === 'finance')
  )
    return null;
  const count = data.entities.expenses.filter((e) => !e.tripId && e.boatId === trip.boatId).length;
  if (!trip.boatId)
    return (
      <div className="notice">
        {t('Choose a boat for this trip first')} ·{' '}
        <Link href={`/trips/${trip.id}/edit`}>{t('Edit')}</Link>
      </div>
    );
  if (!count) return null;
  return (
    <div className="notice assignment-notice">
      <span>
        {t('Trip not assigned')}: <strong>{count}</strong> ·{' '}
        {data.entities.boats.find((b) => b.id === trip.boatId)?.name}
      </span>
      <button className="button small" type="button" onClick={() => setOpen(true)}>
        {t('Attach expenses')}
      </button>
      {open && <ExpenseAssignmentDialog trip={trip} onClose={() => setOpen(false)} />}
    </div>
  );
}

export function AssignExpenseButton({ expense }: { expense: Entity }) {
  const [open, setOpen] = useState(false);
  const t = useT();
  return (
    <>
      <button className="text-button" onClick={() => setOpen(true)}>
        {t('Assign trip')}
      </button>
      {open && <ExpenseAssignmentDialog expense={expense} onClose={() => setOpen(false)} />}
    </>
  );
}

function ExpenseAssignmentDialog({
  trip: initialTrip,
  expense,
  onClose,
}: {
  trip?: Entity;
  expense?: Entity;
  onClose: () => void;
}) {
  const { data, refresh } = useWorkspace();
  const t = useT();
  const [tripId, setTripId] = useState(initialTrip?.id || '');
  const [selected, setSelected] = useState<string[]>(expense ? [expense.id] : []);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  if (!data) return null;
  const boatId = initialTrip?.boatId || expense?.boatId;
  const trip = data.entities.trips.find((v) => v.id === tripId);
  const rows = data.entities.expenses.filter(
    (e) => !e.tripId && e.boatId === boatId && (!expense || e.id === expense.id),
  );
  const visible = rows.filter((e) =>
    JSON.stringify([
      e.date,
      e.notes,
      e.supplier,
      data.entities.products.find((p) => p.id === e.productId)?.name,
    ])
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  async function attach(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !trip || !selected.length) return;
    setBusy(true);
    const body = {
      tripVersion: trip.version,
      expenses: rows
        .filter((e) => selected.includes(e.id))
        .map((e) => ({ id: e.id, version: e.version })),
    };
    try {
      if (!body.expenses.length) throw new Error(t('No matching records'));
      if (!(await confirmAction(t('Attach expenses?'), `${body.expenses.length} · ${trip.name}`)))
        return;
      await api(`/trips/${trip.id}/expenses`, { method: 'POST', body: JSON.stringify(body) });
      await refresh();
      onClose();
      await success(t('Saved successfully'));
    } catch (e: any) {
      await failure(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <RecordModal title="Attach expenses" busy={busy} onClose={onClose}>
      <form onSubmit={attach}>
        <Field label="Trip">
          <select
            required
            value={tripId}
            disabled={!!initialTrip}
            onChange={(e) => setTripId(e.target.value)}
          >
            <option value="">{t('Select trip')}</option>
            {data.entities.trips
              .filter((v) => !v.completed && v.boatId === boatId)
              .map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
          </select>
        </Field>
        <p className="notice">{t('Original expense dates, bills and payments are retained.')}</p>
        <div className="search-box">
          <input
            aria-label={t('Search expenses')}
            placeholder={t('Search expenses')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <label className="crew-check">
          <input
            type="checkbox"
            checked={!!visible.length && visible.every((e) => selected.includes(e.id))}
            onChange={(e) =>
              setSelected(
                e.target.checked
                  ? [...new Set([...selected, ...visible.map((v) => v.id)])]
                  : selected.filter((id) => !visible.some((v) => v.id === id)),
              )
            }
          />
          {t('Select all')}
        </label>
        <div className="assignment-list">
          {visible.map((e) => (
            <label className="crew-check" key={e.id}>
              <input
                type="checkbox"
                checked={selected.includes(e.id)}
                onChange={(event) =>
                  setSelected(
                    event.target.checked
                      ? [...selected, e.id]
                      : selected.filter((id) => id !== e.id),
                  )
                }
              />
              <span>
                {data.entities.products.find((p) => p.id === e.productId)?.name} · {inr(e.amount)}
                <small className="row-subtitle">
                  {e.date} · {e.supplier || e.notes}
                </small>
              </span>
            </label>
          ))}
        </div>
        {!visible.length && <p>{t('No matching records')}</p>}
        <div className="form-actions">
          <button type="button" className="button secondary" disabled={busy} onClick={onClose}>
            {t('Cancel')}
          </button>
          <button className="button" disabled={busy || !tripId || !selected.length}>
            {t('Attach expenses')}
          </button>
        </div>
      </form>
    </RecordModal>
  );
}
