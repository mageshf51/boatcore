'use client';
import { useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { Decimal } from 'decimal.js';
import Swal from 'sweetalert2';
import type { Entity } from '../../../../shared/models';
import { advanceRevision, outstandingAdvance } from '../../../../shared/crew-ledger';
import { useWorkspace } from '../../components/providers/workspace-provider';
import { Field, Switch } from '../../components/ui/form-controls';
import { RecordModal } from '../../components/ui/record-modal';
import { confirmAction, failure, success } from '../../components/ui/action-feedback';
import { api, inr, today } from '../../lib/api-client';
import { useT } from '../../lib/translations';
export function WageForm({ existing, onClose }: { existing?: Entity; onClose: () => void }) {
  const { data, refresh } = useWorkspace(),
    t = useT(),
    [date, setDate] = useState(existing?.date || today()),
    [notes, setNotes] = useState(existing?.notes || ''),
    [query, setQuery] = useState(''),
    [uniform, setUniform] = useState('300'),
    [members, setMembers] = useState<Record<string, string>>(
      Object.fromEntries((existing?.members || []).map((m: any) => [m.crewId, m.amount])),
    ),
    [paidIds, setPaidIds] = useState<string[]>([]),
    [paymentDate, setPaymentDate] = useState(today()),
    [paymentMode, setPaymentMode] = useState<'full' | 'net'>('full'),
    [busy, setBusy] = useState(false);
  if (!data) return null;
  const paid = (id: string) =>
    Boolean(
      existing &&
      data.crewLedger.payments.some(
        (p) => p.sourceType === 'wage' && p.sourceId === existing.id && p.crewId === id,
      ),
    );
  const crew = data.entities.crew
      .filter((c) => c.active || members[c.id] !== undefined)
      .sort((a, b) => a.serial - b.serial),
    visible = crew.filter((c) => c.name.toLowerCase().includes(query.toLowerCase()));
  const paying = Object.entries(members).filter(([id]) => paidIds.includes(id) && !paid(id));
  const preview = paying.map(([crewId, amount]) => {
    const advance = outstandingAdvance(data, crewId);
    const recovery = paymentMode === 'net' ? Decimal.min(advance, amount || 0) : new Decimal(0);
    return { crewId, advance, recovery, cash: new Decimal(amount || 0).minus(recovery) };
  });
  const cashTotal = preview.reduce((n, p) => n.plus(p.cash), new Decimal(0));
  const recoveryTotal = preview.reduce((n, p) => n.plus(p.recovery), new Decimal(0));
  async function addCrew() {
    const r = await Swal.fire({
      title: t('Add crew member'),
      input: 'text',
      showCancelButton: true,
      confirmButtonText: t('Save'),
      confirmButtonColor: '#242625',
    });
    if (!r.isConfirmed || !r.value?.trim()) return;
    try {
      const c = await api('/records/crew', {
        method: 'POST',
        body: JSON.stringify({
          name: r.value,
          serial: Math.max(0, ...data!.entities.crew.map((c) => c.serial)) + 1,
          isCaptain: false,
          active: true,
        }),
      });
      await refresh();
      setMembers((v) => ({ ...v, [c.id]: uniform || '0' }));
    } catch (e: any) {
      await failure(e.message);
    }
  }
  return (
    <RecordModal title={existing ? 'Edit wages' : 'Add wages'} onClose={onClose} busy={busy}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          try {
            const body = {
              date,
              notes,
              version: existing?.version,
              paymentDate,
              paymentMode,
              confirmExcess: preview.some((p) => p.advance.gt(members[p.crewId] || 0)),
              advanceRevisions: Object.fromEntries(
                paying.map(([id]) => [id, advanceRevision(data, id)]),
              ),
              members: Object.entries(members).map(([crewId, amount]) => ({
                crewId,
                amount,
                paid: paidIds.includes(crewId),
              })),
            };
            if (paying.length) {
              const confirmation = await Swal.fire({
                title: t('Save wages and record payment?'),
                text: `${t('Crew count')}: ${paying.length} · ${t('Paid amount')}: ${inr(cashTotal.toFixed(2))} · ${t('Advance recovered')}: ${inr(recoveryTotal.toFixed(2))} · ${t('Payment date')}: ${paymentDate}\n${t(paymentMode === 'full' ? 'Full wages are paid; existing advances stay outstanding.' : 'Outstanding advances are deducted from the selected wages.')}`,
                icon: body.confirmExcess ? 'warning' : 'question',
                showCancelButton: true,
                confirmButtonText: t('Save and mark paid'),
                cancelButtonText: t('Cancel'),
                confirmButtonColor: '#242625',
              });
              if (!confirmation.isConfirmed) return;
            } else if (!(await confirmAction(t('Save changes?')))) return;
            await api(`/crew/wages${existing ? `/${existing.id}` : ''}`, {
              method: existing ? 'PUT' : 'POST',
              body: JSON.stringify(body),
            });
            await refresh();
            onClose();
            await success(t('Saved successfully'));
          } catch (e: any) {
            await failure(e.message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="form-grid">
          <Field label="Date">
            <input
              type="date"
              required
              disabled={!!existing && existing.members.some((m: any) => paid(m.crewId))}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          <div>
            <Field label="Common wage">
              <input
                type="number"
                inputMode="decimal"
                min="0.01"
                step="0.01"
                value={uniform}
                onChange={(e) => setUniform(e.target.value)}
              />
            </Field>
            <button
              className="text-button"
              type="button"
              onClick={() =>
                setMembers((v) =>
                  Object.fromEntries(
                    Object.entries(v).map(([id, amount]) => [
                      id,
                      paid(id) ? amount : uniform || '0',
                    ]),
                  ),
                )
              }
            >
              {t('Apply to selected crew')}
            </button>
          </div>
          <div className="form-wide">
            <div className="crew-picker-top">
              <strong>{t('Select crew')}</strong>
              <button className="text-button" type="button" onClick={() => void addCrew()}>
                <Plus size={14} />
                {t('Add crew member')}
              </button>
            </div>
            <div className="search-box">
              <Search size={16} />
              <input
                aria-label={t('Search crew')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('Search crew')}
              />
            </div>
            <label className="crew-check">
              <input
                type="checkbox"
                checked={!!crew.length && crew.every((c) => members[c.id] !== undefined)}
                onChange={(e) => {
                  if (e.target.checked)
                    setMembers((v) =>
                      Object.fromEntries(crew.map((c) => [c.id, v[c.id] ?? (uniform || '0')])),
                    );
                  else
                    setMembers((v) =>
                      Object.fromEntries(Object.entries(v).filter(([id]) => paid(id))),
                    );
                }}
              />
              {t('Select all')}
            </label>
            <div className="wage-crew-list">
              {visible.map((c) => (
                <div className="wage-member" key={c.id}>
                  <label className="crew-check">
                    <input
                      type="checkbox"
                      disabled={paid(c.id)}
                      checked={members[c.id] !== undefined}
                      onChange={(e) =>
                        setMembers((v) => {
                          const n = { ...v };
                          if (e.target.checked) n[c.id] = uniform || '0';
                          else delete n[c.id];
                          return n;
                        })
                      }
                    />
                    {c.name}
                    {paid(c.id) && <span className="badge paid">{t('Paid')}</span>}
                  </label>
                  {members[c.id] !== undefined && (
                    <div className="wage-member-payment">
                      <input
                        aria-label={`${t('Salary')} ${c.name}`}
                        required
                        type="number"
                        inputMode="decimal"
                        min="0.01"
                        step="0.01"
                        disabled={paid(c.id)}
                        value={members[c.id]}
                        onChange={(e) => setMembers((v) => ({ ...v, [c.id]: e.target.value }))}
                      />
                      {!paid(c.id) && (
                        <Switch
                          label="Paid now"
                          checked={paidIds.includes(c.id)}
                          onChange={(value) =>
                            setPaidIds((ids) =>
                              value ? [...ids, c.id] : ids.filter((id) => id !== c.id),
                            )
                          }
                        />
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
          <div className="form-wide">
            <Switch
              label="Mark all selected as paid"
              checked={
                !!Object.keys(members).length &&
                Object.keys(members).every((id) => paid(id) || paidIds.includes(id))
              }
              onChange={(value) =>
                setPaidIds(value ? Object.keys(members).filter((id) => !paid(id)) : [])
              }
            />
          </div>
          {!!paying.length && (
            <>
              <Field label="Payment date">
                <input
                  type="date"
                  required
                  min={date}
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                />
              </Field>
              <Field label="Advance handling">
                <select
                  value={paymentMode}
                  onChange={(e) => setPaymentMode(e.target.value as 'full' | 'net')}
                >
                  <option value="full">{t('Pay full wages; keep advances')}</option>
                  <option value="net">{t('Deduct outstanding advance')}</option>
                </select>
              </Field>
              <p className="notice form-wide">
                {t('Paid amount')}: {inr(cashTotal.toFixed(2))} · {t('Advance recovered')}:{' '}
                {inr(recoveryTotal.toFixed(2))}
              </p>
            </>
          )}
          <div className="form-wide">
            <Field label="Notes">
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
          </div>
        </div>
        <div className="wage-total">
          {t('Total amount')}{' '}
          <strong>
            {inr(
              Object.values(members)
                .reduce((n, v) => n.plus(v || 0), new Decimal(0))
                .toString(),
            )}
          </strong>
        </div>
        <div className="form-actions">
          <button type="button" className="button secondary" disabled={busy} onClick={onClose}>
            {t('Cancel')}
          </button>
          <button className="button" disabled={busy || !Object.keys(members).length}>
            {t(paying.length ? 'Save and mark paid' : 'Save')}
          </button>
        </div>
      </form>
    </RecordModal>
  );
}
