'use client';

import { useId, useState } from 'react';
import { Globe } from 'lucide-react';
import { AdminButton, useAdminPageActionItems } from '@/components/admin';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { AlertBanner } from '@/components/v1-ui/primitives';
import { SideSheet } from '@/components/v1-ui/side-sheet';
import { useV1PublishTournamentBracket, useV1UnpublishTournamentBracket } from '@/hooks/admin/use-v1-admin-tournaments';
import { isBracketPublished } from '@/lib/bracket-visibility';
import { formatAdminKstDateTime } from '@/lib/date-utils';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { isoToKstDatetimeLocal, kstDatetimeLocalToIso } from '@/lib/kst-calendar';
import { KNOCKOUT_PHASES, tournamentRoundLabel } from '@/lib/tournament-round-label';
import type { V1AdminBracketFixture, V1AdminBracketGroup, V1TournamentStatus } from '@/types/api';

/** 신청이 끝났는지 — 마감 시각이 지났거나, 마감 시각 전이라도 신청을 수동으로 닫은 상태. */
export function isRegistrationClosed(status: V1TournamentStatus | undefined, deadlineAt: string | null | undefined, now: number = Date.now()): boolean {
  if (status !== undefined && status !== 'draft' && status !== 'open') return true;
  return deadlineAt ? new Date(deadlineAt).getTime() < now : false;
}

/** 공개 시트 머리의 한 줄 요약 — 예: '조별리그 2개 조 · 4강 · 결승, 15경기'. */
export function summarizeBracket(groups: readonly V1AdminBracketGroup[], fixtures: readonly V1AdminBracketFixture[]): string {
  const groupCount = groups.filter(group => group.phase === 'group').length;
  const stages = KNOCKOUT_PHASES.filter(phase => groups.some(group => group.phase === phase)).map(phase => tournamentRoundLabel(phase));
  const parts = [...(groupCount > 0 ? [`조별리그 ${groupCount}개 조`] : []), ...stages];
  return `${parts.join(' · ')}, ${fixtures.length}경기`;
}

export interface BracketPublishControlProps {
  tournamentId: string;
  canWrite: boolean;
  /** inline = 768px 이상 도구 줄, chip = 폰의 상태 글자(바꾸기는 「설정」 패널 스위치). */
  layout: 'inline' | 'chip';
  bracketPublishedAt: string | null | undefined;
  bracketPublishScheduledAt: string | null | undefined;
  registrationDeadlineAt: string | null | undefined;
  tournamentStatus?: V1TournamentStatus;
  hasGroups: boolean;
  emptySlotCount?: number;
  unscheduledCount?: number;
  summary: string;
  showToast: (message: string, variant?: 'success' | 'error') => void;
}

type PublishMode = 'now' | 'scheduled';

export function BracketPublishControl({
  tournamentId, canWrite, layout, bracketPublishedAt, bracketPublishScheduledAt, registrationDeadlineAt, tournamentStatus, hasGroups, emptySlotCount = 0, unscheduledCount = 0, summary, showToast,
}: BracketPublishControlProps) {
  const publish = useV1PublishTournamentBracket(tournamentId);
  const unpublish = useV1UnpublishTournamentBracket(tournamentId);
  const { confirm, ConfirmModal } = useConfirm();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<PublishMode>('now');
  const [scheduleInput, setScheduleInput] = useState('');
  const [error, setError] = useState<string | null>(null);

  // 예약 시각이 지나면 서버는 공개로 판정하지만 bracketPublishedAt 은 null 로 남는다.
  const published = isBracketPublished(bracketPublishedAt, bracketPublishScheduledAt);
  const scheduled = !!bracketPublishScheduledAt && !published;
  const settings = published || scheduled;
  const blockedReason = hasGroups ? null : '조를 먼저 만들어야 공개할 수 있어요.';
  const closedRegistration = isRegistrationClosed(tournamentStatus, registrationDeadlineAt);
  const pending = publish.isPending || unpublish.isPending;
  const publishedWhen = formatAdminKstDateTime(bracketPublishedAt ?? bracketPublishScheduledAt ?? null);
  const scheduledWhen = formatAdminKstDateTime(bracketPublishScheduledAt ?? null);
  const statusText = published ? '공개 중' : scheduled ? `공개 예약됨 · ${scheduledWhen}` : '비공개';

  const close = () => { if (!pending) { setOpen(false); setError(null); } };
  const openSheet = () => { setMode('now'); setScheduleInput(scheduled ? isoToKstDatetimeLocal(bracketPublishScheduledAt) : ''); setError(null); setOpen(true); };

  const runPublish = (scheduledAt?: string) => {
    setError(null);
    publish.mutate(scheduledAt ? { scheduledAt } : undefined, {
      onSuccess: (result) => {
        showToast(result.alreadyPublished ? '이미 공개된 대진표예요.'
          : result.bracketPublishScheduledAt ? `${formatAdminKstDateTime(result.bracketPublishScheduledAt)}에 공개되도록 예약했어요.` : '대진표를 공개했어요.', 'success');
        setOpen(false);
      },
      onError: (err) => setError(extractOperatorErrorMessage(err, '대진표 공개에 실패했어요.')),
    });
  };

  const publishNow = () => { if (!blockedReason) runPublish(); };

  const schedule = () => {
    if (blockedReason) return;
    if (!scheduleInput) { setError('공개 시각을 정해 주세요.'); return; }
    // datetime-local 은 시간대 없는 KST 벽시계 문자열이다 — 기기 시간대로 읽지 않고 +09:00 을 고정한다.
    const iso = kstDatetimeLocalToIso(scheduleInput);
    if (!iso) { setError('공개 시각을 다시 확인해 주세요.'); return; }
    if (new Date(iso).getTime() <= Date.now()) { setError('공개 예약 시각은 현재 시각 이후여야 해요.'); return; }
    runPublish(iso);
  };

  const submit = () => (mode === 'now' ? publishNow() : schedule());

  const revert = async () => {
    const ok = await confirm({
      title: published ? '대진표 공개 취소' : '공개 예약 취소',
      message: published
        ? '대진표를 비공개로 돌려요. 공개 화면에는 준비 중 안내만 남아요.'
        : '예약된 공개를 취소해요. 대진표는 계속 비공개로 남아요.',
      confirmLabel: published ? '비공개로 되돌리기' : '예약 취소',
      tone: 'danger',
    });
    if (!ok) return;
    setError(null);
    unpublish.mutate(undefined, {
      onSuccess: (result) => {
        showToast(result.alreadyUnpublished ? '이미 비공개 상태예요.' : '대진표를 비공개로 되돌렸어요.', 'success');
        setOpen(false);
      },
      onError: (err) => setError(extractOperatorErrorMessage(err, '공개 취소에 실패했어요.')),
    });
  };

  // 폰에서는 버튼 대신 「설정」 패널의 스위치가 같은 공개 시트를 연다 — 켜짐은 공개·예약, 꺼짐은 비공개.
  useAdminPageActionItems(
    'bracket-publish',
    layout === 'chip' && canWrite
      ? [{
          key: 'bracket-publish',
          label: '참가자에게 대진 공개',
          description: settings ? statusText : blockedReason ?? statusText,
          groupLabel: '공개·화면',
          checked: settings,
          disabled: !settings && blockedReason !== null,
          disabledReason: blockedReason,
          onSelect: openSheet,
        }]
      : [],
    5,
  );

  const trigger = canWrite ? (
    <AdminButton variant={settings ? 'secondary' : 'primary'} size="md" disabled={!settings && blockedReason !== null} onClick={openSheet}>
      {settings ? '공개 설정' : '대진 공개'}
    </AdminButton>
  ) : null;
  const badge = (
    <span className={`tm-badge tm-badge-sm ${published ? 'tm-badge-green' : scheduled ? 'tm-badge-blue' : 'tm-badge-grey'}`} style={{ gap: 4 }}>
      <Globe size={12} strokeWidth={2.2} aria-hidden="true" />
      {statusText}
    </span>
  );
  const reason = canWrite && !settings && blockedReason ? <p className="tm-text-caption text-[var(--text-muted)]">{blockedReason}</p> : null;

  const sheetBody = settings ? (
    <div className="flex flex-col gap-4">
      <p className="tm-text-body">
        {published
          ? `${publishedWhen}에 공개됨 — 참가팀·방문자가 조·일정·대진표를 볼 수 있어요.`
          : `${scheduledWhen}에 자동 공개돼요. 그 전까지는 계속 고칠 수 있어요.`}
      </p>
      {scheduled ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-at`} className="tm-text-label">공개 시각</label>
          <input id={`${id}-at`} type="datetime-local" className="tm-input" value={scheduleInput} disabled={pending}
            onChange={event => { setScheduleInput(event.target.value); setError(null); }} />
        </div>
      ) : null}
      {error ? <p role="alert" className="tm-text-caption text-[var(--red700)]">{error}</p> : null}
    </div>
  ) : (
    <div className="flex flex-col gap-4">
      <p className="tm-text-label text-[var(--text-muted)]">{summary}</p>
      {!closedRegistration ? <AlertBanner tone="warning" message="신청 마감 전이에요. 그래도 공개할까요?" /> : null}
      {emptySlotCount > 0 || unscheduledCount > 0 ? (
        <AlertBanner
          tone="warning"
          message={`아직 ${[emptySlotCount > 0 ? `미정 자리 ${emptySlotCount}개` : null, unscheduledCount > 0 ? `시간 미정 경기 ${unscheduledCount}개` : null].filter(Boolean).join(' · ')}가 남아 있어요. 공개 뒤에도 계속 채울 수 있어요.`}
        />
      ) : null}
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">공개 방법</legend>
        {([
          ['now', '지금 공개', '참가팀·방문자가 조·일정·대진을 바로 볼 수 있어요.'],
          ['scheduled', '시각 정해 공개', '정한 시각에 자동으로 공개돼요. 그 전까지는 계속 고칠 수 있어요.'],
        ] as const).map(([value, title, description]) => (
          <label key={value} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-[var(--border)] p-3 has-[:checked]:border-[var(--blue500)] has-[:checked]:bg-[var(--blue50)]">
            <input type="radio" name={`${id}-mode`} className="mt-1" checked={mode === value} disabled={pending} onChange={() => { setMode(value); setError(null); }} />
            <span className="tm-text-label"><strong>{title}</strong> — {description}</span>
          </label>
        ))}
      </fieldset>
      {mode === 'scheduled' ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-at`} className="tm-text-label">공개 시각</label>
          <input id={`${id}-at`} type="datetime-local" className="tm-input" value={scheduleInput} disabled={pending}
            onChange={event => { setScheduleInput(event.target.value); setError(null); }} />
        </div>
      ) : null}
      <p className="tm-text-caption text-[var(--text-muted)]">공개를 되돌릴 수는 있지만, 이미 본 참가자에게서 되돌릴 수는 없어요.</p>
      {error ? <p role="alert" className="tm-text-caption text-[var(--red700)]">{error}</p> : null}
    </div>
  );
  const sheetFooter = settings ? (
    <div className="flex flex-wrap justify-end gap-2">
      <AdminButton variant="secondary" onClick={close} disabled={pending}>닫기</AdminButton>
      {scheduled ? (
        <>
          <AdminButton variant="secondary" onClick={publishNow} disabled={pending}>지금 공개</AdminButton>
          <AdminButton variant="primary" onClick={schedule} disabled={pending}>시각 바꾸기</AdminButton>
        </>
      ) : null}
      <AdminButton variant="danger" onClick={() => void revert()} disabled={pending}>{published ? '비공개로 되돌리기' : '예약 취소'}</AdminButton>
    </div>
  ) : (
    <div className="flex justify-end gap-2">
      <AdminButton variant="secondary" onClick={close} disabled={pending}>닫기</AdminButton>
      <AdminButton variant="primary" onClick={submit} disabled={pending}>{mode === 'now' ? '지금 공개' : '예약하기'}</AdminButton>
    </div>
  );

  const sheet = canWrite ? (
    <SideSheet open={open} title={settings ? '공개 설정' : '대진을 공개할까요?'} onClose={close} footer={sheetFooter}>{sheetBody}</SideSheet>
  ) : null;

  if (layout === 'chip') {
    return (
      <>
        {badge}
        {sheet}
        {ConfirmModal}
      </>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {badge}
      {trigger}
      {reason}
      {sheet}
      {ConfirmModal}
    </div>
  );
}
