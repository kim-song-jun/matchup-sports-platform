import Link from 'next/link';
import { Crown } from 'lucide-react';
import { ChevronLeftIcon, ChevronRightIcon } from '@/components/v1-ui/icons';
import { Card, EmptyState, KPIStat } from '@/components/v1-ui/primitives';
import { TeamAvatar } from '@/components/v1-ui/team-avatar';
import type { MyTeam, MyTeamRecordLine, MyTeamsViewModel } from './my.types';
import { AppBackLink } from '@/components/v1-ui/app-back-link';

export function MyTeamsPageView({ model }: { model: MyTeamsViewModel }) {
  // 셸 승격(U36): title/activeTab/bottomNav/backHref는 route-chrome/fragments/my-home.ts로 옮겼다(정적).
  return (
      <div className="tm-my-shell tm-my-teams-desktop tm-content-enter">
        {/* Desktop page head */}
        <div className="tm-desktop-page-head tm-show-desktop">
          <AppBackLink className="tm-desktop-back" fallbackHref={"/my"}>
            <ChevronLeftIcon size={22} strokeWidth={2.5} />
          </AppBackLink>
          <h1 className="tm-text-heading">내 팀</h1>
        </div>
        <div className="tm-my-stat-grid">
          {model.summary.map((stat) => <Card key={stat.label} pad={16}><KPIStat {...stat} /></Card>)}
        </div>
        <div className="tm-my-list-stack">
          {/* #14: 소속 팀이 없을 때 빈 상태 안내 */}
          {model.teams.length === 0
            ? <EmptyState illustration={{ name: 'auth-welcome' }} title="소속 팀이 없어요" sub="팀을 만들거나 가입 신청해서 함께 뛰어 보세요." cta="팀 찾기" onCta={() => { window.location.href = '/teams'; }} />
            : model.teams.map((team) => <MyTeamCard key={team.id} team={team} records={model.records ?? null} />)}
        </div>
        {model.dissolvedSection}
      </div>
  );
}

/** 카드 아래 한 줄 — 「내 기록 12경기 · 5골 · 3도움 ›」. 누르면 이 팀으로 좁힌 활동 기록이 열린다. 아직 뛴 경기가 없으면 눌러도 갈 곳이 없어 글만 둔다. */
function MyTeamRecordStrip({ line, loading, userId, teamId }: { line: MyTeamRecordLine | undefined; loading: boolean; userId: string; teamId: string }) {
  if (loading) return <div className="tm-my-team-record-skeleton tm-skeleton" aria-hidden="true" />;
  if (!line || line.appearances === 0) {
    return (
      <div className="tm-my-team-record">
        <span className="tm-my-team-record-label">내 기록</span>
        <span className="tm-my-team-record-value is-empty">아직 뛴 공식 경기가 없어요</span>
      </div>
    );
  }
  return (
    <Link
      className="tm-my-team-record tm-pressable"
      href={`/users/${encodeURIComponent(userId)}/records?teamId=${encodeURIComponent(teamId)}`}
      aria-label={`내 기록: ${line.appearances}경기, ${line.goals}골, ${line.assists}도움. 이 팀 기록 보기`}
    >
      <span className="tm-my-team-record-label">내 기록</span>
      <span className="tm-my-team-record-value tab-num">{`${line.appearances}경기 · ${line.goals}골 · ${line.assists}도움`}</span>
      <ChevronRightIcon size={17} stroke="var(--text-caption)" strokeWidth={2} />
    </Link>
  );
}

function MyTeamCard({ team, records }: { team: MyTeam; records: MyTeamsViewModel['records'] }) {
  const isOwner = team.role === 'owner';
  const isManager = team.role === 'manager' || team.role === 'admin';
  const badgeClass = isOwner || isManager ? 'tm-badge tm-badge-blue' : 'tm-badge tm-badge-grey';
  return (
    <div className="tm-my-team-block">
      <Link className="tm-my-team-card tm-pressable" href={`/teams/${team.id}`}>
        <TeamAvatar teamId={team.id} name={team.name} logoUrl={team.logoUrl} size="lg" />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="tm-my-card-head">
            <div className="tm-text-body-lg">{team.name}</div>
            <span className={badgeClass}>
              {isOwner && <Crown size={11} strokeWidth={2} style={{ marginRight: 3 }} aria-hidden="true" />}
              {team.roleLabel}
            </span>
          </div>
          <div className="tm-text-caption" style={{ marginTop: 4 }}>
            {team.sport} · {team.region} ·{' '}
            {/* P1 숫자:단위 2:1 tabular-nums — 멤버 수 */}
            <span className="tab-num" style={{ fontVariantNumeric: 'tabular-nums' }}>{team.members}</span>명
          </div>
        </div>
        <ChevronRightIcon size={17} stroke="var(--text-caption)" strokeWidth={2} />
      </Link>
      {/* key: 스켈레톤 div 를 빈 기록 줄 div 로 재사용하면 펄스 애니메이션이 빠지는 순간 Chrome 이 줄 전체를 이동으로 센다. */}
      {records ? <MyTeamRecordStrip key={records.loading ? 'loading' : 'ready'} line={records.byTeamId.get(team.id)} loading={records.loading} userId={records.userId} teamId={team.id} /> : null}
    </div>
  );
}
