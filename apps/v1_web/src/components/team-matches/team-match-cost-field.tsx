'use client';

import { useState } from 'react';
import { CreateField } from '@/components/v1-ui/create-form-fields';
import { isWonAmount, sanitizeWonInput, wonFromInput } from '@/lib/won-amount';

/**
 * Won amount input over a numeric draft value. The typed text is kept locally so
 * it can't gain a sign or a decimal point; a value that changes from outside
 * (restored draft, edit load) replaces the typed text. A restored draft may already hold an invalid
 * amount (e.g. -5000): deleting characters from it is allowed so the user can repair it, and the step
 * validation keeps blocking until it is valid.
 */
export function WonAmountField({
  id,
  label,
  value,
  error,
  description,
  onChange,
}: {
  id: string;
  label: string;
  value: number | null;
  error?: string;
  description?: string;
  onChange: (value: number | null) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const shown = typed !== null && Object.is(wonFromInput(typed), value) ? typed : value !== null && Number.isFinite(value) ? String(value) : '';
  return (
    <CreateField
      id={id}
      label={label}
      value={shown}
      suffix="원"
      placeholder="안 적으면 미정"
      inputMode="numeric"
      error={error}
      description={description}
      onChange={(raw) => {
        const next = sanitizeWonInput(raw);
        if (next !== null) {
          setTyped(next);
          onChange(wonFromInput(next));
          return;
        }
        if (sanitizeWonInput(shown) !== null || raw.length >= shown.length) return;
        const repaired = wonFromInput(raw);
        setTyped(repaired !== null && isWonAmount(repaired) ? String(repaired) : raw);
        onChange(repaired);
      }}
    />
  );
}
