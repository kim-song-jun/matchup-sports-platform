'use client';

import { AdminButton } from '@/components/admin';
import { LineupRuleFields, substitutionText, useMatchRules } from '@/components/admin/match-rules-panel';
import { useV1LineupSizeOptions } from '@/hooks/admin/use-v1-admin-tournaments';
import { useLeagueSettings, useUpdateLeagueSettings } from '@/hooks/use-league-settings';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import type { V1LineupSizeOptions } from '@/types/api';
import type { V1AdminLeagueDetail } from '@/types/league-match';
import type { LeagueSettings } from '@/types/league-settings';

type Props = {
  league: V1AdminLeagueDetail;
  canWrite: boolean;
  showToast: (message: string, variant?: 'success' | 'error') => void;
};

/** 출전 인원·교체. 리그가 시작되면 서버가 잠그므로 화면도 값만 보여준다. */
export function LeagueLineupSettings({ league, canWrite, showToast }: Props) {
  const settings = useLeagueSettings(league.leagueId);
  const options = useV1LineupSizeOptions(league.sportId || null);
  if (!settings.data?.lineupMaxPlayers || !options.data?.supported) return null;
  return (
    <LineupCard
      // 저장하면 updatedAt 이 바뀌어 저장된 값으로 다시 시작한다.
      key={settings.data.updatedAt}
      league={league} canWrite={canWrite} showToast={showToast}
      settings={settings.data} options={options.data}
    />
  );
}

function LineupCard({ league, canWrite, showToast, settings, options }: Props & { settings: LeagueSettings; options: V1LineupSizeOptions }) {
  const update = useUpdateLeagueSettings(league.leagueId);
  const sportId = league.sportId ?? '';
  const saved = {
    size: settings.lineupMaxPlayers ?? undefined,
    mode: settings.substitutionMode ?? undefined,
    maxSubs: settings.maxSubstitutions == null ? '' : String(settings.maxSubstitutions),
  };
  const rules = useMatchRules(options, sportId, { sportId, ...saved });
  const locked = settings.status === 'in_progress' || settings.status === 'completed' || settings.status === 'cancelled';
  const changed = rules.size !== saved.size || rules.mode !== saved.mode || (rules.mode === 'limited' && rules.maxSubs !== saved.maxSubs);
  const invalid = rules.mode === 'limited' && !(/^\d+$/.test(rules.maxSubs) && Number(rules.maxSubs) <= 50);

  const save = async () => {
    try {
      await update.mutateAsync({
        expectedUpdatedAt: settings.updatedAt,
        title: settings.title,
        rulesText: settings.rulesText,
        regionId: settings.regionId ?? '',
        startsOn: settings.startsOn ?? '',
        endsOn: settings.endsOn ?? '',
        registrationDeadlineAt: settings.registrationDeadlineAt,
        plannedFixtureCount: settings.plannedFixtureCount,
        lineupMaxPlayers: rules.size ?? undefined,
        substitutionMode: rules.mode,
        ...(rules.mode === 'limited' ? { maxSubstitutions: Number(rules.maxSubs) } : {}),
      });
      showToast('출전 인원과 교체를 저장했어요.', 'success');
    } catch (cause) {
      showToast(extractOperatorErrorMessage(cause, '출전 인원과 교체를 저장하지 못했어요.'), 'error');
    }
  };

  return (
    <section aria-label="출전 인원·교체" className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] px-5 py-4">
      <h3 className="text-[length:var(--font-size-label)] font-bold text-[var(--text-strong)]">출전 인원·교체</h3>
      {locked || !canWrite ? (
        <p className="tm-text-body-sm text-[var(--text-muted)]">
          {rules.size}명 · {substitutionText(rules.mode, rules.maxSubs)}
          {locked ? ' · 리그가 시작되면 바꿀 수 없어요.' : ''}
        </p>
      ) : (
        <>
          <LineupRuleFields options={options} rules={rules} idPrefix="league-rules" disabled={update.isPending} />
          <AdminButton
            size="sm"
            variant="primary"
            onClick={() => void save()}
            disabled={!changed || invalid || update.isPending}
          >
            {update.isPending ? '저장 중…' : '저장'}
          </AdminButton>
        </>
      )}
    </section>
  );
}
