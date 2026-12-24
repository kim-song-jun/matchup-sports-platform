import { SECOND_YELLOW_RED_LABEL } from '@/lib/second-yellow-red';

/** 옐로 2장이라 자동으로 붙은 퇴장 한 줄. 따로 지울 수 없고 옐로를 따라간다. */
export function SendOffRow({ playerName }: { readonly playerName: string }) {
  return (
    <div role="status" className="flex items-center gap-3 rounded-2xl bg-[var(--tint-red)] px-4 py-3">
      <span aria-hidden="true" className="relative h-2.5 w-4 shrink-0">
        <span className="absolute left-1.5 top-0 h-2.5 w-2.5 rounded-full bg-[var(--red500)]" />
        <span className="absolute left-0 top-0 h-2.5 w-2.5 rounded-full bg-[var(--yellow500)] ring-2 ring-[var(--card-surface)]" />
      </span>
      <div className="min-w-0">
        <p className="break-keep text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">
          {SECOND_YELLOW_RED_LABEL} · {playerName}
        </p>
        <p className="tm-text-caption break-keep text-[var(--text-body)]">
          옐로 2장이라 자동으로 넣었어요. 옐로를 지우면 같이 빠져요.
        </p>
      </div>
    </div>
  );
}
