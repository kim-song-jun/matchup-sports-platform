'use client';

import { useState } from 'react';
import { CreateField } from '@/components/v1-ui/create-form-fields';
import { sanitizeWonInput, wonFromInput } from '@/lib/won-amount';

/**
 * Won amount input over a numeric draft value. The typed text is kept locally so the field can be empty
 * (the draft holds 0) and can't hold a sign or a decimal point; a value that changes from outside
 * (restored draft, edit load) replaces the typed text.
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
  value: number;
  error?: string;
  description?: string;
  onChange: (value: number) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const shown = typed !== null && wonFromInput(typed) === value ? typed : String(value);
  return (
    <CreateField
      id={id}
      label={label}
      value={shown}
      suffix="원"
      inputMode="numeric"
      error={error}
      description={description}
      onChange={(raw) => {
        const next = sanitizeWonInput(raw);
        if (next === null) return;
        setTyped(next);
        onChange(wonFromInput(next));
      }}
    />
  );
}
