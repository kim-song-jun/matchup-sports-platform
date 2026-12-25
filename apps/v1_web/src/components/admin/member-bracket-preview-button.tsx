'use client';
import { useId, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { v1Post } from '@/lib/api-client';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { AdminButton } from './admin-button';

export function MemberBracketPreviewButton({ userId, enabled }: { userId: string; enabled: boolean }) {
  const canWrite = useAdminCanWrite();
  const router = useRouter();
  const inputId = useId();
  const reasonId = useId();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [reason, setReason] = useState('');
  const [validation, setValidation] = useState('');

  if (!canWrite || !enabled) return null;
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    try {
      const parsed = new URL(url, window.location.origin);
      if (!['https:', 'http:'].includes(parsed.protocol) ||
        ![window.location.host, 'teameet.co.kr', 'alpha.teameet.co.kr'].includes(parsed.host)) throw new Error();
      const match = parsed.pathname.match(/^\/tournaments\/([0-9a-f-]{36})\/bracket\/?$/i);
      if (!match) throw new Error();
      if (reason.trim().length < 5) { setValidation('확인 사유를 5자 이상 입력해 주세요.'); return; }
      const allowed = new URLSearchParams();
      for (const key of ['tab', 'schedulePhase', 'scheduleGroup', 'scheduleFinal', 'teamScope', 'schedule']) {
        const value = parsed.searchParams.get(key); if (value) allowed.set(key, value);
      }
      const filters = allowed.size ? '?' + allowed.toString() : '';
      setValidation('');
      setPending(true);
      setError(null);
      try {
        const { previewId } = await v1Post<{ previewId: string }>(
          `/admin/users/${userId}/bracket-preview`, { tournamentId: match[1], reason: reason.trim() });
        router.push(`/admin/users/${userId}/bracket-preview/${previewId}${filters}`);
      } catch (requestError) { setError(requestError); } finally { setPending(false); }
    } catch { setValidation('확인할 대회의 대진표 링크를 입력해 주세요.'); }
  }
  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-4">
      <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">대진표 화면 조회</h2>
      <p className="mt-2 text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
        선택한 회원의 팀 정보로 대진표를 10분간 조회해요. 확인 사유와 열람 기록이 남아요.
      </p>
      <AdminButton
        type="button"
        variant="secondary"
        className="mt-3 w-full"
        disabled={pending}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        회원 화면으로 보기
      </AdminButton>
      {open ? (
        <form onSubmit={submit} className="mt-4 flex flex-col gap-3 border-t border-[var(--list-row-border)] pt-4">
          <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">회원의 기기 상태는 재현하지 않아요.</p>
          <label htmlFor={inputId} className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]">대진표 링크</label>
          <input
            id={inputId}
            className="h-[40px] rounded-xl border border-transparent bg-[var(--surface-soft)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus:border-[var(--blue500)] focus:bg-[var(--card-surface)] focus:outline-none focus:ring-2 focus:ring-blue-500/15"
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="확인할 대진표 주소를 붙여 넣어 주세요"
          />
          <label htmlFor={reasonId} className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]">확인 사유</label>
          <textarea
            id={reasonId}
            rows={2}
            className="rounded-xl border border-transparent bg-[var(--surface-soft)] px-3 py-2.5 text-[length:var(--font-size-input)] text-[var(--text-strong)] focus:border-[var(--blue500)] focus:bg-[var(--card-surface)] focus:outline-none focus:ring-2 focus:ring-blue-500/15"
            required
            minLength={5}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          {validation || error !== null ? (
            <p role="alert" className="text-[length:var(--font-size-caption)] text-[var(--red700)]">
              {validation || extractOperatorErrorMessage(error, '조회 화면을 열지 못했어요.')}
            </p>
          ) : null}
          <AdminButton type="submit" variant="primary" size="sm" disabled={pending}>
            {pending ? '여는 중…' : '대진표 조회'}
          </AdminButton>
        </form>
      ) : null}
    </section>
  );
}
