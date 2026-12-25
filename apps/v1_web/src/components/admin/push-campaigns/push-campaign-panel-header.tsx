import type { ReactNode } from 'react';
import { X } from 'lucide-react';

/** Title row shared by the side panels; the drawer shell itself draws no header. */
export function PushCampaignPanelHeader({ title, status, onClose }: { title: string; status?: ReactNode; onClose: () => void }) {
  return (
    <div className="flex items-start justify-between gap-2 pb-4">
      <div className="flex min-w-0 flex-col gap-1.5">
        {status}
        <h2 className="break-words text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">{title}</h2>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label="닫기"
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
      >
        <X size={18} aria-hidden="true" />
      </button>
    </div>
  );
}
