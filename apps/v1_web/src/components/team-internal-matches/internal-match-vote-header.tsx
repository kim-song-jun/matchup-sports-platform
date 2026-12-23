'use client';

import { useState } from 'react';
import { AlertBanner, Card, TextField } from '@/components/v1-ui/primitives';
import {
  internalMatchErrorMessageUnlessGated,
  useUpdateInternalMatchVote,
  type InternalMatchDetail,
} from '@/hooks/use-team-internal-matches';
import { PLACE_PENDING_MESSAGE, SchedulePlaceField } from '@/components/team-schedules/schedule-place-field';
import { placeFromView, toSchedulePlacePayload, type PlaceValue } from '@/lib/place';
import { formatTournamentDateTimeShort } from '@/lib/date-utils';
import { isoToKstDatetimeLocal, kstDatetimeLocalToIso } from '@/lib/kst-calendar';

/**
 * 참석 투표 중인 팀 내 경기의 맨 위 카드 — 경기 시작·응답 마감을 보여 주고, 팀장·매니저는 「수정」으로 그 자리에서 고친다.
 * 낸 응답은 그대로 남고, 저장하면 팀원에게 바뀐 내용이 알림으로 간다(서버가 마감만 바뀌어도 알린다).
 */
export function InternalMatchVoteHeader({ teamId, match }: { teamId: string; match: InternalMatchDetail }) {
  const update = useUpdateInternalMatchVote(teamId, match.id);
  const [editing, setEditing] = useState(false);
  const [playedAt, setPlayedAt] = useState('');
  const [deadline, setDeadline] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [place, setPlace] = useState<PlaceValue | null>(null);
  const [initialPlace, setInitialPlace] = useState<PlaceValue | null>(null);
  const [placePendingText, setPlacePendingText] = useState('');

  const deadlineAt = match.vote?.rsvpDeadlineAt ?? null;
  const initialPlayedAt = isoToKstDatetimeLocal(match.playedAt);
  const initialDeadline = deadlineAt ? isoToKstDatetimeLocal(deadlineAt) : '';
  const changed = playedAt !== initialPlayedAt || deadline !== initialDeadline || place !== initialPlace;

  function open() {
    const current = placeFromView(match.place);
    setPlace(current);
    setInitialPlace(current);
    setPlacePendingText('');
    setPlayedAt(initialPlayedAt);
    setDeadline(initialDeadline);
    setError(null);
    setEditing(true);
  }

  function save() {
    const startIso = kstDatetimeLocalToIso(playedAt);
    const deadlineIso = kstDatetimeLocalToIso(deadline);
    if (!startIso) { setError('경기 시작을 입력해 주세요.'); return; }
    if (!deadlineIso) { setError('참석 응답 마감을 입력해 주세요.'); return; }
    if (Date.parse(startIso) <= Date.now()) { setError('경기 시작이 이미 지났어요. 더 늦은 시각으로 골라 주세요.'); return; }
    if (Date.parse(deadlineIso) >= Date.parse(startIso)) { setError('응답 마감은 경기 시작보다 앞이어야 해요.'); return; }
    if (!place && placePendingText) { setError(PLACE_PENDING_MESSAGE); return; }
    const deadlineChanged = deadline !== initialDeadline;
    // 이미 지난 마감을 그대로 둔 채 시작만 늦추는 수정은 막지 않는다 — 서버도 마감을 새로 정할 때만 미래인지 본다.
    if (deadlineChanged && Date.parse(deadlineIso) <= Date.now()) { setError('응답 마감이 이미 지났어요. 더 늦은 시각으로 골라 주세요.'); return; }
    setError(null);
    update.mutate(
      {
        ...(playedAt !== initialPlayedAt ? { playedAt: startIso } : {}),
        ...(deadlineChanged ? { rsvpDeadlineAt: deadlineIso } : {}),
        ...(place !== initialPlace ? toSchedulePlacePayload(place) : {}),
      },
      {
        onSuccess: () => setEditing(false),
        onError: (err) => setError(internalMatchErrorMessageUnlessGated(err, '고치지 못했어요. 잠시 후 다시 시도해 주세요.')),
      },
    );
  }

  if (editing) {
    return (
      <Card>
        <span className="tm-badge tm-badge-sm tm-badge-grey" style={{ marginBottom: 8 }}>참석 투표 중</span>
        <div className="tm-text-body-lg">팀 내 경기</div>
        <div style={{ display: 'grid', gap: 12, marginTop: 12 }}>
          <TextField label="경기 시작" type="datetime-local" value={playedAt} onChange={(e) => setPlayedAt(e.target.value)} />
          <TextField label="참석 응답 마감" type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          <SchedulePlaceField value={place} onChange={setPlace} onPendingTextChange={setPlacePendingText} />
          <p className="tm-text-caption" style={{ margin: 0 }}>저장하면 팀원에게 바뀐 내용이 알림으로 가요. 이미 낸 응답은 그대로 남아요.</p>
          {error ? <AlertBanner tone="error" message={error} /> : null}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <button type="button" className="tm-btn tm-btn-md tm-btn-neutral" disabled={update.isPending} onClick={() => setEditing(false)}>
              취소
            </button>
            <button type="button" className="tm-btn tm-btn-md tm-btn-primary" disabled={!changed || update.isPending} onClick={save}>
              저장
            </button>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <Card>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
        <div>
          <span className="tm-badge tm-badge-sm tm-badge-grey" style={{ marginBottom: 8 }}>참석 투표 중</span>
          <div className="tm-text-body-lg">팀 내 경기</div>
        </div>
        {match.canManage ? (
          <button type="button" className="tm-btn tm-btn-sm tm-btn-neutral" onClick={open}>
            수정
          </button>
        ) : null}
      </div>
      <div style={{ display: 'grid', gap: 6, marginTop: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
          <span className="tm-text-caption">경기 시작</span>
          <span className="tm-text-body">{formatTournamentDateTimeShort(match.playedAt)}</span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
          <span className="tm-text-caption">장소</span>
          <span className="tm-text-body">{match.place?.name ?? '장소 미정'}</span>
        </div>
        {deadlineAt ? (
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <span className="tm-text-caption">응답 마감</span>
            <span className="tm-text-body">{formatTournamentDateTimeShort(deadlineAt)}</span>
          </div>
        ) : null}
      </div>
    </Card>
  );
}
