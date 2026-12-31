import LeagueSettingsClient from './league-settings-client';
import { LeagueInfoExtras } from './league-info-extras';
import LeagueRulesSection from '../rules/league-rules-section';

export default async function EditLeaguePage({ params }: { params: Promise<{ leagueId: string }> }) {
  const { leagueId } = await params;
  return (
    <>
      <LeagueSettingsClient key={leagueId} leagueId={leagueId} />
      <LeagueInfoExtras leagueId={leagueId} />
      <section
        id="rules"
        aria-labelledby="league-rules-heading"
        className="mt-8 max-w-5xl scroll-mt-[calc(var(--admin-sticky-top,0px)+var(--admin-tab-nav-h,0px)+1rem)] border-t border-[var(--list-row-border)] pt-6"
      >
        <div className="mb-4">
          <h2
            id="league-rules-heading"
            className="text-[length:var(--font-size-subhead)] font-bold text-[var(--text-strong)]"
          >
            경기 규칙
          </h2>
          <p className="mt-0.5 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
            경기 시간·출전 인원·교체·출전정지 및 팀 파울 기준을 한곳에서 관리해요.
          </p>
        </div>
        <LeagueRulesSection leagueId={leagueId} />
      </section>
    </>
  );
}
