'use client';

import { useId, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronDown } from 'lucide-react';
import { Card } from '@/components/v1-ui/primitives';
import { Button } from '@/components/v1-ui/button';
import { useV1TeamGameRoster, type V1GameRosterView } from '@/hooks/use-v1-game-roster';
import { V1ApiError } from '@/lib/api-client';
import { gameRosterErrorMessage } from '@/lib/game-roster-errors';
import { gameRosterReasonLabel } from '@/lib/v1-status-labels';
import { gameRosterScreenPath } from '@/lib/game-roster-routes';
import { GAME_ROSTER_TITLE } from '@/lib/roster-presentation';
import { RegistrationRosterEntry } from './registration-roster-entry';
import type { MyMatchRosterTeam } from './use-my-match-roster-team';

/** 우리 팀 명단이 없거나(404 — 친선·명단 없음·대진이 바뀜) 볼 수 없는(401·403) 경우는 카드가 없는 게 정상이다. */
function isExpectedAbsence(error: unknown): boolean {
  return error instanceof V1ApiError && [401, 403, 404].includes(error.statusCode);
}

/**
 * 경기 상세의 "우리 팀 출전" 카드(Task 179 ①) — 대회·리그 경기 상세가 같이 쓴다.
 * 출전 인원·빠진 사람 요약은 우리 팀 팀원 모두, "명단 조정"(빠른 선택 시트 ③)은 서버가 편집 가능하다고 한
 * 사람(팀장·매니저·운영자)에게만. 상대팀 명단은 여기서 다루지 않는다 — 공개 기록 본문의 라인업이 그 몫이다.
 */
export function MatchTeamRosterCard({
  team,
  footer,
  showRegistrationRosterEntry = true,
}: {
  team: MyMatchRosterTeam;
  showRegistrationRosterEntry?: boolean;
  /** 카드 맨 아래 한 줄 — 화면이 명단과 내 행을 보고 정한다(리그 경기 상세의 "내 기록 연결"). */
  footer?: (context: { view: V1GameRosterView; viewerRow: V1GameRosterView['base'][number] | undefined }) => ReactNode;
}) {
  if (team.status === 'none' || team.status === 'loading') return null;
  if (team.status === 'error') {
    if (isExpectedAbsence(team.error)) return null;
    return (
      <Card pad={16}>
        <h2 className="tm-text-body-lg" style={{ fontWeight: 700, margin: 0 }}>
          {GAME_ROSTER_TITLE}
        </h2>
        <p className="tm-text-caption" style={{ margin: '4px 0 0' }}>
          {gameRosterErrorMessage(team.error, '우리 팀 경기 정보를 불러오지 못했어요.')}
        </p>
      </Card>
    );
  }
  return <ResolvedRosterCard teamId={team.teamId} gameId={team.gameId} viewerUserId={team.viewerUserId} footer={footer} showRegistrationRosterEntry={showRegistrationRosterEntry} />;
}

function ResolvedRosterCard({
  teamId,
  gameId,
  viewerUserId,
  footer,
  showRegistrationRosterEntry = true,
}: {
  teamId: string;
  gameId: string;
  viewerUserId: string;
  showRegistrationRosterEntry?: boolean;
  footer?: Parameters<typeof MatchTeamRosterCard>[0]['footer'];
}) {
  const roster = useV1TeamGameRoster(teamId, gameId);

  if (roster.isError) {
    if (isExpectedAbsence(roster.error)) return null;
    return (
      <Card pad={16}>
        <h2 className="tm-text-body-lg" style={{ fontWeight: 700, margin: 0 }}>
          {GAME_ROSTER_TITLE}
        </h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
          <p className="tm-text-caption" style={{ margin: 0 }}>
            {gameRosterErrorMessage(roster.error, '우리 팀 출전 명단을 불러오지 못했어요.')}
          </p>
          <Button variant="outline" size="sm" onClick={() => void roster.refetch()}>
            다시 불러오기
          </Button>
        </div>
      </Card>
    );
  }
  const data = roster.data;
  if (data === undefined) {
    return <div className="tm-skeleton" style={{ height: 120, borderRadius: 'var(--radius-control)' }} />;
  }

  return (
    <Card pad={16}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <h2 className="tm-text-body-lg" style={{ fontWeight: 700, margin: 0 }}>
          {GAME_ROSTER_TITLE}
        </h2>
        <span className="tm-badge tm-badge-sm tm-badge-green">{data.counts.participating}명</span>
      </div>
      <p className="tm-text-caption" style={{ margin: '8px 0 0' }}>
        {rosterSummaryLine(data)}
      </p>
      {data.legacyLineupPending ? (
        <p className="tm-text-caption" style={{ margin: '4px 0 0' }}>
          예전에 저장한 참석명단이 아직 경기 기록에 쓰이고 있어요.
        </p>
      ) : null}
      <RosterPeople view={data} />
      <RosterFooter view={data} href={gameRosterScreenPath(teamId, gameId)} />
      {showRegistrationRosterEntry ? <RegistrationRosterEntry view={data} variant="inline" /> : null}
      {footer?.({ view: data, viewerRow: data.base.find((row) => row.userId === viewerUserId) })}
    </Card>
  );
}

type RosterPerson = V1GameRosterView['participants'][number];

function jerseyLabel(row: Pick<RosterPerson, 'jerseyNumber'>): string | null {
  return row.jerseyNumber === null ? null : String(row.jerseyNumber);
}

/** 이름 한 줄 — 등번호는 흐린 글씨로 앞에, 없으면 이름만. */
function PersonRow({ row, note }: { row: Pick<RosterPerson, 'displayName' | 'jerseyNumber'>; note?: string | null }) {
  const jersey = jerseyLabel(row);
  return (
    <li style={{ display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0 }}>
      {jersey === null ? null : (
        <span style={{ minWidth: 18, color: 'var(--text-muted)', fontWeight: 600 }}>{jersey}</span>
      )}
      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        {row.displayName}
        {note ? <span className="tm-text-caption"> · {note}</span> : null}
      </span>
    </li>
  );
}

/** 빠진 선수 한 줄 뒤에 붙는 사유 — 사유가 없으면 붙이지 않는다. */
function outReasonNote(label: string | null, reason: string | null): string | null {
  const reasonLabel = gameRosterReasonLabel(reason);
  if (label === null) return reasonLabel;
  return reasonLabel === null ? label : `${label} (${reasonLabel})`;
}

/**
 * 출전 선수 전체 — 평소엔 접어 두고 "선수 전체 보기"를 눌러야 이름이 나온다(칩 3개 + "+N" 대신).
 * 빠진 선수(제외·결장·출전정지)는 펼친 안쪽 아래 구역에 이유와 함께 모은다.
 */
function RosterPeople({ view }: { view: V1GameRosterView }) {
  const panelId = useId();
  const [expanded, setExpanded] = useState(false);
  const outCount = view.excluded.length + view.unavailable.length + view.suspended.length;
  if (view.participants.length === 0 && outCount === 0) return null;
  return (
    <div>
      <button
        type="button"
        className="tm-on-tint"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => setExpanded((current) => !current)}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          width: '100%',
          minHeight: 44,
          marginTop: 8,
          padding: '0 12px',
          border: 0,
          borderRadius: 'var(--radius-control)',
          background: 'var(--grey100)',
          color: 'var(--text-strong)',
          font: 'inherit',
          fontSize: 'var(--font-size-body-sm)',
          fontWeight: 600,
          textAlign: 'left',
          cursor: 'pointer',
        }}
      >
        <span>선수 전체 보기</span>
        <ChevronDown
          size={18}
          aria-hidden="true"
          style={{ flexShrink: 0, color: 'var(--text-muted)', transform: expanded ? 'rotate(180deg)' : undefined }}
        />
      </button>
      {expanded ? (
        <div id={panelId}>
          {view.participants.length > 0 ? (
            <ul
              aria-label="우리 팀 출전 선수"
              style={{
                listStyle: 'none',
                margin: '8px 0 0',
                padding: '0 4px',
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                gap: '6px 12px',
                fontSize: 'var(--font-size-body-sm)',
              }}
            >
              {view.participants.map((row) => (
                <PersonRow key={row.userId} row={row} />
              ))}
            </ul>
          ) : null}
          {outCount > 0 ? (
            <div style={{ margin: '12px 4px 0', paddingTop: 10, borderTop: '1px solid var(--border)' }}>
              <p className="tm-text-caption" style={{ margin: '0 0 6px', fontWeight: 700, color: 'var(--text)' }}>
                빠진 선수 {outCount}명
              </p>
              <ul
                aria-label="우리 팀 빠진 선수"
                style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6, fontSize: 'var(--font-size-body-sm)', color: 'var(--text)' }}
              >
                {view.excluded.map((row) => (
                  <PersonRow key={`ex-${row.adjustmentId}`} row={row} note={gameRosterReasonLabel(row.reason)} />
                ))}
                {view.unavailable.map((row) => (
                  <PersonRow key={`un-${row.unavailabilityId}`} row={row} note={outReasonNote('결장', row.reason)} />
                ))}
                {view.suspended.map((row) => (
                  <PersonRow key={`su-${row.userId}`} row={row} note={`출전정지 (${row.remainingMatches}경기 남음)`} />
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function RosterFooter({ view, href }: { view: V1GameRosterView; href: string }) {
  if (view.editable) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        <span className="tm-text-caption">경기 시작 전까지 바꿀 수 있어요</span>
        <Link className="tm-btn tm-btn-sm tm-btn-outline" style={{ whiteSpace: 'nowrap', flexShrink: 0 }} href={href}>출전 관리</Link>
      </div>
    );
  }
  return (
    <div style={{ marginTop: 8 }}>
      {view.gameState !== 'SCHEDULED' ? <p className="tm-text-caption">경기가 시작돼 명단을 바꿀 수 없어요.</p> : null}
      <Link className="tm-btn tm-btn-sm tm-btn-outline" href={href}>경기 출전 보기</Link>
    </div>
  );
}

/**
 * "참가 명단 기준 · 1명 빠짐" — 결장·출전정지는 따로 센다(계산이 뺀 사람이라 사유가 다르다).
 * 이름과 사유는 "선수 전체 보기"를 펼친 안쪽 "빠진 선수" 구역에 있다.
 */
export function rosterSummaryLine(view: V1GameRosterView): string {
  const basis = view.baseSource === 'TEAM_MEMBERS' ? '팀원 기준' : '참가 명단 기준';
  const parts = [basis];
  parts.push(view.excluded.length === 0 ? '빠진 선수 없음' : `${view.excluded.length}명 빠짐`);
  if (view.unavailable.length > 0) parts.push(`결장 ${view.unavailable.length}명`);
  if (view.suspended.length > 0) parts.push(`출전정지 ${view.suspended.length}명`);
  return parts.join(' · ');
}
