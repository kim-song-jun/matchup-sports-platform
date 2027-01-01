'use client';

import { useState } from 'react';
import { ADMIN_FIELD_LABEL_BASE_CLASS, ADMIN_INPUT_CLASS, AdminButton } from '@/components/admin';
import { useV1UpdateLeagueDiscipline } from '@/hooks/admin/use-v1-admin-leagues';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import type { V1AdminLeagueDetail } from '@/types/league-match';

export function LeagueDisciplineSettings({ league, canWrite, showToast }: {
  league: V1AdminLeagueDetail;
  canWrite: boolean;
  showToast: (message: string, variant?: 'success' | 'error') => void;
}) {
  const update = useV1UpdateLeagueDiscipline(league.leagueId);
  const [editing, setEditing] = useState(false);
  const [yellow, setYellow] = useState('');
  const [red, setRed] = useState('');
  const [error, setError] = useState('');
  const loaded = league.yellowAccumulationLimit !== undefined && league.redCardSuspensionMatches !== undefined;
  const locked = league.fixtures.some((fixture) => ['LIVE', 'PAUSED', 'ENDED'].includes(fixture.gameState ?? ''));
  const startEditing = () => {
    setYellow(league.yellowAccumulationLimit == null ? '' : String(league.yellowAccumulationLimit));
    setRed(league.redCardSuspensionMatches == null ? '' : String(league.redCardSuspensionMatches));
    setError('');
    setEditing(true);
  };
  const save = async () => {
    if (!canWrite || locked || update.isPending || !loaded) return;
    const values = [yellow.trim(), red.trim()];
    if (values.some((value) => value !== '' && (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 20))) {
      setError('출전정지 규정은 1부터 20 사이의 정수로 입력해 주세요. 비우면 적용하지 않아요.');
      return;
    }
    setError('');
    try {
      await update.mutateAsync({
        yellowAccumulationLimit: values[0] === '' ? null : Number(values[0]),
        redCardSuspensionMatches: values[1] === '' ? null : Number(values[1]),
      });
      setEditing(false);
      showToast('출전정지 규정을 저장했어요.', 'success');
    } catch (cause) {
      setError(extractOperatorErrorMessage(cause, '출전정지 규정을 저장하지 못했어요.'));
    }
  };

  return (
    <section aria-label="출전정지 규정" className="mb-4 rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-4 py-3.5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-[length:var(--font-size-label)] font-bold text-[var(--text-strong)]">출전정지 규정</h3>
          {!editing && <p className="mt-1 text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
            {loaded
              ? `경고 누적 ${league.yellowAccumulationLimit == null ? '미적용' : `${league.yellowAccumulationLimit}장마다 1경기`} · 퇴장 ${league.redCardSuspensionMatches == null ? '미적용' : `${league.redCardSuspensionMatches}경기`}`
              : '규정 정보를 불러오지 못했어요. 화면을 다시 불러와 주세요.'}
          </p>}
        </div>
        {canWrite && !editing && loaded && !locked && (
          <AdminButton type="button" variant="secondary" size="sm" onClick={startEditing}>
            수정
          </AdminButton>
        )}
      </div>
      <p className="mt-1.5 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
        {locked ? '이미 시작한 경기가 있어 규정을 바꿀 수 없어요.' : '리그 첫 경기 전에 정해요. 비우면 해당 출전정지를 적용하지 않아요.'}
      </p>
      {editing && <div className="mt-3.5 border-t border-[var(--list-row-border)] pt-3.5">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className={ADMIN_FIELD_LABEL_BASE_CLASS}>경고 누적 기준 (장)</span>
            <input className={`${ADMIN_INPUT_CLASS} mt-1`} inputMode="numeric" maxLength={2} placeholder="비우면 미적용" value={yellow} onChange={(event) => setYellow(event.target.value)} disabled={update.isPending || locked} />
          </label>
          <label className="block">
            <span className={ADMIN_FIELD_LABEL_BASE_CLASS}>퇴장 출전정지 (경기)</span>
            <input className={`${ADMIN_INPUT_CLASS} mt-1`} inputMode="numeric" maxLength={2} placeholder="비우면 미적용" value={red} onChange={(event) => setRed(event.target.value)} disabled={update.isPending || locked} />
          </label>
        </div>
        {error && <p role="alert" className="mt-3 text-[length:var(--font-size-body-sm)] text-[var(--red700)]">{error}</p>}
        <div className="mt-3 flex justify-end gap-2">
          <AdminButton type="button" variant="secondary" size="sm" disabled={update.isPending} onClick={() => setEditing(false)}>취소</AdminButton>
          <AdminButton type="button" variant="primary" size="sm" disabled={update.isPending || locked} onClick={() => void save()}>{update.isPending ? '저장 중…' : '저장'}</AdminButton>
        </div>
      </div>}
    </section>
  );
}
