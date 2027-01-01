'use client';

import { useState } from 'react';
import Link from 'next/link';
import { FlaskConical } from 'lucide-react';
import {
  useV1CreateMockTournament,
  useV1MockSeedAvailability,
  type CreateMockTournamentInput,
  type CreateMockTournamentResult,
  type MockSeedSport,
} from '@/hooks/admin/use-v1-admin-tournaments';
import { InfoDisclosure } from '@/components/v1-ui/info-disclosure';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { ADMIN_FIELD_LABEL_CLASS, ADMIN_INPUT_CLASS } from '../admin-form-styles';
import { AdminButton } from '../admin-button';

const FORMATS: Array<{ value: NonNullable<CreateMockTournamentInput['format']>; label: string }> = [
  { value: 'staged', label: '단계별 대회' },
  { value: 'league', label: '리그' },
  { value: 'knockout', label: '토너먼트' },
  { value: 'group_knockout', label: '조별리그+토너먼트' },
  { value: 'league_knockouts', label: '정규리그+N개 토너먼트' },
  { value: 'ranked_leagues', label: '예선+순위별 결선 리그' },
];

/** 첫 값이 종목 기본 인원이다. */
const LINEUP_SIZES: Record<MockSeedSport, number[]> = { futsal: [6, 5], soccer: [11, 8] };

const STATUSES: Array<{ value: NonNullable<CreateMockTournamentInput['status']>; label: string }> = [
  { value: 'open', label: '모집중' },
  { value: 'in_progress', label: '진행중' },
  { value: 'completed', label: '종료' },
];

/** 서버 MOCK_SEED_MAX_TEAMS_WITH_RESULTS 와 같은 값 — 한 조 라운드로빈에 결과까지 채울 수 있는 팀 수. */
const MAX_TEAMS_WITH_RESULTS = 16;

/** 서버가 400 으로 막는 조합을 누르기 전에 알려준다. 막히지 않으면 null. */
export function mockSeedBlockReason(input: Pick<CreateMockTournamentInput, 'format' | 'teamCount' | 'status' | 'withResults' | 'reviewReady'>): string | null {
  if (input.format === 'staged' && (input.withResults || input.reviewReady || input.status === 'completed')) {
    return '단계별 대회는 세부 설정을 나중에 바꿀 수 있도록 결과 없이 모집중·진행중으로 만들어 주세요.';
  }
  if (input.format === 'ranked_leagues' && (!Number.isInteger(input.teamCount) || (input.teamCount ?? 0) < 8 || (input.teamCount ?? 0) > 32 || (input.teamCount ?? 0) % 4 !== 0)) {
    return '순위별 결선 리그는 8~32팀 중 4의 배수로 선택해 주세요. 20팀은 예선 30경기와 결선 40경기예요.';
  }
  if (input.format === 'league_knockouts' && input.status === 'completed') {
    return '정규리그+N개 토너먼트는 결선 결과를 채우지 않아 모집중·진행중으로만 만들 수 있어요.';
  }
  const withResults = input.withResults || input.reviewReady || input.status === 'completed';
  if (input.format === 'ranked_leagues' && withResults && (input.teamCount ?? 0) > 20) return '순위별 결선 리그는 결과까지 채우면 20팀까지 만들 수 있어요.';
  if (input.status === 'open' && withResults) {
    return '모집중 목업은 경기 결과나 후기 작성 가능 상태로 만들 수 없어요. 상태를 진행중이나 종료로 바꿔 주세요.';
  }
  if (input.format === 'ranked_leagues' && input.reviewReady && input.status !== 'completed') return '후기 작성 가능으로 만들려면 상태를 종료로 바꿔 주세요.';
  if (withResults && (input.format === 'league' || input.format === 'group_knockout') && (input.teamCount ?? 0) > MAX_TEAMS_WITH_RESULTS) {
    return `리그·조별리그+토너먼트는 결과까지 채우면 ${MAX_TEAMS_WITH_RESULTS}팀까지만 만들 수 있어요.`;
  }
  return null;
}

const FIELD_CLASS = ADMIN_INPUT_CLASS;

/**
 * 검증용 목업 대회를 한 번에 만드는 패널 — alpha 전용.
 *
 * 서버가 V1_ENABLE_MOCK_SEED 로 잠그고, 꺼진 환경에서는 availability 가 false 라 이 패널 자체가
 * 렌더되지 않는다(프로덕션에서는 존재조차 하지 않는다).
 *
 * 명단은 항상 채우고 라인업은 항상 비워 둔다 — 라인업 제출을 손으로 테스트하는 게 목적이라
 * 시드가 대신 제출해 버리면 검증할 대상이 사라진다.
 */
export function MockSeedPanel() {
  const [sport, setSport] = useState<MockSeedSport>('futsal');
  const [lineupSize, setLineupSize] = useState(LINEUP_SIZES.futsal[0]);
  const availability = useV1MockSeedAvailability(sport);
  const createMock = useV1CreateMockTournament();
  const [format, setFormat] = useState<NonNullable<CreateMockTournamentInput['format']>>('group_knockout');
  const [teamCount, setTeamCount] = useState(4);
  const [status, setStatus] = useState<NonNullable<CreateMockTournamentInput['status']>>('in_progress');
  const [withResults, setWithResults] = useState(false);
  const [reviewReady, setReviewReady] = useState(false);
  const [withLineups, setWithLineups] = useState(false);
  const [created, setCreated] = useState<CreateMockTournamentResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!availability.data?.enabled) return null;

  const ranked = format === 'ranked_leagues';
  const staged = format === 'staged';
  const maxTeamCount = ranked ? availability.data.rankedLeagueMaxTeamCount ?? 0 : availability.data.maxTeamCount ?? 32;
  const usableTeamCount = ranked ? availability.data.rankedLeagueUsableTeamCount ?? 0 : availability.data.usableTeamCount ?? 0;
  const minPlayersPerTeam = ranked ? 7 : availability.data.minPlayersPerTeam ?? 0;
  const teamCountTooHigh = teamCount > maxTeamCount;
  const blockReason = mockSeedBlockReason({ format, teamCount, status, withResults, reviewReady });

  const changeSport = (next: MockSeedSport) => {
    setSport(next);
    setLineupSize(LINEUP_SIZES[next][0]);
    // 순위별 결선 리그는 풋살 규정 전용이라 서버가 축구를 거절한다.
    if (next === 'soccer' && format === 'ranked_leagues') setFormat('group_knockout');
  };

  const submit = () => {
    setError(null);
    createMock.mutate(
      { sport, lineupMaxPlayers: ranked ? undefined : lineupSize, format, teamCount, status, withResults, reviewReady, withLineups: ranked || staged || withLineups },
      {
        onSuccess: (result) => setCreated(result),
        onError: (err) => setError(extractOperatorErrorMessage(err, '목업 대회를 만들지 못했어요.')),
      },
    );
  };

  return (
    <section
      className="rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4"
      aria-labelledby="mock-seed-heading"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <FlaskConical size={15} className="shrink-0 text-[var(--blue700)]" aria-hidden="true" />
          <h2 id="mock-seed-heading" className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)]">
            목업 대회 생성 (alpha 전용)
          </h2>
          <span className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
            {ranked || staged ? '단계형 대회는 참가팀을 배정하면서 경기 명단도 함께 반영해요.' : '라인업은 「라인업까지 제출」을 켤 때만 채워요.'}
          </span>
        </div>
        <div className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
          <InfoDisclosure lead={<>쓸 수 있는 테스트 팀 <strong>{usableTeamCount}팀</strong> · 한 대회 최대 {maxTeamCount}팀</>}>
            실제 사용자가 섞인 팀은 쓰지 않아요.
            {ranked ? <> 등록 명단 7명을 채울 수 있도록 멤버가 7명 이상인 테스트 팀만 사용해요.</> : minPlayersPerTeam > 0 ? (
              <>
                {' '}이 대회 설정은 선발 <strong>{minPlayersPerTeam}명</strong> 이상이라, 멤버가 그보다 적은 팀은
                라인업을 제출할 수 없어 제외돼요.
              </>
            ) : null}
          </InfoDisclosure>
        </div>
      </div>

      {staged && <p className="mt-1.5 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">예선 조별리그 → 각 조 상위 2팀 본선 토너먼트로 만들어요. 세부 설정은 생성 후 대진의 ‘단계·진출팀 관리 → 구성 수정’에서 바꿀 수 있어요. 경기 결과는 비워 둬요.</p>}

      <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-[110px_110px_minmax(180px,1fr)_96px_110px]">
        <label className="flex flex-col">
          <span className={ADMIN_FIELD_LABEL_CLASS}>종목</span>
          <select className={FIELD_CLASS} value={sport} onChange={(e) => changeSport(e.target.value as MockSeedSport)}>
            <option value="futsal">풋살</option>
            <option value="soccer">축구</option>
          </select>
        </label>

        <label className="flex flex-col">
          <span className={ADMIN_FIELD_LABEL_CLASS}>출전 인원</span>
          <select className={FIELD_CLASS} value={ranked ? 6 : lineupSize} disabled={ranked} onChange={(e) => setLineupSize(Number(e.target.value))}>
            {LINEUP_SIZES[sport].map((size) => <option key={size} value={size}>{size}명</option>)}
          </select>
        </label>

        <label className="col-span-2 flex flex-col sm:col-span-1">
          <span className={ADMIN_FIELD_LABEL_CLASS}>형식</span>
          <select className={FIELD_CLASS} value={format} onChange={(e) => setFormat(e.target.value as typeof format)}>
            {FORMATS.filter((option) => sport === 'futsal' || option.value !== 'ranked_leagues').map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>

        <label className="flex flex-col">
          <span className={ADMIN_FIELD_LABEL_CLASS}>팀 수</span>
          <input
            className={`${FIELD_CLASS} ${teamCountTooHigh ? 'border-[var(--red500)]' : ''}`}
            type="number"
            min={2}
            max={maxTeamCount}
            value={teamCount}
            onChange={(e) => setTeamCount(Number(e.target.value))}
            aria-invalid={teamCountTooHigh}
            aria-describedby={teamCountTooHigh ? 'mock-seed-team-count-hint' : undefined}
          />
          {teamCountTooHigh ? (
            <span id="mock-seed-team-count-hint" className="mt-1 text-[length:var(--font-size-caption)] text-[var(--red700)]">
              최대 {maxTeamCount}팀
            </span>
          ) : null}
        </label>

        <label className="flex flex-col">
          <span className={ADMIN_FIELD_LABEL_CLASS}>상태</span>
          <select className={FIELD_CLASS} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            {STATUSES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--list-row-border)] pt-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className="flex h-[var(--admin-field-h,36px)] cursor-pointer items-center gap-1.5">
            <input type="checkbox" checked={withResults} onChange={(e) => setWithResults(e.target.checked)} className="h-4 w-4 accent-[var(--blue500)]" />
            <span className="text-[length:var(--font-size-label)] text-[var(--text-strong)]">경기 결과까지</span>
          </label>

          <label className="flex h-[var(--admin-field-h,36px)] cursor-pointer items-center gap-1.5">
            <input type="checkbox" checked={reviewReady} onChange={(e) => setReviewReady(e.target.checked)} className="h-4 w-4 accent-[var(--blue500)]" />
            <span className="text-[length:var(--font-size-label)] text-[var(--text-strong)]">후기 작성 가능</span>
          </label>

          <label className="flex h-[var(--admin-field-h,36px)] cursor-pointer items-center gap-1.5">
            <input type="checkbox" checked={ranked || staged || withLineups} disabled={ranked || staged} onChange={(e) => setWithLineups(e.target.checked)} className="h-4 w-4 accent-[var(--blue500)]" />
            <span className="text-[length:var(--font-size-label)] text-[var(--text-strong)]">라인업까지 제출</span>
          </label>
        </div>

        <AdminButton
          type="button"
          variant="primary"
          size="sm"
          onClick={submit}
          disabled={createMock.isPending || teamCountTooHigh || blockReason !== null}
          aria-describedby={blockReason ? 'mock-seed-block-reason' : undefined}
        >
          {createMock.isPending ? '만드는 중…' : '목업 대회 만들기'}
        </AdminButton>
      </div>

      {ranked ? <p className="mt-2.5 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">4팀씩 예선을 한 번씩 치른 뒤 같은 순위끼리 결선 리그를 만들어요. 팀당 등록 7명·출전 설정 6명이며, 20팀은 예선 30경기 + 결선 40경기예요. 대진에 팀을 배정하면 경기 명단도 자동 반영돼요. <strong>경기 결과까지</strong>를 켜면 결선까지 공식 결과를 채워요.</p> : null}
      {format === 'league_knockouts' ? (
        <p className="mt-2.5 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
          4팀 안팎으로 조를 나누고, 각 조 윗순위 절반은 상위 토너먼트·나머지는 하위 토너먼트로 보내요.
          <strong> 경기 결과까지</strong>를 켜면 예선 결과와 결선 대진까지 만들어요(결선 경기 결과는 비워 둬요).
        </p>
      ) : null}

      {blockReason ? (
        <p id="mock-seed-block-reason" className="mt-2.5 text-[length:var(--font-size-caption)] text-[var(--orange700)]">{blockReason}</p>
      ) : null}

      {error ? (
        <p role="alert" className="mt-2.5 text-[length:var(--font-size-caption)] text-[var(--red700)]">{error}</p>
      ) : null}

      {created ? (
        <div className="mt-3 border-t border-[var(--list-row-border)] pt-2.5 text-[length:var(--font-size-caption)] text-[var(--text-body)]">
          <p>
            <strong>{created.title}</strong> 생성됨 · {created.teamCount}팀 · 경기 {created.fixtureCount}개
            {created.gamesCreated > 0 ? ` · 운영 콘솔 ${created.gamesCreated}경기 준비됨` : ''}
            {created.lineupsSubmitted > 0 ? ` · 라인업 ${created.lineupsSubmitted}건 제출됨` : ''}{' '}
            <Link href={created.route} className="text-[var(--blue700)] underline">대회 보기</Link>
            {created.format === 'staged' && <> · <Link href={`/admin/tournaments/${encodeURIComponent(created.tournamentId)}/bracket`} className="text-[var(--blue700)] underline">단계 설정하러 가기</Link></>}
          </p>

          {created.teams?.length ? (
            <details className="mt-2 border-t border-[var(--list-row-border)] pt-2">
              <summary className="cursor-pointer font-semibold text-[var(--text-strong)]">
                이 대회에 들어간 테스트 계정 ({created.teams.reduce((sum, team) => sum + team.accounts.length, 0)}명)
              </summary>
              <p className="mt-2 text-[var(--text-muted)]">
                아래 계정으로 로그인하면 팀장·팀원 각 시점의 화면을 확인할 수 있어요.
                비밀번호는 <strong>모든 테스트 계정이 같은 값</strong>을 쓰며, 이 저장소는 공개돼 있어 화면에 싣지 않아요 — 운영자에게 전달받은 공통 비밀번호를 사용하세요.
              </p>
              <ul className="mt-2 space-y-2">
                {created.teams.map((team) => (
                  <li key={team.teamId}>
                    <p className="font-medium text-[var(--text-strong)]">{team.teamName}</p>
                    <ul className="mt-0.5 space-y-0.5">
                      {team.accounts.map((account) => (
                        <li key={account.email} className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[var(--text-body)]">{account.email}</span>
                          <span className="text-[var(--text-muted)]">
                            {account.nickname}
                            {account.role === 'owner' ? ' · 팀장' : account.role === 'manager' ? ' · 운영진' : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
