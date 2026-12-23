'use client';

import { CalendarCheck, Users } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { AlertBanner, Card, EmptyState, ErrorState, TextField } from '@/components/v1-ui/primitives';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { BLANK_PLACE_CONFIRM, PLACE_PENDING_MESSAGE, SchedulePlaceField } from '@/components/team-schedules/schedule-place-field';
import { toSchedulePlacePayload, type PlaceValue } from '@/lib/place';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';
import { useV1TeamDetail, useV1TeamMembers } from '@/hooks/use-v1-api';
import { internalMatchErrorMessageUnlessGated, useCreateInternalMatch, useOpenInternalMatchVote, usePreviewInternalMatch } from '@/hooks/use-team-internal-matches';
import { isoToKstDatetimeLocal, kstDatetimeLocalToIso } from '@/lib/kst-calendar';
import { isTeamOperatorRole } from '@/lib/team-role';
import { InternalMatchSidesEditor, moveInternalMatchPlayer, type InternalMatchSide } from './internal-match-sides-editor';

export const INTERNAL_MATCH_TEAM_COUNTS = [2, 3, 4] as const;

/** 마감을 따로 고르지 않았을 때 경기 6시간 전을 제안한다. 이미 지난 시각이면 비워 둔다. */
const DEADLINE_SUGGEST_LEAD_MS = 6 * 60 * 60 * 1000;
const suggestDeadline = (playedAtLocal: string): string => {
  const startIso = kstDatetimeLocalToIso(playedAtLocal);
  if (!startIso) return '';
  const at = Date.parse(startIso) - DEADLINE_SUGGEST_LEAD_MS;
  return at > Date.now() ? isoToKstDatetimeLocal(new Date(at).toISOString()) : '';
};

type Mode = 'vote' | 'direct';

/**
 * 팀 내 경기 만들기 — 두 갈래다.
 * 참석 투표 열기(팀 일정에 올라가고 팀원에게 알림이 간다. 팀 수는 마감하고 팀을 짤 때 정한다) /
 * 투표 없이 바로 짜기(팀원을 고르고 → 자동 편성 미리보기 → 확정). 팀장·매니저만.
 */
export function TeamInternalMatchFormPageClient({ teamId }: { teamId: string }) {
  const router = useRouter();
  const team = useV1TeamDetail(teamId);
  const members = useV1TeamMembers(teamId, { limit: 50 });
  const preview = usePreviewInternalMatch(teamId);
  const create = useCreateInternalMatch(teamId);
  const openVote = useOpenInternalMatchVote(teamId);

  const [mode, setMode] = useState<Mode>('vote');
  const [playedAt, setPlayedAt] = useState(() => isoToKstDatetimeLocal(new Date().toISOString()));
  const [deadline, setDeadline] = useState('');
  const [deadlineTouched, setDeadlineTouched] = useState(false);
  const [teamCount, setTeamCount] = useState<number>(2);
  const [selected, setSelected] = useState<string[]>([]);
  const [seed, setSeed] = useState(0);
  const [sides, setSides] = useState<InternalMatchSide[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [place, setPlace] = useState<PlaceValue | null>(null);
  const [placePendingText, setPlacePendingText] = useState('');
  const { confirm, ConfirmModal: BlankPlaceModal } = useConfirm();

  const teamPending = team.data === undefined && !team.isError;
  const canManage = isTeamOperatorRole(team.data?.viewer.role);
  const memberList = useMemo(() => (members.data?.items ?? []).filter((member) => member.status === 'active'), [members.data]);

  // 팀 수나 선수를 바꾸면 이전 편성은 더 이상 맞지 않는다.
  useEffect(() => setSides(null), [teamCount, selected]);

  if (teamPending || members.isLoading) return <PageSkeleton variant="detail" />;
  if (team.isError || members.isError) return <ErrorState message="정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => { void team.refetch(); void members.refetch(); }} />;
  if (!canManage) return <EmptyState title="팀 내 경기를 만들 권한이 없어요" sub="팀장·매니저만 만들 수 있어요." />;

  const toggle = (userId: string) => setSelected((current) => (current.includes(userId) ? current.filter((id) => id !== userId) : [...current, userId]));
  const allSelected = memberList.length > 0 && selected.length === memberList.length;

  function pickMode(next: Mode) {
    setMode(next);
    setError(null);
    if (next === 'vote' && !deadlineTouched && !deadline) setDeadline(suggestDeadline(playedAt));
  }

  function changePlayedAt(value: string) {
    setPlayedAt(value);
    // 마감을 직접 고르기 전에는 시작을 바꾸면 제안도 따라간다.
    if (!deadlineTouched) setDeadline(suggestDeadline(value));
  }

  function runPreview(nextSeed: number) {
    setError(null);
    preview.mutate(
      { userIds: selected, teamCount, seed: nextSeed },
      {
        onSuccess: (result) => { setSides(result.sides); setSeed(nextSeed); },
        onError: (err) => setError(internalMatchErrorMessageUnlessGated(err, '편성하지 못했어요.')),
      },
    );
  }

  function move(userId: string, toSideNumber: number) {
    setSides((current) => (current ? moveInternalMatchPlayer(current, userId, toSideNumber) : current));
  }

  /** 고르지 않은 검색어는 막고, 빈 장소는 한 번 확인한다. */
  function withPlace(send: () => void) {
    if (!place && placePendingText) { setError(PLACE_PENDING_MESSAGE); return; }
    if (place) send();
    else void confirm(BLANK_PLACE_CONFIRM).then((ok) => { if (ok) send(); });
  }

  function submitVote() {
    const startIso = kstDatetimeLocalToIso(playedAt);
    const deadlineIso = kstDatetimeLocalToIso(deadline);
    if (!startIso) { setError('경기 일시를 입력해 주세요.'); return; }
    if (!deadlineIso) { setError('참석 응답 마감을 입력해 주세요.'); return; }
    if (Date.parse(deadlineIso) >= Date.parse(startIso)) { setError('응답 마감은 경기 시작보다 앞이어야 해요.'); return; }
    if (Date.parse(deadlineIso) <= Date.now()) { setError('응답 마감이 이미 지났어요. 더 늦은 시각으로 골라 주세요.'); return; }
    setError(null);
    withPlace(() => openVote.mutate(
      { playedAt: startIso, rsvpDeadlineAt: deadlineIso, ...toSchedulePlacePayload(place) },
      {
        onSuccess: (match) => router.replace(`/teams/${teamId}/internal-matches/${match.id}`),
        onError: (err) => setError(internalMatchErrorMessageUnlessGated(err, '투표를 열지 못했어요.')),
      },
    ));
  }

  function save() {
    const iso = kstDatetimeLocalToIso(playedAt);
    if (!iso) { setError('경기 일시를 입력해 주세요.'); return; }
    if (!sides || sides.some((side) => side.players.length === 0)) { setError('모든 팀에 선수가 1명 이상 있어야 해요.'); return; }
    setError(null);
    withPlace(() => create.mutate(
      { playedAt: iso, sides: sides.map((side) => ({ userIds: side.players.map((p) => p.userId) })), ...toSchedulePlacePayload(place) },
      {
        onSuccess: (match) => router.replace(`/teams/${teamId}/internal-matches/${match.id}`),
        onError: (err) => setError(internalMatchErrorMessageUnlessGated(err, '저장하지 못했어요.')),
      },
    ));
  }

  return (
    <div style={{ padding: '16px 20px 40px', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Card>
        <div className="tm-text-label" style={{ marginBottom: 12, color: 'var(--text-muted)' }}>팀은 언제 나눌까요?</div>
        <div role="group" aria-label="시작 방법" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          {([
            { value: 'vote', title: '투표 먼저 받기', sub: '응답 받고 팀을 짜요', Icon: CalendarCheck },
            { value: 'direct', title: '바로 팀 짜기', sub: '모인 사람으로 지금 짜요', Icon: Users },
          ] as const).map(({ value, title, sub, Icon }) => {
            const active = mode === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={active}
                className="tm-pressable"
                style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4, minHeight: 128, padding: 16, textAlign: 'left', wordBreak: 'keep-all', borderRadius: 'var(--radius-control)', border: `2px solid var(${active ? '--blue500' : '--grey200'})`, background: `var(${active ? '--blue50' : '--bg'})`, color: 'var(--text)' }}
                onClick={() => pickMode(value)}
              >
                <Icon size={28} strokeWidth={2} aria-hidden="true" style={{ marginBottom: 8, color: `var(${active ? '--blue500' : '--text-muted'})` }} />
                <span className="tm-text-body-lg">{title}</span>
                <span className="tm-text-caption">{sub}</span>
              </button>
            );
          })}
        </div>
      </Card>

      <Card>
        {/* 칸 사이 간격은 입력칸(.tm-create-field)의 위 여백이 만든다 — gap 을 주면 겹친다. */}
        <div style={{ display: 'flex', flexDirection: 'column', marginTop: 'calc(var(--spacing-6) * -1)' }}>
          <TextField label="경기 일시" type="datetime-local" value={playedAt} onChange={(e) => changePlayedAt(e.target.value)} />
          <SchedulePlaceField value={place} onChange={setPlace} onPendingTextChange={setPlacePendingText} />
          {mode === 'vote' ? (
            <>
              <TextField label="참석 응답 마감" type="datetime-local" value={deadline} onChange={(e) => { setDeadlineTouched(true); setDeadline(e.target.value); }} />
              <p className="tm-text-caption" style={{ margin: 'var(--spacing-2) 0 0' }}>몇 팀으로 나눌지는 마감하고 팀을 짤 때 정해요.</p>
            </>
          ) : (
            <div style={{ marginTop: 24 }}>
              <div className="tm-text-label" style={{ marginBottom: 8 }}>몇 팀으로 나눌까요?</div>
              <div style={{ display: 'flex', gap: 8 }}>
                {INTERNAL_MATCH_TEAM_COUNTS.map((count) => (
                  <button key={count} type="button" aria-pressed={teamCount === count} className={`tm-chip ${teamCount === count ? 'tm-chip-active' : ''}`} onClick={() => setTeamCount(count)}>
                    {count}팀
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </Card>

      {mode === 'vote' ? (
        <>
          <Card>
            <div className="tm-text-body-lg">팀 일정에 올라가고 팀원에게 알려요</div>
            <p className="tm-text-caption" style={{ margin: '4px 0 0' }}>마감 3시간 전에 아직 응답하지 않은 팀원에게 자동으로 한 번 더 알려요.</p>
          </Card>
          {error ? <AlertBanner tone="error" message={error} /> : null}
          <button type="button" className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block" disabled={openVote.isPending} onClick={submitVote}>
            {openVote.isPending ? '여는 중…' : '참석 투표 열기'}
          </button>
        </>
      ) : (
        <>
          <Card>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <div className="tm-text-label" style={{ color: 'var(--text-muted)' }}>참여 팀원 <span className="tab-num">{selected.length}</span>명</div>
              <button type="button" className="tm-btn tm-btn-sm tm-btn-neutral" onClick={() => setSelected(allSelected ? [] : memberList.map((member) => member.userId))}>
                {allSelected ? '전체 해제' : '전체 선택'}
              </button>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }} role="group" aria-label="참여 팀원">
              {memberList.map((member) => (
                <button key={member.userId} type="button" aria-pressed={selected.includes(member.userId)} className={`tm-chip ${selected.includes(member.userId) ? 'tm-chip-active' : ''}`} onClick={() => toggle(member.userId)}>
                  {member.displayName}
                </button>
              ))}
            </div>
            {members.data?.pageInfo.hasNext ? <p className="tm-text-caption" style={{ marginTop: 8 }}>팀원이 많아 앞의 50명만 보여요.</p> : null}
          </Card>

          {error ? <AlertBanner tone="error" message={error} /> : null}

          <button type="button" className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block" disabled={selected.length < teamCount || preview.isPending} onClick={() => runPreview(0)}>
            {preview.isPending ? '편성 중…' : '자동 편성하기'}
          </button>
          {selected.length < teamCount ? <p className="tm-text-caption">팀 수({teamCount}팀)보다 많은 팀원을 골라 주세요.</p> : null}

          {sides ? (
            <InternalMatchSidesEditor
              sides={sides}
              rerollPending={preview.isPending}
              savePending={create.isPending}
              saveLabel="확정하고 저장"
              onReroll={() => runPreview(seed + 1)}
              onMove={move}
              onSave={save}
            />
          ) : null}
        </>
      )}
      {BlankPlaceModal}
    </div>
  );
}
