'use client';
import { useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AdminButton, AdminLinkButton, AdminPageSkeleton, AdminSelect } from '@/components/admin';
import { useV1AdminLeagueMatch } from '@/hooks/admin/use-v1-admin-leagues';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import {
  useLeagueConversionCommit,
  useLeagueConversionPreview,
  useLeagueConversionStatus,
  type LeagueConversionEntry,
} from '@/hooks/use-league-series-conversion';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { ErrorState } from '@/components/v1-ui/primitives';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { leagueInputClass, leagueLabelClass } from '../../league-basic-fields';

function balancedTierSizes(teamCount: number, tierCount: number): string[] {
  return Array.from({ length: tierCount }, (_, i) =>
    String(Math.floor(teamCount / tierCount) + (i < teamCount % tierCount ? 1 : 0)),
  );
}

function ConversionPreviewRow({
  entry,
  tier,
  reason,
  tierCount,
  tied,
  onTierChange,
  onReasonChange,
}: {
  entry: LeagueConversionEntry;
  tier: number;
  reason: string;
  tierCount: number;
  tied: boolean;
  onTierChange: (tier: number) => void;
  onReasonChange: (reason: string) => void;
}) {
  return (
    <div className="grid gap-2 border-b border-[var(--list-row-border)] py-2.5 sm:grid-cols-[minmax(0,1.2fr)_120px_minmax(0,1fr)] sm:items-center">
      <p className="text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">
        {entry.position}위 · {entry.teamName} · {entry.points}점{tied ? ' · 동률 확인 필요' : ''}
      </p>
      <AdminSelect
        ariaLabel={`${entry.teamName} 배정 티어`}
        fullWidth
        value={String(tier)}
        onChange={(nextValue) => onTierChange(Number(nextValue))}
        options={Array.from({ length: tierCount }, (_, i) => ({
          value: String(i + 1),
          label: `${i + 1}부`,
        }))}
      />
      <input
        className={leagueInputClass}
        aria-label={`${entry.teamName} 배정 사유`}
        placeholder="배정 사유"
        maxLength={200}
        value={reason}
        onChange={(event) => onReasonChange(event.target.value)}
      />
    </div>
  );
}

export function LeagueConversionForm({ leagueId }: { leagueId: string }) {
  const id = useId();
  const router = useRouter();
  const league = useV1AdminLeagueMatch(leagueId);
  const status = useLeagueConversionStatus(leagueId);
  const canWrite = useAdminCanWrite();
  const preview = useLeagueConversionPreview(leagueId);
  const commit = useLeagueConversionCommit(leagueId);
  const { confirm, ConfirmModal } = useConfirm();
  const lock = useRef(false);
  const [title, setTitle] = useState('');
  const [tierCount, setTierCount] = useState(2);
  const [sizeDraft, setSizes] = useState<string[] | null>(null);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [assignments, setAssignments] = useState<Record<string, number>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const busy = preview.isPending || commit.isPending;
  // 데이터 도착 후 기본값을 계산하되, 사용자가 수정한 배정은 재조회로 덮어쓰지 않는다.
  const sizes = sizeDraft ?? balancedTierSizes(league.data?.teamIds.length ?? 0, tierCount);
  const counts = sizes.map(Number);
  const invalid =
    counts.some((n) => !Number.isInteger(n) || n < 2) ||
    counts.reduce((a, b) => a + b, 0) !== league.data?.teamIds.length;
  const reset = () => {
    preview.reset();
    setAssignments({});
    setReasons({});
    setError(null);
  };
  const showPreview = async () => {
    setError(null);
    try {
      const result = await preview.mutateAsync(counts);
      setAssignments(Object.fromEntries(result.entries.map((e) => [e.teamId, e.suggestedTier])));
      setReasons({});
    } catch (err) {
      setError(extractOperatorErrorMessage(err, '배정 미리보기를 불러오지 못했어요.'));
    }
  };
  const submit = async () => {
    if (lock.current || !preview.data || !canWrite) return;
    lock.current = true;
    try {
      const ok = await confirm({
        title: '리그 체계와 첫 시즌을 만들까요?',
        message:
          '기존 리그 기록은 유지돼요. 새 시즌의 대진은 생성 후 따로 만들어요. 최초 배정은 다시 확정할 수 없어요.',
        confirmLabel: '확정하고 만들기',
      });
      if (!ok) return;
      const result = await commit.mutateAsync({
        title: title.trim(),
        tierSizes: counts,
        startsOn: new Date(`${start}T00:00:00+09:00`).toISOString(),
        endsOn: new Date(`${end}T23:59:59.999+09:00`).toISOString(),
        fingerprint: preview.data.fingerprint,
        entries: preview.data.entries.map((e) => ({
          teamId: e.teamId,
          tier: assignments[e.teamId],
          reason: reasons[e.teamId],
        })),
      });
      router.push(`/admin/league-series/${result.seriesId}`);
    } catch (err) {
      setError(extractOperatorErrorMessage(err, '리그 체계를 만들지 못했어요.'));
    } finally {
      lock.current = false;
    }
  };
  if (league.isPending || status.isPending) return <AdminPageSkeleton />;
  if (!league.data)
    return (
      <ErrorState
        message={extractOperatorErrorMessage(league.error, '리그 정보를 불러오지 못했어요.')}
        onRetry={() => void league.refetch()}
      />
    );
  if (!canWrite) return <p role="status" className="tm-text-label text-[var(--text-muted)]">리그 체계를 만들 권한이 없어요.</p>;
  if (status.isError)
    return (
      <ErrorState
        message={extractOperatorErrorMessage(status.error, '전환 이력을 불러오지 못했어요.')}
        onRetry={() => void status.refetch()}
      />
    );
  if (status.data.seriesId)
    return (
      <p className="flex flex-wrap items-center gap-2">
        이미 리그 체계에 연결돼 있어요.
        <AdminLinkButton variant="secondary" size="sm" href={`/admin/league-series/${status.data.seriesId}`}>
          리그 체계 보기
        </AdminLinkButton>
      </p>
    );
  if (league.data.state !== 'completed') return <p>종료된 독립 리그에서 사용할 수 있어요.</p>;
  const tied = new Set(preview.data?.boundaryTies.flatMap((g) => g.teamIds));
  const hasWrongTierCounts = counts.some((n, i) => Object.values(assignments).filter((t) => t === i + 1).length !== n);
  const hasMissingReasons = preview.data?.entries.some((entry) => {
    const requiresReason = assignments[entry.teamId] !== entry.suggestedTier || tied.has(entry.teamId);
    return requiresReason && !reasons[entry.teamId]?.trim();
  });
  const badAssignment = hasWrongTierCounts || hasMissingReasons;
  const commitBlockedHint = !title.trim()
    ? '리그 체계 이름을 입력해 주세요.'
    : !start || !end
      ? '첫 시즌 시작일과 종료일을 입력해 주세요.'
      : end < start
        ? '종료일은 시작일보다 빠를 수 없어요.'
        : hasWrongTierCounts
          ? '티어별 배정 팀 수가 위에서 정한 인원과 맞아야 해요.'
          : hasMissingReasons
            ? '티어를 바꿨거나 동률 경계에 걸린 팀은 배정 사유를 입력해 주세요.'
            : null;
  return (
    <section className="max-w-4xl space-y-4 rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4 md:p-5">
      <h2 className="tm-text-body-lg font-bold text-[var(--text-strong)]">리그 체계로 전환</h2>
      <p className="tm-text-caption text-[var(--text-muted)]">
        공식 최종 순위로 첫 시즌의 티어를 나눠요. 팀마다 이 리그의 참가 명단도 옮겨 와요. 기존 경기·순위·선수 기록은 그대로 남아요. 이후 시즌의 승강 규칙은
        생성된 체계의 수정 화면에서 정해요.
      </p>
      <fieldset disabled={busy} className="space-y-4">
        <div>
          <label className={leagueLabelClass} htmlFor={`${id}-title`}>
            리그 체계 이름
          </label>
          <input
            id={`${id}-title`}
            className={leagueInputClass}
            maxLength={100}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
        <div>
          <label className={leagueLabelClass} htmlFor={`${id}-count`}>
            티어 수
          </label>
          <AdminSelect
            id={`${id}-count`}
            fullWidth
            value={String(tierCount)}
            onChange={(nextValue) => {
              const n = Number(nextValue);
              setTierCount(n);
              setSizes(balancedTierSizes(league.data!.teamIds.length, n));
              reset();
            }}
            options={[1, 2, 3].map((n) => ({ value: String(n), label: `${n}개` }))}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {sizes.map((size, i) => (
            <div key={i}>
              <label className={leagueLabelClass} htmlFor={`${id}-size-${i}`}>
                {i + 1}부 팀 수
              </label>
              <input
                id={`${id}-size-${i}`}
                className={leagueInputClass}
                type="number"
                min={2}
                max={100}
                value={size}
                onChange={(e) => {
                  setSizes(sizes.map((s, j) => (i === j ? e.target.value : s)));
                  reset();
                }}
              />
            </div>
          ))}
        </div>
        <p className="tm-text-caption">
          총 {league.data.teamIds.length}팀을 빠짐없이 배정해 주세요. 각 티어에 최소 2팀이 필요해요.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className={leagueLabelClass} htmlFor={`${id}-start`}>
              첫 시즌 시작일
            </label>
            <input
              id={`${id}-start`}
              type="date"
              className={leagueInputClass}
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </div>
          <div>
            <label className={leagueLabelClass} htmlFor={`${id}-end`}>
              첫 시즌 종료일
            </label>
            <input
              id={`${id}-end`}
              type="date"
              className={leagueInputClass}
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
          </div>
        </div>
        <AdminButton
          type="button"
          variant="secondary"
          disabled={invalid}
          onClick={() => void showPreview()}
        >
          {preview.isPending ? '계산 중…' : '배정 미리보기'}
        </AdminButton>
        {preview.data && (
          <div className="space-y-3 border-t border-[var(--list-row-border)] pt-4">
            <p className="tm-text-caption">
              다른 티어로 바꾸면 사유를 적어 주세요. 완전 동률로 경계에 걸린 팀도 배정 사유가 필요해요.
            </p>
            {preview.data.entries.map((entry) => (
              <ConversionPreviewRow
                key={entry.teamId}
                entry={entry}
                tier={assignments[entry.teamId]}
                reason={reasons[entry.teamId] ?? ''}
                tierCount={tierCount}
                tied={tied.has(entry.teamId)}
                onTierChange={(tier) => setAssignments({ ...assignments, [entry.teamId]: tier })}
                onReasonChange={(reason) => setReasons({ ...reasons, [entry.teamId]: reason })}
              />
            ))}
            <p className="tm-text-caption">
              {counts
                .map((n, i) => `${i + 1}부 ${Object.values(assignments).filter((t) => t === i + 1).length}/${n}팀`)
                .join(' · ')}
            </p>
            {commitBlockedHint ? (
              <p role="status" className="tm-text-caption text-[var(--text-muted)]">
                {commitBlockedHint}
              </p>
            ) : null}
            <div className="flex justify-end">
              <AdminButton
                type="button"
                variant="primary"
                className="w-full sm:w-auto"
                disabled={Boolean(commitBlockedHint)}
                onClick={() => void submit()}
              >
                {commit.isPending ? '만드는 중…' : '확정하고 첫 시즌 만들기'}
              </AdminButton>
            </div>
          </div>
        )}
      </fieldset>
      {error && (
        <p role="alert" className="text-[var(--red700)]">
          {error}
        </p>
      )}
      {ConfirmModal}
    </section>
  );
}
