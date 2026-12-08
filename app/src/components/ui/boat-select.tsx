'use client';
import { useState } from 'react';
import Swal from 'sweetalert2';
import { Plus } from 'lucide-react';
import { useWorkspace } from '../providers/workspace-provider';
import { Field } from './form-controls';
import { failure } from './action-feedback';
import { api } from '../../lib/api-client';
import { useT } from '../../lib/translations';

export function BoatSelect({
  value,
  onChange,
  disabled = false,
}: {
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  const { data, refresh } = useWorkspace();
  const t = useT();
  const [busy, setBusy] = useState(false);
  async function addBoat() {
    setBusy(true);
    try {
      const result = await Swal.fire({
        title: t('Add boat'),
        input: 'text',
        inputLabel: t('Boat name'),
        showCancelButton: true,
        confirmButtonText: t('Save'),
        confirmButtonColor: '#242625',
        inputValidator: (name) => (!name.trim() ? t('Boat name') : undefined),
      });
      if (!result.isConfirmed) return;
      const boat = await api('/records/boats', {
        method: 'POST',
        body: JSON.stringify({ name: result.value, active: true }),
      });
      await refresh();
      onChange(boat.id);
    } catch (e: any) {
      await failure(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <Field label="Boat">
        <select
          required
          value={value || ''}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">{t('Choose boat')}</option>
          {data?.entities.boats
            .filter((b) => b.active || b.id === value)
            .map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
        </select>
      </Field>
      {!disabled && data?.user.role !== 'guest' && (
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={() => void addBoat()}
        >
          <Plus size={14} />
          {t('Add boat')}
        </button>
      )}
    </div>
  );
}
