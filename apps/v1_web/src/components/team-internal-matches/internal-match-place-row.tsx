'use client';

import { useState } from 'react';
import { AlertBanner } from '@/components/v1-ui/primitives';
import { PLACE_PENDING_MESSAGE, SchedulePlaceField } from '@/components/team-schedules/schedule-place-field';
import { internalMatchErrorMessageUnlessGated, useUpdateInternalMatchPlace, type InternalMatchDetail } from '@/hooks/use-team-internal-matches';
import { placeFromView, toSchedulePlacePayload, type PlaceValue } from '@/lib/place';

/** 팀 편성이 끝난 경기의 장소 줄 — 팀장·매니저는 그 자리에서 고친다. */
export function InternalMatchPlaceRow({ teamId, match }: { teamId: string; match: InternalMatchDetail }) {
  const update = useUpdateInternalMatchPlace(teamId, match.id);
  const [editing, setEditing] = useState(false);
  const [place, setPlace] = useState<PlaceValue | null>(null);
  const [initialPlace, setInitialPlace] = useState<PlaceValue | null>(null);
  const [pendingText, setPendingText] = useState('');
  const [error, setError] = useState<string | null>(null);

  function open() {
    const current = placeFromView(match.place);
    setPlace(current);
    setInitialPlace(current);
    setPendingText('');
    setError(null);
    setEditing(true);
  }

  function save() {
    if (!place && pendingText) { setError(PLACE_PENDING_MESSAGE); return; }
    setError(null);
    update.mutate(toSchedulePlacePayload(place), {
      onSuccess: () => setEditing(false),
      onError: (err) => setError(internalMatchErrorMessageUnlessGated(err, '장소를 고치지 못했어요. 잠시 후 다시 시도해 주세요.')),
    });
  }

  if (!editing) {
    return (
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 4 }}>
        <div className="tm-text-caption">{match.place?.name ?? '장소 미정'}</div>
        {match.canManage ? (
          <button type="button" className="tm-btn tm-btn-sm tm-btn-neutral" onClick={open}>장소 수정</button>
        ) : null}
      </div>
    );
  }

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <SchedulePlaceField value={place} onChange={setPlace} onPendingTextChange={setPendingText} />
      {error ? <AlertBanner tone="error" message={error} /> : null}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <button type="button" className="tm-btn tm-btn-md tm-btn-neutral" disabled={update.isPending} onClick={() => setEditing(false)}>취소</button>
        <button type="button" className="tm-btn tm-btn-md tm-btn-primary" disabled={(place === initialPlace && !pendingText) || update.isPending} onClick={save}>저장</button>
      </div>
    </div>
  );
}
