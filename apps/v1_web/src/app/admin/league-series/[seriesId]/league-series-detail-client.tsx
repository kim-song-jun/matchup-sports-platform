'use client';

import { useEffect, useRef, useState } from 'react';
import { AdminButton, AdminEmpty, AdminLinkButton, AdminPageHeader, AdminPageSkeleton, AdminLeagueStatePill, AdminStatusPill, AdminToasts, useAdminToast } from '@/components/admin';
import { PromotionCommitPanel } from '@/components/admin/promotion-commit-panel';
import { SeasonSeedPanel } from '@/components/admin/season-seed-panel';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import {
  useV1AdminLeagueSeries,
  useV1CommitLeaguePromotions,
  useV1PreviewLeaguePromotions,
  useV1SeedLeagueSeason,
} from '@/hooks/admin/use-v1-admin-leagues';
import { extractErrorCode, extractOperatorErrorMessage } from '@/lib/error-message';
import type { V1CommitPromotionEntry, V1PromotionPreviewResponse, V1SeedSeasonPayload } from '@/types/league-series';

export default function LeagueSeriesDetailClient({ seriesId }: { seriesId: string }) {
  const canWrite = useAdminCanWrite();
  const { toasts, showToast } = useAdminToast();
  const { data: series, isPending, isError, refetch } = useV1AdminLeagueSeries(seriesId);
  const flashConsumedRef = useRef(false);
  useEffect(() => {
    if (isPending || isError || !series || flashConsumedRef.current) return;
    flashConsumedRef.current = true;
    try {
      const flash = window.sessionStorage.getItem('teameet.admin.leagueSeries.flashToast');
      if (flash) {
        window.sessionStorage.removeItem('teameet.admin.leagueSeries.flashToast');
        showToast(flash, 'success');
      }
    } catch {
      // sessionStorage 접근이 막힌 환경에서는 flash 토스트를 생략한다.
    }
  }, [isPending, isError, series, showToast]);
  const [preview, setPreview] = useState<V1PromotionPreviewResponse | null>(null);
  // 새 preview 가 올 때마다 증가시켜 PromotionCommitPanel 을 remount 한다 — 패널이 들고 있는
  // 수정 상태(overrides)가 남으면 다시 계산한 순위표에 옛 선택이 그대로 얹힌다.
  // 같은 시즌을 재계산하는 경우도 순위가 바뀌었을 수 있으므로 seasonNo 가 아니라 카운터를 쓴다.
  const [previewNonce, setPreviewNonce] = useState(0);

  const previewPromotions = useV1PreviewLeaguePromotions(seriesId);
  const commitPromotions = useV1CommitLeaguePromotions(seriesId);
  const seedSeason = useV1SeedLeagueSeason(seriesId);

  const handleSeed = (payload: V1SeedSeasonPayload) => {
    seedSeason.mutate(
      payload,
      {
        onSuccess: (result) => {
          void refetch();
          showToast(`${result.seasonNo}시즌 리그 ${result.leagues.length}개를 만들었어요.`, 'success');
        },
        onError: (error) => showToast(extractOperatorErrorMessage(error, '시즌을 만들지 못했어요.'), 'error'),
      },
    );
  };

  const handlePreview = (seasonNo: number) => {
    previewPromotions.mutate(seasonNo, {
      onSuccess: (result) => {
        if (result.alreadyDecided) {
          setPreview(null);
          void refetch();
          showToast('이미 승강이 확정된 시즌이에요.', 'error');
          return;
        }
        setPreview(result);
        setPreviewNonce((n) => n + 1);
      },
      onError: (error) => showToast(extractOperatorErrorMessage(error, '승강 후보를 계산하지 못했어요.'), 'error'),
    });
  };

  const handleCommit = (entries: V1CommitPromotionEntry[]) => {
    if (preview === null || series?.seasons.some((season) => season.seasonNo === preview.seasonNo + 1)) {
      setPreview(null);
      return;
    }
    commitPromotions.mutate(
      // preview 를 만든 규칙의 지문을 함께 보낸다 — 그 사이 어드민이 규칙을 바꿨다면
      // 서버가 409 PROMOTION_RULE_CHANGED 로 막고 다시 계산하게 한다.
      { seasonNo: preview.seasonNo, body: { entries, ruleFingerprint: preview.ruleFingerprint } },
      {
        onSuccess: (result) => {
          setPreview(null);
          void refetch();
          showToast(
            `${result.nextSeasonNo}시즌 리그 ${result.nextSeasonLeagues.length}개를 만들었어요.`,
            'success',
          );
        },
        onError: (error) => {
          if (extractErrorCode(error) === 'PROMOTION_ALREADY_DECIDED') {
            setPreview(null);
            void refetch();
            showToast('이미 승강이 확정된 시즌이에요.', 'error');
            return;
          }
          showToast(extractOperatorErrorMessage(error, '승강을 확정하지 못했어요.'), 'error');
        },
      },
    );
  };

  if (isPending) {
    return <AdminPageSkeleton />;
  }
  if (isError || series === undefined) {
    return (
      <AdminEmpty
        title="리그 체계를 불러오지 못했어요"
        description="네트워크 상태를 확인하고 다시 시도해 주세요."
        action={
          <AdminButton variant="secondary" onClick={() => refetch()}>
            다시 시도
          </AdminButton>
        }
      />
    );
  }

  const rule = series.promotionRule;
  const canRenderPreview =
    preview !== null &&
    !preview.alreadyDecided &&
    !series.seasons.some((season) => season.seasonNo === preview.seasonNo + 1);
  const ruleSummary =
    series.tierCount === 1
      ? '티어가 하나라 승강이 없어요.'
      : rule.mode === 'ratio'
        ? `팀 수의 ${Math.round((rule.ratio ?? 0) * 100)}% (최소 ${rule.minSlots ?? 1}팀) 승격·강등`
        : `${rule.fixedCount ?? 1}팀 고정 승격·강등`;

  return (
    <div className="tm-content-enter">
      <AdminPageHeader
        eyebrow="리그 체계"
        title={series.title}
        description={`${series.tierLabels.join(' · ')} · ${ruleSummary}`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <AdminStatusPill status={series.state} />
            <AdminLinkButton href="/admin/league-matches?tab=series" variant="secondary" size="md">
              리그 체계 목록
            </AdminLinkButton>
            {/* 수정 화면으로 가는 유일한 진입점이다 — 이 링크가 없으면 이름 오타나 승강 규칙을
                고칠 방법이 아예 없다(PATCH API·훅은 완성돼 있는데 소비처가 0개였다, 감사 H-8). */}
            {canWrite ? (
              <AdminLinkButton href={`/admin/league-series/${series.id}/edit`} variant="secondary" size="md">
                수정
              </AdminLinkButton>
            ) : null}
          </div>
        }
      />

      {series.seasons.length === 0 ? (
        canWrite ? (
          <SeasonSeedPanel
            seriesTitle={series.title}
            tierCount={series.tierCount}
            sportId={series.sportId}
            submitting={seedSeason.isPending}
            onSeed={handleSeed}
          />
        ) : (
          <p role="status" className="rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-5 text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
            조회 권한으로 접속했어요. 첫 시즌을 만들려면 쓰기 권한이 필요해요.
          </p>
        )
      ) : (
        <div className="space-y-4">
          {series.seasons.map((season) => {
            // 응답에 '확정' 필드가 따로 없다 — 하지만 확정(commitPromotions)은 항상 같은
            // 트랜잭션에서 다음 시즌 리그를 만든다(그 경로가 유일하다: seedSeason 은 1시즌만
            // 만든다). 그래서 seasons 목록에 다음 시즌 번호가 있다는 것 자체가 "이 시즌은 이미
            // 확정됐다"는 뜻이다 — 백엔드에 새 필드를 추가하지 않고 이미 있는 데이터로 유도.
            const decided = series.seasons.some((other) => other.seasonNo === season.seasonNo + 1);
            return (
            <section
              key={season.seasonNo}
              className="rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4 md:p-5"
            >
              <header className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex flex-wrap items-center gap-2">
                  <h2 className="text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">{season.seasonNo}시즌</h2>
                  {decided && <AdminStatusPill status="confirmed" label="승강 확정됨" />}
                </span>
                {!decided && (
                  // 시즌이 안 끝났으면 서버가 409 LEAGUE_SEASON_NOT_FINISHED 로 막는다.
                  // 예전에는 이 버튼이 열려 있고 아래 문구로만 경고해서, 문구는 "계산할 수
                  // 없어요"라고 하는데 눌리면 계산이 되는 모순이 있었다(그때는 서버 게이트도
                  // 대진 0건을 통과시켰다). 화면과 서버가 같은 조건을 쓰게 맞춘다.
                  <AdminButton
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => handlePreview(season.seasonNo)}
                    disabled={!canWrite || previewPromotions.isPending || !season.allCompleted}
                    aria-describedby={season.allCompleted ? undefined : `season-${season.seasonNo}-gate`}
                  >
                    {previewPromotions.isPending ? '계산하는 중…' : series.tierCount === 1 ? '다음 시즌 준비' : '승강 후보 계산'}
                  </AdminButton>
                )}
              </header>

              {decided ? (
                <p className="mt-2 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                  다음 시즌은 {season.seasonNo + 1}시즌 카드에 있어요.
                </p>
              ) : (
                !season.allCompleted && (
                  <p id={`season-${season.seasonNo}-gate`} className="mt-2 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                    모든 티어가 끝나야 승강을 계산해요.
                  </p>
                )
              )}

              <ul className="mt-3 divide-y divide-[var(--list-row-border)] border-t border-[var(--list-row-border)]">
                {season.tiers.map((tier) => (
                  <li
                    key={tier.leagueId}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="shrink-0 rounded-md bg-[var(--tint-blue)] px-2 py-0.5 text-[length:var(--font-size-micro)] font-bold text-[var(--blue700)]">
                        {tier.tierLabel ?? '단일'}
                      </span>
                      <AdminLinkButton
                        href={`/admin/league-matches/${tier.leagueId}`}
                        variant="ghost"
                        size="sm"
                        className="max-w-full justify-start px-1.5 text-[length:var(--font-size-label)] font-semibold text-[var(--blue700)]"
                      >
                        <span className="truncate">{tier.title}</span>
                      </AdminLinkButton>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="text-[length:var(--font-size-caption)] tabular-nums text-[var(--text-muted)]">{tier.teamCount}팀</span>
                      <AdminLeagueStatePill state={tier.state} />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
            );
          })}
        </div>
      )}

      {canRenderPreview && preview !== null && (
        <div className="mt-6">
          <h2 className="mb-3 text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">
            {preview.seasonNo}시즌 승강 확정
          </h2>
          <p className="mb-3 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
            규칙이 계산한 결과예요. 다음 시즌에 참가하지 않는 팀은 &lsquo;불참&rsquo;으로 바꿔 주세요.
          </p>
          <PromotionCommitPanel
            key={previewNonce}
            preview={preview}
            submitting={commitPromotions.isPending}
            onCommit={handleCommit}
          />
        </div>
      )}

      <AdminToasts toasts={toasts} />
    </div>
  );
}
