'use client';

import Link from 'next/link';
import { ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/v1-ui/button';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';
import { ProfileAvatar } from '@/components/users/public-profile-client';
import { TeamMatchClaimMyRecordSection } from '@/components/public-game-records/claim-my-record';
import { PlusIcon } from '@/components/v1-ui/icons';
import { LateLineupAdditionSheet } from '@/components/team-matches/late-lineup-addition-sheet';
import { useV1TeamMatch, useV1TeamMatchLineup } from '@/hooks/use-v1-api';
import {
  useTeamMatchRecord,
  useMutateTeamMatchRecord,
  type SharedGoal,
  type SharedPublicGoalEvent,
  type SharedRecord,
  type SharedSubMatch,
  type RecordChange,
  type RecordCommand,
} from '@/hooks/use-team-match-record';
import { extractErrorMessage, extractErrorMessageUnlessGated } from '@/lib/error-message';
import { isV1NetworkError, V1ApiError } from '@/lib/api-client';
import { randomUuid } from '@/lib/uuid';
import { fixtureDetailHref } from '@/lib/fixture-detail-route';
import { sharedRecordPhaseLabel, sharedRecordActionLabel } from '@/lib/v1-status-labels';
import { displayInitials } from '@/lib/display-initials';
import {
  eventPresentation,
  presentGameEventParticipantName,
  periodPrefix,
} from '@/components/public-game-records/format';
import styles from './team-match-shared-record.module.css';

// 득점자의 소속팀이 내 팀이 아니면 상대 팀 득점이다. 소속을 알 수 없으면 내 것임을 보장할 수 없으니 상대로 본다.
// 운영자는 내 팀이 없어 "상대 팀"이라는 표현이 성립하지 않는다.
function isOpponentGoal(data: SharedRecord, goal: SharedGoal) {
  if (!data.ownSideId) return false;
  const player = data.participants.find((p) => p.id === goal.participantId);
  return (player?.sideId ?? (goal.ownGoal ? null : goal.sideId)) !== data.ownSideId;
}

// 진행 중 기록에서 득점을 지우거나 바꾸는 동작이 상대 팀 몫을 건드리는 경우의 안내 문구. 서버는 득점이 바뀔 때마다 양 팀 종료 확인을 모두 비운다.
// 내 득점이고 상대 확인도 없으면 흔한 수정이라 빈 배열이고, 호출부는 묻지 않는다.
function liveRiskNotes(data: SharedRecord, goal: SharedGoal | null, verb = '지우면') {
  return [
    goal && isOpponentGoal(data, goal) ? '상대 팀이 기록한 득점이에요.' : null,
    data.confirmations.some((c) => c.sideId !== data.ownSideId) ? `${verb} ${data.ownSideId ? '상대' : '양'} 팀의 종료 확인도 취소돼요.` : null,
  ].filter((note): note is string => note !== null);
}

function goalLabel(data: SharedRecord, goal: SharedGoal | null) {
  if (!goal) return '기록 없음';
  const player = data.participants.find((p) => p.id === goal.participantId);
  const side = data.sides.find((s) => s.id === (player?.sideId ?? (goal.ownGoal ? null : goal.sideId)));
  const creditedSide = data.sides.find((s) => s.id === goal.sideId);
  const subMatch = data.subMatches?.find((row) => row.id === goal.subMatchId);
  return `${subMatch ? `${subMatch.title} · ` : ''}${side?.name ?? '소속팀 미상'} · ${player?.name ?? '득점자 미상'}${goal.ownGoal ? ` (자책골 · ${creditedSide?.name ?? '상대팀'} 득점으로 반영)` : ''}${goal.minute === null ? '' : ` · ${goal.minute}분`}`;
}

// 확정된 결과에서 폼 없이 한 번에 실행되는 동작 뒤에 붙는 한 줄 — 서버가 정정 리비전을 만들고 전적·개인 기록을 다시 투영한다.
const OFFICIAL_CHANGE_NOTE = '새 공식 결과가 생기고 양 팀 전적과 개인 기록이 바로 바뀌어요.';

function subMatchScore(data: SharedRecord, subMatch: SharedSubMatch, sideKey: 'HOME' | 'AWAY') {
  const sideId = data.sides.find((side) => side.key === sideKey)?.id;
  return subMatch.scores.find((score) => score.sideId === sideId)?.score ?? null;
}

const RESULT_AXIS_COLUMNS = 'minmax(0, 1fr) 64px minmax(0, 1fr)';

function GoalIcon({ ownGoal }: { ownGoal: boolean }) {
  return (
    <svg
      aria-hidden="true"
      className={styles.goalIcon}
      data-goal-marker={ownGoal ? 'own-goal' : 'goal'}
      style={{ color: ownGoal ? 'var(--red500)' : 'var(--text-strong)' }}
      viewBox="0 0 24 24"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="m12 7 3 2.2-1.1 3.5h-3.8L9 9.2 12 7Z" />
      <path d="m9 9.2-3.2.2M15 9.2l3.2.2M10.1 12.7l-2 3M13.9 12.7l2 3M8.1 15.7l.7 3M15.9 15.7l-.7 3" />
    </svg>
  );
}

function GoalEventRow({
  event,
  sideKey,
  periodCount,
  singleExtra,
}: {
  event: SharedPublicGoalEvent;
  sideKey: 'HOME' | 'AWAY';
  periodCount?: number | null;
  singleExtra?: boolean;
}) {
  const eventType = event.ownGoal ? 'OWN_GOAL' : 'GOAL';
  const presentation = eventPresentation({ type: eventType, cardColor: null });
  const playerName = presentGameEventParticipantName(eventType, event.participantName);
  const periodText = event.period == null ? '' : periodPrefix(event.period, periodCount, singleExtra);
  const content = (
    <span>
      {periodText}
      {event.minute === null ? '' : `${event.minute}′ `}
      {playerName}
    </span>
  );

  return (
    <div
      role="listitem"
      aria-label={`${sideKey === 'HOME' ? '홈' : '원정'} ${periodText}${event.minute === null ? '' : `${event.minute}분 `}${playerName} ${presentation.label}`}
      className={styles.goalEventRow}
      style={{ gridTemplateColumns: RESULT_AXIS_COLUMNS }}
    >
      <div className={styles.goalEventHome}>{sideKey === 'HOME' ? content : null}</div>
      <div className={styles.goalEventMarker}>
        <GoalIcon ownGoal={event.ownGoal} />
        <span className="sr-only">{presentation.label}</span>
        {presentation.badge ? <span className={styles.ownGoalBadge}>{presentation.badge}</span> : null}
      </div>
      <div className={styles.goalEventAway}>{sideKey === 'AWAY' ? content : null}</div>
    </div>
  );
}

function GoalEventList({
  events,
  sides,
  periodCount,
  singleExtra,
}: {
  events: readonly SharedPublicGoalEvent[];
  sides: SharedRecord['sides'];
  periodCount?: number | null;
  singleExtra?: boolean;
}) {
  const sideKeyById = new Map(sides.map((side) => [side.id, side.key] as const));
  const ordered = events
    .map((event, index) => ({ event, index }))
    .sort((a, b) => (a.event.period ?? Number.MAX_SAFE_INTEGER) - (b.event.period ?? Number.MAX_SAFE_INTEGER)
      || (a.event.minute ?? Number.MAX_SAFE_INTEGER) - (b.event.minute ?? Number.MAX_SAFE_INTEGER)
      || a.index - b.index);
  return (
    <div role="list" aria-label="득점 기록" className={styles.goalEventList}>
      {ordered.map(({ event, index }) => {
        const sideKey = sideKeyById.get(event.sideId);
        const key = `${event.subMatchId ?? 'match'}-${event.minute ?? 'unknown'}-${index}`;
        if (!sideKey) {
          return (
            <div key={key} role="listitem" className={styles.invalidGoalEvent}>
              득점 팀 정보를 확인할 수 없어요.
            </div>
          );
        }
        return <GoalEventRow key={key} event={event} sideKey={sideKey} periodCount={periodCount} singleExtra={singleExtra} />;
      })}
    </div>
  );
}

function GoalEventsAccordion({ data }: { data: SharedRecord }) {
  const panelId = useId();
  const [expanded, setExpanded] = useState(false);
  const events = data.goalEvents;
  const scoresVisible = data.sides.length > 0 && data.sides.every((side) => side.score !== null);
  if (data.phase !== 'official' || !scoresVisible || events === undefined) return null;
  if (events.length === 0) return <p className={styles.noGoals}>등록된 득점이 없어요.</p>;

  const sections = data.subMatches.length === 0
    ? [{ id: 'match', title: null, events }]
    : [
        ...data.subMatches.map((subMatch) => ({
          id: subMatch.id,
          title: subMatch.title,
          events: events.filter((event) => event.subMatchId === subMatch.id),
        })),
        {
          id: 'unassigned',
          title: '기타',
          events: events.filter((event) => event.subMatchId === null),
        },
      ].filter((section) => section.events.length > 0);

  return (
    <div className={styles.goalAccordion}>
      <button
        type="button"
        className={styles.goalAccordionToggle}
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => setExpanded((current) => !current)}
      >
        <span>{expanded ? '득점 기록 접기' : '득점 기록 보기'} ({events.length})</span>
        <ChevronDown aria-hidden="true" size={18} className={styles.goalAccordionChevron} data-expanded={expanded} />
      </button>
      {expanded ? (
        <div id={panelId} className={styles.goalAccordionPanel}>
          {sections.map((section) => (
            <section key={section.id} aria-label={section.title ?? '전체 득점 기록'}>
              {section.title ? <h3 className={styles.goalSectionTitle}>{section.title}</h3> : null}
              <GoalEventList events={section.events} sides={data.sides} periodCount={data.periodCount} singleExtra={data.singleExtraPeriod} />
            </section>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function TeamMatchSharedRecord({ teamMatchId, admin = false }: { teamMatchId: string; admin?: boolean }) {
  const query = useTeamMatchRecord(teamMatchId);
  const mutation = useMutateTeamMatchRecord(teamMatchId);
  const [editing, setEditing] = useState<{ goal: SharedGoal | null; version: number; subMatchId: string | null } | null>(null);
  const [subMatchForm, setSubMatchForm] = useState<{ subMatch: SharedSubMatch | null; version: number; title: string } | null>(null);
  const [endPrompt, setEndPrompt] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const previousVersion = useRef<number | null>(null);
  const goalFormOpener = useRef<HTMLElement | null>(null);
  const { confirm, ConfirmModal: confirmModal } = useConfirm();
  const data = query.data;
  const router = useRouter();
  // Competition fixtures have their own public detail contract. Regular leagues also
  // carry tournamentId, so choose league ownership first.
  const competitionId = data?.leagueId ?? data?.tournamentId;
  const handoffHref = admin ? null : data?.phase === 'managed' && competitionId
    ? fixtureDetailHref({ isRegularLeague: !!data.leagueId, competitionId, fixtureId: teamMatchId })
    : null;
  useEffect(() => {
    if (handoffHref) router.replace(handoffHref);
  }, [handoffHref, router]);

  useEffect(() => {
    if (data && previousVersion.current !== null && previousVersion.current !== data.version) setAnnouncement('공동 경기 기록이 업데이트됐어요.');
    if (data) previousVersion.current = data.version;
  }, [data]);

  // 폼이 닫히면(취소·저장) 연 버튼으로 포커스를 돌려 키보드·스크린리더 사용자가 작업 맥락을 잃지 않게 한다.
  const goalFormOpen = editing !== null;
  useEffect(() => {
    if (goalFormOpen) return;
    const opener = goalFormOpener.current;
    goalFormOpener.current = null;
    if (opener?.isConnected) opener.focus();
  }, [goalFormOpen]);
  function openGoalForm(opener: HTMLElement, goal: SharedGoal | null, subMatchId: string | null) {
    if (!data) return;
    goalFormOpener.current = opener;
    mutation.reset();
    setEditing({ goal, version: data.version, subMatchId });
  }

  const uncertain = mutation.isError && (!(mutation.error instanceof V1ApiError) || isV1NetworkError(mutation.error) || mutation.error.statusCode >= 500);
  // 활동 정보·휴대폰 인증 게이트는 안내 창이 따로 알리니 저장 오류 상자를 그리지 않는다(null).
  const saveError = mutation.isError ? extractErrorMessageUnlessGated(mutation.error, '저장하지 못했어요.') : null;
  async function command(input: Omit<RecordCommand, 'commandId' | 'expectedVersion'>, version = data?.version ?? 0) {
    try {
      await mutation.mutateAsync({ ...input, expectedVersion: version, commandId: randomUuid() });
      setEditing(null);
      setSubMatchForm(null);
      setEndPrompt(null);
    } catch {
      // useMutation exposes the actual error while local form state stays intact.
    }
  }
  // 확정된 결과의 득점 삭제·변경 되돌리기는 누르는 즉시 공식 결과를 바꾼다 — 그 앞에는 확인 창을 둔다(H9 A).
  // 진행 중 기록은 이력으로 되돌릴 수 있어 즉시 반영하되, 삭제만은 상대 팀 몫이 걸릴 때 묻는다(deleteGoal).
  // 확인하는 동안 바뀐 기록은 열었던 버전으로 막는다.
  async function commandAfterConfirm(input: Omit<RecordCommand, 'commandId' | 'expectedVersion'>, prompt: { title: string; message: string; confirmLabel: string }, needsConfirm = data?.phase === 'official') {
    if (!data) return;
    const version = data.version;
    if (needsConfirm && !(await confirm({ ...prompt, tone: 'danger' }))) return;
    await command(input, version);
  }
  const deleteGoal = (goal: SharedGoal) => {
    if (!data) return;
    const label = goalLabel(data, goal);
    const prompt = { title: '득점을 삭제할까요?', confirmLabel: '득점 삭제' };
    if (data.phase === 'official') {
      void commandAfterConfirm({ action: 'delete', goalId: goal.id }, { ...prompt, message: `${label} 득점을 지우면 ${OFFICIAL_CHANGE_NOTE}` });
      return;
    }
    const notes = liveRiskNotes(data, goal);
    void commandAfterConfirm({ action: 'delete', goalId: goal.id }, { ...prompt, message: `${label} ${notes.join(' ')} 지울까요?` }, notes.length > 0);
  };
  const undoChange = (change: RecordChange) => {
    if (!data) return;
    const prompt = { title: '이 변경을 되돌릴까요?', confirmLabel: '변경 되돌리기' };
    if (data.phase === 'official') {
      void commandAfterConfirm({ action: 'undo', changeId: change.id }, { ...prompt, message: `이 변경을 되돌리면 ${OFFICIAL_CHANGE_NOTE}` });
      return;
    }
    // 되돌리면 지금 있는 득점이 사라지거나 바뀐다. 이미 지워진 득점을 되살리는 되돌리기는 득점을 잃지 않는다.
    const current = change.goalId ? data.goals.find((g) => g.id === change.goalId) : undefined;
    const notes = liveRiskNotes(data, current ?? null, '되돌리면');
    void commandAfterConfirm({ action: 'undo', changeId: change.id }, { ...prompt, message: `${current ? `${goalLabel(data, current)} ` : ''}${notes.join(' ')} 되돌릴까요?` }, notes.length > 0);
  };

  if (!data) {
    return query.isError
      ? <main className={styles.page}><h1>경기 기록을 불러오지 못했어요</h1><p role="alert">{extractErrorMessage(query.error, '경기 기록을 불러오지 못했어요.')}</p><Button onClick={() => void query.refetch()}>다시 불러오기</Button></main>
      : <PageSkeleton />;
  }
  if (handoffHref) return <PageSkeleton />;

  const home = data.sides.find((s) => s.key === 'HOME');
  const away = data.sides.find((s) => s.key === 'AWAY');
  const subMatches = data.subMatches ?? [];
  const disabled = mutation.isPending || uncertain || query.isError;
  const ownConfirmed = data.confirmations.some((c) => c.sideId === data.ownSideId);
  const controlsOpen = !!editing || !!subMatchForm;
  // Existing official results are readable here, but their actor identity does
  // not enable shared writing, confirmations, or promises of future changes.
  const legacyReadOnly = data.phase === 'legacy';
  const legacyResultUnavailable = legacyReadOnly && (home?.score == null || away?.score == null);
  const legacyDetailHref = admin ? `/admin/team-matches/${encodeURIComponent(teamMatchId)}`
    : `/team-matches/${encodeURIComponent(teamMatchId)}?view=detail`;
  const showGoalSection = subMatches.length === 0 && !legacyResultUnavailable;
  const hasPrimaryContent = subMatches.length > 0 || data.canEdit || showGoalSection;
  const showConfirmations = !legacyReadOnly && data.participant && data.phase !== 'cancelled';
  const showHistory = (data.participant || data.operator) && (!legacyReadOnly || data.history.length > 0);
  const hasAsideContent = showConfirmations || showHistory;

  return <main className={styles.page}>
    {admin && <Link className={styles.openLink} href={`/admin/team-matches/${teamMatchId}`}>팀매치 운영 상세로</Link>}
    <header className={styles.header}>
      <div>
        <h1>{legacyReadOnly ? '경기 기록' : '함께 쓰는 경기 기록'}</h1>
        <p className={styles.muted}>{data.title}</p>
      </div>
      <span className={`tm-badge ${data.phase === 'cancelled' ? 'tm-badge-grey' : 'tm-badge-green'}`}>{sharedRecordPhaseLabel(data.phase)}</span>
    </header>

    <div role="status" className="sr-only">{announcement}</div>
    {query.isError && <div role="alert" className={`${styles.notice} ${styles.error}`}>동기화가 끊겼어요. 마지막으로 받은 기록을 표시하고 있어요. <Button size="sm" onClick={() => void query.refetch()}>다시 연결</Button></div>}
    {saveError !== null && <div role="alert" className={`${styles.notice} ${styles.error}`}>
      {saveError}
      {uncertain && <><p>저장 여부를 확인하지 못했어요. 같은 요청으로 재시도하면 중복 등록되지 않아요.</p><Button onClick={() => { if (mutation.variables) mutation.mutate(mutation.variables, { onSuccess: () => { setEditing(null); setSubMatchForm(null); setEndPrompt(null); } }); }}>저장 재시도</Button></>}
    </div>}

    <section className={styles.board} aria-label="공동 점수판">
      <div className={styles.muted}>{data.phase === 'official' ? (data.officialCorrected ? '운영팀이 정정한 최종 결과' : '양 팀이 확인한 최종 결과') : data.canEdit ? '양 팀 참가자가 함께 기록하고 있어요 · 2초마다 자동 반영' : '경기 현황'}</div>
      {legacyResultUnavailable ? <div className={styles.notice}>
        <p>현재 공개 공식 경기 기록을 확인할 수 없어요.</p>
        <Link className={styles.openLink} href={legacyDetailHref}>경기 상세 보기</Link>
      </div> : <div className={styles.score}>
        <div className={styles.team}>{home?.name}</div>
        <strong aria-label={`점수 ${home?.score ?? '?'} 대 ${away?.score ?? '?'}`}>{home?.score ?? '?'} : {away?.score ?? '?'}</strong>
        <div className={styles.team}>{away?.name}</div>
      </div>}
      {data.canEdit && subMatches.length === 0 && <Button block onClick={(event) => openGoalForm(event.currentTarget, null, null)} disabled={disabled || controlsOpen}>득점 추가</Button>}
      {!legacyReadOnly && data.teamAuthority && data.phase !== 'cancelled' && <p className={styles.muted}><span className="tm-badge tm-badge-sm tm-badge-blue">팀장 권한</span> 팀장·매니저는 명단에 없어도 기록하고 종료를 확인할 수 있어요.</p>}
      {data.phase === 'official' && !data.canEdit && <p className={styles.confirmed}>결과가 확정되어 기록이 잠겼어요.</p>}
      {!legacyReadOnly && data.operator && (data.phase === 'official'
        ? <p className={styles.muted}>확정된 결과를 Teameet 운영으로 고쳐요. 고칠 때마다 새 공식 결과로 남아 전적·개인 기록에 반영되고, 양 팀의 종료 확인과 이전 결과·변경 이력은 그대로예요.</p>
        : <p className={styles.muted}>Teameet 운영으로 양 팀과 함께 기록해요. 수정하면 기존 종료 확인이 초기화되며, 최종 확인은 양 팀이 직접 진행해요.</p>)}
      {!legacyReadOnly && !data.participant && !data.operator && <p className={styles.muted}>참석 선수·팀장·매니저·운영자가 고칠 수 있어요.</p>}
      {admin && (data.phase === 'legacy' || data.phase === 'managed') && <p className={styles.muted}>이 경기는 공동 기록 대상이 아니에요. 기존 경기 운영 화면을 이용해 주세요.</p>}
      {data.phase === 'scheduled' && <p className={styles.muted}>상대팀 확정 후 경기 시작 시간이 되면 기록할 수 있어요.</p>}
    </section>

    {(hasPrimaryContent || hasAsideContent) && <div className={hasPrimaryContent && hasAsideContent ? styles.columns : styles.stack}>
      {hasPrimaryContent && <div className={styles.stack}>
        {!admin && data.phase === 'live' && <LateAdditionSection teamMatchId={teamMatchId} data={data} />}
        {(subMatches.length > 0 || data.canEdit) && <section className={styles.section} aria-labelledby="submatch-heading">
          <div className={styles.sectionHead}>
            <div>
              <h2 id="submatch-heading">서브매치</h2>
              <p className={styles.muted}>필요할 때만 나눠 기록해요. 점수는 자동으로 더해져요.</p>
            </div>
            {data.canEdit && <Button
              size="sm"
              variant="outline"
              disabled={disabled || controlsOpen || subMatches.length >= 20}
              onClick={() => { mutation.reset(); setSubMatchForm({ subMatch: null, version: data.version, title: `${subMatches.length + 1}경기` }); }}
            >
              서브매치 추가
            </Button>}
          </div>

          {subMatchForm && !subMatchForm.subMatch && <form className={styles.inlineForm} onSubmit={(event) => {
            event.preventDefault();
            if (!subMatchForm.title.trim() || subMatchForm.version !== data.version) return;
            void command({
              action: subMatchForm.subMatch ? 'submatch_edit' : 'submatch_add',
              ...(subMatchForm.subMatch ? { subMatchId: subMatchForm.subMatch.id } : {}),
              title: subMatchForm.title.trim(),
            }, subMatchForm.version);
          }}>
            <label className={styles.field}>
              서브매치 이름
              <input
                value={subMatchForm.title}
                maxLength={40}
                autoFocus
                onChange={(event) => setSubMatchForm({ ...subMatchForm, title: event.target.value })}
              />
            </label>
            {subMatchForm.version !== data.version && <p className={styles.error}>다른 참가자가 기록을 바꿨어요. 최신 내용을 확인하고 다시 시도해 주세요.</p>}
            <div className={styles.actions}>
              <Button type="submit" disabled={disabled || !subMatchForm.title.trim() || subMatchForm.version !== data.version}>{subMatchForm.subMatch ? '이름 저장' : '서브매치 만들기'}</Button>
              <Button type="button" variant="ghost" onClick={() => setSubMatchForm(null)} disabled={disabled}>취소</Button>
            </div>
          </form>}

          {subMatches.length === 0
            ? <p className={styles.muted}>서브매치 없이도 지금처럼 공동 점수판을 사용할 수 있어요.</p>
            : <div className={styles.subMatchList}>
              {subMatches.map((subMatch) => {
                const subGoals = data.goals.filter((goal) => goal.subMatchId === subMatch.id);
                return <article className={styles.subMatchCard} key={subMatch.id}>
                  {subMatchForm?.subMatch?.id === subMatch.id ? <form className={styles.cardRenameForm} aria-label={`${subMatch.title} 이름 변경`} onSubmit={(event) => {
                    event.preventDefault();
                    if (!subMatchForm.title.trim() || subMatchForm.version !== data.version) return;
                    void command({ action: 'submatch_edit', subMatchId: subMatch.id, title: subMatchForm.title.trim() }, subMatchForm.version);
                  }}>
                    <label className={styles.field}>
                      서브매치 이름
                      <input value={subMatchForm.title} maxLength={40} autoFocus onChange={(event) => setSubMatchForm({ ...subMatchForm, title: event.target.value })} />
                    </label>
                    {subMatchForm.version !== data.version && <p className={styles.error}>다른 참가자가 기록을 바꿨어요. 최신 내용을 확인하고 다시 시도해 주세요.</p>}
                    <div className={styles.actions}>
                      <Button type="submit" disabled={disabled || !subMatchForm.title.trim() || subMatchForm.version !== data.version}>이름 저장</Button>
                      <Button type="button" variant="ghost" onClick={() => setSubMatchForm(null)} disabled={disabled}>취소</Button>
                    </div>
                  </form> : <div className={styles.subMatchHead}>
                    <div className={styles.subMatchSummary}>
                      <div className={styles.subMatchTitle}>{subMatch.title}</div>
                      <div className={styles.subScore} aria-label={`${subMatch.title} 점수 ${subMatchScore(data, subMatch, 'HOME') ?? '?'} 대 ${subMatchScore(data, subMatch, 'AWAY') ?? '?'}`}>
                        <span>{home?.name}</span>
                        <strong>{subMatchScore(data, subMatch, 'HOME') ?? '?'} : {subMatchScore(data, subMatch, 'AWAY') ?? '?'}</strong>
                        <span>{away?.name}</span>
                      </div>
                    </div>
                    {data.canEdit && <div className={styles.actions}>
                      <Button size="sm" variant="ghost" disabled={disabled || controlsOpen} onClick={() => { mutation.reset(); setSubMatchForm({ subMatch, version: data.version, title: subMatch.title }); }}>이름 수정</Button>
                      <Button size="sm" variant="ghost" disabled={disabled || controlsOpen} onClick={() => void command({ action: 'submatch_delete', subMatchId: subMatch.id })}>삭제</Button>
                    </div>}
                  </div>}
                  {data.canEdit && <Button block size="sm" variant="outline" disabled={disabled || controlsOpen} onClick={(event) => openGoalForm(event.currentTarget, null, subMatch.id)}>이 서브매치에 득점 추가</Button>}
                  {editing && editing.subMatchId === subMatch.id && data.canEdit && <GoalForm
                    key={editing.goal?.id ?? `new-${subMatch.id}`}
                    data={data}
                    goal={editing.goal}
                    subMatchId={subMatch.id}
                    disabled={disabled}
                    stale={editing.version !== data.version}
                    onRefresh={() => setEditing(null)}
                    onCancel={() => setEditing(null)}
                    onSave={(goal) => command({ action: editing.goal ? 'edit' : 'add', ...(editing.goal ? { goalId: editing.goal.id } : {}), ...goal }, editing.version)}
                  />}
                  <GoalRows data={data} goals={subGoals} publicEvents={data.goalEvents?.filter((event) => event.subMatchId === subMatch.id)} disabled={disabled || controlsOpen} canEdit={data.canEdit} onEdit={(goal, opener) => openGoalForm(opener, goal, subMatch.id)} onDelete={deleteGoal} />
                </article>;
              })}
            </div>}
        </section>}

        {showGoalSection && <section className={styles.section}>
          <h2>득점 기록</h2>
          {editing && data.canEdit && <GoalForm
            key={editing.goal?.id ?? 'new'}
            data={data}
            goal={editing.goal}
            subMatchId={null}
            disabled={disabled}
            stale={editing.version !== data.version}
            onRefresh={() => setEditing(null)}
            onCancel={() => setEditing(null)}
            onSave={(goal) => command({ action: editing.goal ? 'edit' : 'add', ...(editing.goal ? { goalId: editing.goal.id } : {}), ...goal }, editing.version)}
          />}
          <GoalRows data={data} goals={data.goals} publicEvents={data.goalEvents} disabled={disabled || controlsOpen} canEdit={data.canEdit} onEdit={(goal, opener) => openGoalForm(opener, goal, null)} onDelete={deleteGoal} />
        </section>}
      </div>}

      {hasAsideContent && <aside className={styles.stack}>
        {showConfirmations && <section className={styles.section}>
          <h2>경기 종료 확인</h2>
          <p className={styles.muted}>각 팀에서 한 명씩 현재 기록을 확인하면 팀매치 한 경기의 최종 결과로 확정돼요. 기록을 수정하면 이전 확인은 취소돼요.</p>
          {data.sides.map((side) => <div className={styles.row} key={side.id}>
            <span>{side.name}</span>
            <span className={data.confirmations.some((c) => c.sideId === side.id) ? styles.confirmed : styles.muted}>{data.confirmations.some((c) => c.sideId === side.id) ? '확인 완료' : '확인 대기'}</span>
          </div>)}
          {data.canEdit && (endPrompt !== null
            ? <div className={styles.notice}>
                <p>실제 경기가 끝났고, 전체 점수와 모든 서브매치의 득점자가 맞나요?</p>
                {endPrompt !== data.version && <p className={styles.error}>기록이 바뀌었어요. 취소 후 최신 기록을 확인해 주세요.</p>}
                <div className={styles.actions}>
                  <Button disabled={disabled || endPrompt !== data.version} onClick={() => void command({ action: 'confirm' }, endPrompt)}>이 기록으로 종료 확인</Button>
                  <Button variant="ghost" onClick={() => setEndPrompt(null)}>취소</Button>
                </div>
              </div>
            : <Button block disabled={disabled || controlsOpen} variant={ownConfirmed ? 'outline' : 'primary'} onClick={() => ownConfirmed ? void command({ action: 'reopen' }) : setEndPrompt(data.version)}>{ownConfirmed ? '종료 확인 취소' : '우리 팀 종료 확인'}</Button>)}
        </section>}

        {showHistory && <details className={styles.section}>
          <summary className={styles.historyTitle}>변경 이력 · {data.history.length}건</summary>
          <p className={styles.muted}>최근 100건 · 누가 바꿨는지 함께 확인해요.</p>
          <ul className={styles.history}>
            {data.history.map((change) => <li key={change.id}>
              <strong>{change.actorName}</strong> · {sharedRecordActionLabel(change.action)}
              <time>{new Date(change.at).toLocaleString('ko-KR')}</time>
              {change.goalId && <p className={styles.muted}>{goalLabel(data, change.before as SharedGoal | null)} → {goalLabel(data, change.after as SharedGoal | null)}</p>}
              {change.subMatchId && !change.goalId && <p className={styles.muted}>{(change.before as SharedSubMatch | null)?.title ?? '없음'} → {(change.after as SharedSubMatch | null)?.title ?? '삭제'}</p>}
              {data.canEdit && change.goalId && <Button variant="ghost" size="sm" disabled={disabled || controlsOpen} onClick={() => undoChange(change)}>이 변경 되돌리기</Button>}
            </li>)}
          </ul>
          {!data.history.length && <p className={styles.muted}>첫 기록을 기다리고 있어요.</p>}
        </details>}
      </aside>}
    </div>}
    {/* 이름만 올라간 게스트를 본인으로 연결하는 입구 — 리그 경기 상세와 같은 컴포넌트다. 경기 기록이 생긴 뒤에만 뜻이 있다. */}
    {!admin && (data.phase === 'live' || data.phase === 'official') ? <TeamMatchClaimEntry teamMatchId={teamMatchId} /> : null}
    {confirmModal}
  </main>;
}

/** 참가팀 소속으로 확인된 사람에게만 — 비참가자는 모달을 연 뒤에야 403 을 받으므로 입구부터 숨긴다. */
function TeamMatchClaimEntry({ teamMatchId }: { teamMatchId: string }) {
  const viewer = useV1TeamMatch(teamMatchId).data?.viewer;
  const isParticipant =
    viewer?.manageableHostTeam === true || viewer?.manageableOpponentTeam === true || viewer?.participantMember === true;
  return isParticipant ? <TeamMatchClaimMyRecordSection teamMatchId={teamMatchId} /> : null;
}

/**
 * 경기 중 우리 팀 명단과 "늦게 온 선수 추가"(H5 A-4). 추가는 참가팀 팀장·매니저만 하고(서버가 강제),
 * 첫 기록 뒤 결과 확정 전(`lateAdditionAllowed`)에만 열린다. 참석명단 조회가 팀장·매니저 전용이라 그 밖엔 부르지 않는다.
 */
function LateAdditionSection({ teamMatchId, data }: { teamMatchId: string; data: SharedRecord }) {
  const viewer = useV1TeamMatch(teamMatchId).data?.viewer;
  const manages = viewer?.manageableHostTeam === true || viewer?.manageableOpponentTeam === true;
  const lineup = useV1TeamMatchLineup(teamMatchId, { enabled: manages }).data;
  const [open, setOpen] = useState(false);
  if (!manages || lineup === undefined || lineup.lateAdditionAllowed !== true) return null;
  const rows = [...lineup.starters, ...lineup.bench];
  const ownCount = data.participants.filter((row) => row.sideId === lineup.sideId).length;
  return <section className={styles.section} aria-labelledby="own-roster-heading">
    <h2 id="own-roster-heading">우리 팀 명단 {ownCount}명</h2>
    {data.teamAuthority ? <p className={styles.muted}>나는 이 경기 명단에 없어요.</p> : null}
    <Button block size="sm" variant="outline" onClick={() => setOpen(true)}><PlusIcon size={16} aria-hidden="true" /> 늦게 온 선수 추가</Button>
    <LateLineupAdditionSheet
      open={open}
      onClose={() => setOpen(false)}
      teamMatchId={teamMatchId}
      candidates={(lineup.eligibleMembers ?? [])
        .filter((member) => !rows.some((row) => 'userId' in row && row.userId === member.userId))
        .map((member) => ({ userId: member.userId, displayName: member.displayName, jerseyNumber: member.jerseyNumber }))
        .sort((a, b) => (a.jerseyNumber ?? Number.MAX_SAFE_INTEGER) - (b.jerseyNumber ?? Number.MAX_SAFE_INTEGER) || a.displayName.localeCompare(b.displayName, 'ko'))}
      takenNumbers={new Set(rows.flatMap((row) => (row.jerseyNumber === null ? [] : [row.jerseyNumber])))}
    />
  </section>;
}

function GoalRows({ data, goals, publicEvents, disabled, canEdit, onEdit, onDelete }: {
  data: SharedRecord;
  goals: SharedGoal[];
  /** 편집용 득점(`goals`)을 받지 못하는 사람(명단 밖 팀원·관전자)에게 서버가 주는 확정 득점 — 읽기 전용(W2-V9). */
  publicEvents?: readonly SharedPublicGoalEvent[];
  disabled: boolean;
  canEdit: boolean;
  onEdit: (goal: SharedGoal, opener: HTMLElement) => void;
  onDelete: (goal: SharedGoal) => void;
}) {
  // A hidden score means the public policy withheld events too; an empty array
  // is not evidence that this finished game had no goals.
  if (data.phase === 'legacy' && data.sides.some((side) => side.score === null)) return null;
  if (goals.length === 0 && publicEvents !== undefined && publicEvents.length > 0) return <GoalEventList events={publicEvents} sides={data.sides} periodCount={data.periodCount} singleExtra={data.singleExtraPeriod} />;
  if (goals.length === 0 && data.phase === 'legacy' && data.sides.some((side) => side.score !== null && side.score > 0)) return <p className={styles.muted}>득점 상세 기록을 확인할 수 없어요.</p>;
  if (goals.length === 0) return <p className={styles.muted}>{data.participant || data.phase === 'legacy' ? '아직 등록된 득점이 없어요.' : '참가자들의 공동 기록으로 점수가 갱신돼요.'}</p>;
  return <div className={styles.goalList}>{goals.map((goal) => {
    const participant = data.participants.find((row) => row.id === goal.participantId);
    const participantName = participant?.name ?? '득점자 미상';
    const sideName = data.sides.find((side) => side.id === (participant?.sideId ?? (goal.ownGoal ? null : goal.sideId)))?.name ?? '소속팀 미상';
    const creditedSideName = data.sides.find((side) => side.id === goal.sideId)?.name ?? '상대팀';
    return <div className={styles.goalRow} key={goal.id} role="group" aria-label={`${participantName} 득점 기록`}>
    <div className={styles.goalPlayer}>
      <ProfileAvatar imageUrl={participant?.profileImageUrl} initials={displayInitials(participantName, { fallback: '?', count: 2 })} size={40} />
      <div className={styles.goalPlayerText}>
        <div className={styles.goalTitleRow}>
          <strong>{participantName}</strong>
          {participant?.guest ? <span className="tm-badge tm-badge-sm tm-badge-grey">게스트</span> : null}
          <span className={styles.goalTime} aria-label={goal.minute !== null ? `득점 시간 ${goal.minute}분` : '득점 시간 없음'}>
            {goal.minute !== null ? `${goal.minute}분` : '시간 없음'}
          </span>
        </div>
        <p className={styles.goalMeta}>
          <span className={styles.goalTeam}>{sideName}</span>
          <span aria-hidden="true">·</span>
          <span>{goal.ownGoal ? '자책골' : '득점'}</span>
          {participant?.guest ? <><span aria-hidden="true">·</span><span>개인 기록엔 안 남아요</span></> : null}
        </p>
        {goal.ownGoal ? <p className={styles.goalMeta}>{creditedSideName} 득점으로 반영</p> : null}
      </div>
    </div>
    {canEdit && <div className={styles.goalActions} role="group" aria-label={`${participantName} 득점 관리`}>
      <Button size="sm" variant="ghost" disabled={disabled} aria-label={`${goalLabel(data, goal)} 수정`} onClick={(event) => onEdit(goal, event.currentTarget)}>수정</Button>
      <Button size="sm" variant="ghost" className={styles.goalDeleteAction} disabled={disabled} aria-label={`${goalLabel(data, goal)} 삭제`} onClick={() => onDelete(goal)}>삭제</Button>
    </div>}
  </div>})}</div>;
}

function GoalForm({ data, goal, subMatchId, disabled, stale, onCancel, onRefresh, onSave }: {
  data: SharedRecord;
  goal: SharedGoal | null;
  subMatchId: string | null;
  disabled: boolean;
  stale: boolean;
  onCancel: () => void;
  onRefresh: () => void;
  onSave: (goal: Omit<SharedGoal, 'id'>) => Promise<void>;
}) {
  const [sideId, setSideId] = useState(goal?.sideId ?? data.ownSideId ?? data.sides[0]?.id ?? '');
  const [participantId, setParticipantId] = useState(goal?.participantId ?? '');
  const [ownGoal, setOwnGoal] = useState(goal?.ownGoal ?? false);
  const [minute, setMinute] = useState(goal?.minute?.toString() ?? '');
  const candidates = data.participants.filter((p) => ownGoal ? p.sideId !== sideId : p.sideId === sideId);
  const duplicate = !goal && data.goals.some((g) => g.subMatchId === subMatchId && g.sideId === sideId && g.participantId === (participantId || null) && g.minute === (minute === '' ? null : Number(minute)) && g.ownGoal === ownGoal);
  const [duplicateConfirmed, setDuplicateConfirmed] = useState(false);
  useEffect(() => setDuplicateConfirmed(false), [sideId, participantId, minute, ownGoal]);

  // 폼은 트리거보다 한참 아래(서브매치 영역 뒤)에 열릴 수 있다 — 보이게 스크롤하고 첫 입력에 포커스한다.
  // 포커스의 기본 스크롤은 막는다(긴 폼에서 첫 입력 기준으로 튀어 폼 머리가 잘린다).
  // 스크롤 주체는 window 가 아니라 .tm-scroll-area 라 scrollIntoView 가 맞다.
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    form.scrollIntoView?.({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest' });
    form.querySelector<HTMLElement>('select, input')?.focus({ preventScroll: true });
  }, []);

  return <form ref={formRef} className={styles.form} aria-label={goal ? '득점 수정' : '득점 추가'} onSubmit={(event) => {
    event.preventDefault();
    if (!stale && (!duplicate || duplicateConfirmed)) void onSave({ sideId, participantId: participantId || null, ownGoal, minute: minute === '' ? null : Number(minute), subMatchId });
  }}>
    <label className={styles.field}>득점 팀<select value={sideId} onChange={(event) => { setSideId(event.target.value); setParticipantId(''); }}>{data.sides.map((side) => <option key={side.id} value={side.id}>{side.name}</option>)}</select></label>
    <label><input type="checkbox" checked={ownGoal} onChange={(event) => { setOwnGoal(event.target.checked); setParticipantId(''); }} /> 자책골 (선수의 상대팀 점수로 반영)</label>
    <fieldset className={styles.playerField}>
      <legend>{ownGoal ? '자책골 선수' : '득점 선수'}</legend>
      <div className={styles.playerChoices}>
        <label className={styles.playerChoice} data-selected={participantId === ''}>
          <input type="radio" name="scorer" value="" checked={participantId === ''} onChange={(event) => setParticipantId(event.target.value)} />
          <ProfileAvatar imageUrl={null} initials="?" size={40} />
          <span><strong>득점자 미상</strong><small>나중에 지정</small></span>
        </label>
        {candidates.map((participant) => <label className={styles.playerChoice} data-selected={participantId === participant.id} key={participant.id}>
          <input type="radio" name="scorer" value={participant.id} checked={participantId === participant.id} onChange={(event) => setParticipantId(event.target.value)} />
          <ProfileAvatar imageUrl={participant.profileImageUrl} initials={displayInitials(participant.name, { fallback: '?', count: 2 })} size={40} />
          <span><strong>{participant.jerseyNumber !== null ? `#${participant.jerseyNumber} ` : ''}{participant.name}</strong><small>{data.sides.find((side) => side.id === participant.sideId)?.name}</small></span>
        </label>)}
      </div>
    </fieldset>
    <label className={styles.field}>득점 시간 (선택)<input type="number" min="0" max="999" step="1" inputMode="numeric" placeholder="예: 12분" value={minute} onChange={(event) => setMinute(event.target.value)} /></label>
    {duplicate && <label className={styles.notice}><input type="checkbox" checked={duplicateConfirmed} onChange={(event) => setDuplicateConfirmed(event.target.checked)} /> 같은 선수·시간의 기록이 있어요. 별개의 득점이 맞아요.</label>}
    {stale && <div role="alert" className={styles.notice}>작성 중 다른 참가자가 기록을 바꿨어요. 입력 내용은 유지했어요. 최신 기록을 확인하고 다시 입력해 주세요. <Button type="button" variant="ghost" onClick={onRefresh}>최신 기록 확인</Button></div>}
    <div className={styles.actions}><Button type="submit" disabled={disabled || stale || (duplicate && !duplicateConfirmed)}>{goal ? '수정 저장' : '득점 등록'}</Button><Button type="button" variant="ghost" onClick={onCancel} disabled={disabled}>취소</Button></div>
  </form>;
}

/** Detail stays public; only authenticated lineup participants enter the editor automatically. */
export function TeamMatchRecordEntry({
  teamMatchId,
  detailOnly = false,
}: {
  teamMatchId: string;
  detailOnly?: boolean;
}) {
  const query = useTeamMatchRecord(teamMatchId);
  const router = useRouter();
  const data = query.data;
  // replace 라 들어온 화면(origin)이 그대로여서 뒤로가기는 매치 상세를 거치지 않고 곧장 돌아간다.
  // 들어온 화면이 없을 때(공유 링크)만 route-chrome 의 정적 backHref가 `?view=detail`로 매치 상세를
  // 가리킨다 — 그 값이 없으면 매치 상세가 같은 조건(참가자 + live/official)에서 이 화면으로 되튕긴다
  // (route-chrome/fragments/team-matches.ts 참고).
  const recordHref = `/team-matches/${teamMatchId}/record`;

  useEffect(() => {
    if (
      !detailOnly &&
      data?.participant &&
      (data.phase === 'live' || data.phase === 'official')
    ) {
      router.replace(recordHref);
    }
  }, [data?.participant, data?.phase, detailOnly, recordHref, router]);

  if (query.isError) {
    return (
      <div className={styles.notice} role="alert">
        경기 기록을 불러오지 못했어요.
        <Button size="sm" variant="ghost" onClick={() => void query.refetch()}>
          다시 시도
        </Button>
      </div>
    );
  }

  if (
    !data ||
    ['legacy', 'managed', 'cancelled', 'scheduled'].includes(data.phase)
  ) {
    return null;
  }

  const detailHome = data.sides.find((side) => side.key === 'HOME') ?? data.sides[0];
  const detailAway = data.sides.find((side) => side.key === 'AWAY') ?? data.sides[1];
  return (
    <section className={styles.detailBoard} aria-label="경기 현황">
      <div className={styles.detailBoardHead}>
        {/* The match state is the badge at the top of the detail; this card only says what the score is. */}
        <span className={styles.detailBoardCaption}>
          {data.phase === 'live' ? <span className={styles.detailPhaseDot} aria-hidden="true" /> : null}
          {data.phase === 'live' ? '실시간 스코어' : '최종 결과'}
        </span>
      </div>
      <div className={styles.detailScoreRow}>
        <span className={styles.detailScoreTeamHome}>{detailHome?.name ?? '홈팀'}</span>
        <strong className={styles.detailScoreValue}>
          {detailHome?.score ?? '?'} : {detailAway?.score ?? '?'}
        </strong>
        <span className={styles.detailScoreTeamAway}>{detailAway?.name ?? '상대팀'}</span>
      </div>
      {(data.subMatches?.length ?? 0) > 0 && (
        <div className={styles.detailSubMatches}>
          {data.subMatches.map((subMatch) => (
            <div key={subMatch.id}>
              <span>{subMatch.title}</span>
              <strong>
                {subMatchScore(data, subMatch, 'HOME') ?? '?'} :{' '}
                {subMatchScore(data, subMatch, 'AWAY') ?? '?'}
              </strong>
            </div>
          ))}
        </div>
      )}
      <GoalEventsAccordion data={data} />
      {data.participant ? (
        <Link className={styles.openLink} href={recordHref}>
          공동 경기 기록 열기
        </Link>
      ) : data.phase === 'official' ? (
        <p className={styles.notice}>경기 결과가 확정됐어요.</p>
      ) : null}
    </section>
  );
}
