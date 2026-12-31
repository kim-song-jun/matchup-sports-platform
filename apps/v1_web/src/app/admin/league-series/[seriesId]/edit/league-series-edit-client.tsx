'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AdminButton, AdminEmpty, AdminPageHeader, AdminPageSkeleton, AdminSelect, AdminToasts, useAdminToast } from '@/components/admin';
import { PromotionRuleForm } from '@/components/admin/promotion-rule-form';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useV1MasterRegions, useV1MasterSports } from '@/hooks/use-v1-api';
import { useV1AdminLeagueSeries, useV1UpdateLeagueSeries } from '@/hooks/admin/use-v1-admin-leagues';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import type { V1PromotionRule } from '@/types/league-series';

const inputClass =
  'h-[44px] w-full rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus:border-[var(--blue500)] focus:outline-none focus:ring-2 focus:ring-[var(--blue500)]/20 disabled:opacity-50';
const readOnlyInputClass =
  'h-[44px] w-full rounded-xl border border-[var(--list-row-border)] bg-[var(--surface-soft)] px-3 text-[length:var(--font-size-input)] text-[var(--text-muted)]';
const labelClass = 'mb-2 block text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]';

export default function LeagueSeriesEditClient({ seriesId }: { seriesId: string }) {
  const router = useRouter();
  const canWrite = useAdminCanWrite();
  const { toasts, showToast } = useAdminToast();
  const { data: series, isPending, isError, refetch } = useV1AdminLeagueSeries(seriesId);
  const { data: sports } = useV1MasterSports();
  const { data: regions } = useV1MasterRegions();
  const updateSeries = useV1UpdateLeagueSeries(seriesId);

  const [title, setTitle] = useState('');
  const [tierCount, setTierCount] = useState(1);
  const [promotionRule, setPromotionRule] = useState<V1PromotionRule | null>(null);
  // 서버 값으로 폼을 채우는 건 데이터가 처음 도착했을 때 한 번뿐이어야 한다 — invalidate
  // 로 refetch 가 다시 돌 때마다 이 effect 가 또 실행되면 사용자가 고치던 값을 덮어쓴다.
  const [initialized, setInitialized] = useState(false);

  useEffect(() => {
    if (series && !initialized) {
      setTitle(series.title);
      setTierCount(series.tierCount);
      setPromotionRule(series.promotionRule);
      setInitialized(true);
    }
  }, [series, initialized]);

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
  if (!initialized || promotionRule === null) {
    return <AdminPageSkeleton />;
  }

  const sportName = sports?.find((s) => s.id === series.sportId)?.name ?? series.sportId;
  const regionName = regions?.find((r) => r.id === series.regionId)?.name ?? series.regionId;
  const canSubmit = canWrite && title.trim() !== '' && !updateSeries.isPending;
  const isShrinkingTiers = tierCount < series.tierCount;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    updateSeries.mutate(
      { title: title.trim(), tierCount, promotionRule },
      {
        onSuccess: () => {
          try {
            window.sessionStorage.setItem('teameet.admin.leagueSeries.flashToast', '리그 체계를 수정했어요.');
          } catch {
            // 프라이빗 브라우징 등 sessionStorage 비활성 환경에서는 이동만 계속 진행한다.
          }
          router.push(`/admin/league-series/${seriesId}`);
        },
        // 서버가 티어 축소 시 고아 리그를 검증해 이미 해요체 문구를 내려준다
        // (예: "이미 2부까지 리그가 만들어져 있어서 티어 수를 줄일 수 없어요.") — 그대로 보여준다.
        onError: (error) => showToast(extractOperatorErrorMessage(error, '리그 체계를 수정하지 못했어요.'), 'error'),
      },
    );
  };

  return (
    <div className="tm-content-enter max-w-4xl">
      <AdminPageHeader
        eyebrow="플랫폼"
        title="리그 체계 수정"
        description={`${sportName} · ${regionName} — 종목·지역은 만든 뒤에는 바꿀 수 없어요.`}
      />

      {!canWrite ? (
        <p role="status" className="mb-4 text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
          조회 권한으로 접속했어요. 리그 체계를 수정하려면 쓰기 권한이 필요해요.
        </p>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4">
        <fieldset disabled={!canWrite || updateSeries.isPending} className="space-y-4">
        <div className="rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className={labelClass} htmlFor="series-title">
                이름
              </label>
              <input
                id="series-title"
                className={inputClass}
                value={title}
                maxLength={100}
                placeholder="예) 강남구 풋살 리그"
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div>
              <label className={labelClass} htmlFor="series-sport">
                종목
              </label>
              <input id="series-sport" className={readOnlyInputClass} value={sportName} disabled readOnly />
            </div>

            <div>
              <label className={labelClass} htmlFor="series-region">
                지역
              </label>
              <input id="series-region" className={readOnlyInputClass} value={regionName} disabled readOnly />
            </div>

            <div className="sm:col-span-2">
              <label className={labelClass} htmlFor="series-tier-count">
                티어 수
              </label>
              <AdminSelect
                id="series-tier-count"
                fullWidth
                value={String(tierCount)}
                onChange={(nextValue) => setTierCount(Number(nextValue))}
                disabled={!canWrite || updateSeries.isPending}
                options={[
                  { value: '1', label: '1개 (1부만 — 승강 없음)' },
                  { value: '2', label: '2개 (1부 · 2부)' },
                  { value: '3', label: '3개 (1부 · 2부 · 3부)' },
                ]}
              />
              {isShrinkingTiers ? (
                <p className="mt-1 text-[length:var(--font-size-caption)] font-semibold text-[var(--orange700)]">
                  ! 이미 하위 티어에 리그가 만들어져 있으면 저장이 막혀요. 먼저 해당 리그를 정리해 주세요.
                </p>
              ) : (
                <p className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                  티어가 많을수록 리그당 팀이 줄어요.
                </p>
              )}
            </div>
          </div>
        </div>

        {tierCount > 1 && (
          <PromotionRuleForm value={promotionRule} tierCount={tierCount} onChange={setPromotionRule} disabled={!canWrite || updateSeries.isPending} />
        )}
        </fieldset>

        <div className="flex justify-end gap-2">
          <AdminButton
            type="button"
            variant="secondary"
            onClick={() => router.push(`/admin/league-series/${seriesId}`)}
          >
            취소
          </AdminButton>
          <AdminButton
            type="submit"
            variant="primary"
            disabled={!canSubmit}
          >
            {updateSeries.isPending ? '저장하는 중…' : '저장'}
          </AdminButton>
        </div>
      </form>

      <AdminToasts toasts={toasts} />
    </div>
  );
}
