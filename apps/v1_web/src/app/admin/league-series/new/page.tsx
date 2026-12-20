'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AdminButton, AdminLinkButton, AdminPageHeader, AdminSelect, AdminToasts, useAdminToast } from '@/components/admin';
import { PromotionRuleForm } from '@/components/admin/promotion-rule-form';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useV1MasterRegions, useV1MasterSports } from '@/hooks/use-v1-api';
import { useV1CreateLeagueSeries } from '@/hooks/admin/use-v1-admin-leagues';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { hasPreviousInAppEntry } from '@/lib/navigation-history';
import { toDistrictRegionOptions } from '@/lib/v1-regions';
import { V1_DEFAULT_PROMOTION_RULE, type V1PromotionRule } from '@/types/league-series';

const inputClass =
  'h-[44px] w-full rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-50';
const labelClass = 'mb-2 block text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]';

export default function AdminLeagueSeriesNewPage() {
  const router = useRouter();
  const canWrite = useAdminCanWrite();
  const { toasts, showToast } = useAdminToast();
  const [title, setTitle] = useState('');
  const [sportId, setSportId] = useState('');
  const [regionId, setRegionId] = useState('');
  const [tierCount, setTierCount] = useState(2);
  const [promotionRule, setPromotionRule] = useState<V1PromotionRule>({ ...V1_DEFAULT_PROMOTION_RULE });

  const { data: sports } = useV1MasterSports();
  const { data: regions } = useV1MasterRegions();
  const districtOptions = toDistrictRegionOptions(regions ?? []);
  const regionOptions = districtOptions.length > 0 ? districtOptions : (regions ?? []).map((r) => ({ id: r.id, name: r.name }));
  const createSeries = useV1CreateLeagueSeries();

  const canSubmit = canWrite && title.trim() !== '' && sportId !== '' && regionId !== '' && !createSeries.isPending;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    createSeries.mutate(
      { title: title.trim(), sportId, regionId, tierCount, promotionRule },
      {
        onSuccess: (series) => router.push(`/admin/league-series/${series.id}`),
        onError: (error) => showToast(extractOperatorErrorMessage(error, '리그 체계를 만들지 못했어요.'), 'error'),
      },
    );
  };

  return (
    <div className="tm-content-enter max-w-4xl">
      <AdminPageHeader
        eyebrow="플랫폼"
        title="리그 체계 만들기"
        description="시즌이 끝나면 순위대로 승격·강등을 계산해요."
        action={
          <AdminLinkButton href="/admin/league-matches?tab=series" variant="secondary" size="sm">
            목록
          </AdminLinkButton>
        }
      />

      {!canWrite ? (
        <p role="status" className="mb-4 text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
          조회 권한으로 접속했어요. 리그 체계를 만들려면 쓰기 권한이 필요해요.
        </p>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4">
        <fieldset disabled={!canWrite || createSeries.isPending} className="space-y-4">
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
              <AdminSelect
                id="series-sport"
                fullWidth
                value={sportId}
                onChange={setSportId}
                disabled={!canWrite || createSeries.isPending}
                options={[
                  { value: '', label: '종목을 선택해 주세요' },
                  ...(sports ?? []).map((sport) => ({ value: sport.id, label: sport.name })),
                ]}
              />
            </div>

            <div>
              <label className={labelClass} htmlFor="series-region">
                지역
              </label>
              <AdminSelect
                id="series-region"
                fullWidth
                value={regionId}
                onChange={setRegionId}
                disabled={!canWrite || createSeries.isPending}
                options={[
                  { value: '', label: '지역을 선택해 주세요' },
                  ...regionOptions.map((region) => ({ value: region.id, label: region.name })),
                ]}
              />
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
                disabled={!canWrite || createSeries.isPending}
                options={[
                  { value: '1', label: '1개 (1부만 — 승강 없음)' },
                  { value: '2', label: '2개 (1부 · 2부)' },
                  { value: '3', label: '3개 (1부 · 2부 · 3부)' },
                ]}
              />
              <p className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                티어가 많을수록 리그당 팀이 줄어요.
              </p>
            </div>
          </div>
        </div>

        {tierCount > 1 && (
          <PromotionRuleForm value={promotionRule} tierCount={tierCount} onChange={setPromotionRule} disabled={!canWrite || createSeries.isPending} />
        )}
        </fieldset>

        <div className="flex justify-end gap-2">
          <AdminButton
            type="button"
            variant="secondary"
            // 새 탭·북마크로 바로 열었으면 돌아갈 앱 항목이 없다 — 목록으로 교체한다.
            onClick={() => (hasPreviousInAppEntry() ? router.back() : router.replace('/admin/league-matches?tab=series'))}
          >
            취소
          </AdminButton>
          <AdminButton
            type="submit"
            variant="primary"
            disabled={!canSubmit}
          >
            {createSeries.isPending ? '만드는 중…' : '리그 체계 만들기'}
          </AdminButton>
        </div>
      </form>

      <AdminToasts toasts={toasts} />
    </div>
  );
}
