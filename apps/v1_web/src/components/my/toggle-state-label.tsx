/**
 * The ON/OFF text beside a settings switch. The "on" colour is blue700, not blue500: blue500 is
 * 3.71:1 on a white card, below the 4.5:1 that 12px text needs, while blue700 flips to a light
 * blue in dark mode and stays above it.
 */
export function ToggleStateLabel({ on, pending = false }: { on: boolean; pending?: boolean }) {
  return (
    <span
      className="tm-text-caption"
      style={{ minWidth: 24, textAlign: 'right', color: on ? 'var(--blue700)' : 'var(--text-caption)' }}
      aria-hidden="true"
    >
      {pending ? '···' : on ? 'ON' : 'OFF'}
    </span>
  );
}
