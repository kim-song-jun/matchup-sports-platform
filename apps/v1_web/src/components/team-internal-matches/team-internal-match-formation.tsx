'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AlertBanner, Card, EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';
import {
  internalMatchErrorMessageUnlessGated,
  useFormInternalMatch,
  usePreviewInternalMatch,
  useTeamInternalMatch,
} from '@/hooks/use-team-internal-matches';
import { V1ApiError } from '@/lib/api-client';
import { INTERNAL_MATCH_TEAM_COUNTS } from './team-internal-match-form';
import { InternalMatchSidesEditor, moveInternalMatchPlayer, type InternalMatchSide } from './internal-match-sides-editor';

/**
 * 마감하고 팀 짜기 — 참석 투표 중인 경기의 팀 수를 정하고 편성을 확정한다(팀장·매니저).
 * 참석으로 답한 팀원이 선택돼 있고, 불참한 팀원은 흐리게 보여 넣을 수 없다.
 * 미응답 팀원을 더하면 그 팀원은 참석으로 함께 기록된다(일정의 「대신 표시」와 같은 규칙).
 */
export function TeamInternalMatchFormationPageClient({ teamId, matchId }: { teamId: string; matchId: string }) {
  const router = useRouter();
  const query = useTeamInternalMatch(teamId, matchId);
  const preview = usePreviewInternalMatch(teamId);
  const form = useFormInternalMatch(teamId, matchId);

  const [teamCount, setTeamCount] = useState<number>(2);
  const [picked, setPicked] = useState<string[] | null>(null);
  const [seed, setSeed] = useState(0);
  const [sides, setSides] = useState<InternalMatchSide[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (query.isLoading) return <PageSkeleton variant="detail" />;
  if (query.isError || !query.data) {
    const status = query.error instanceof V1ApiError ? query.error.statusCode : undefined;
    if (status === 403) return <EmptyState title="팀원만 볼 수 있어요" sub="이 기록은 같은 팀 팀원에게만 공개돼요." />;
    if (status === 404) return <EmptyState title="경기를 찾을 수 없어요" sub="지워졌거나 없는 경기예요." />;
    return <ErrorState message="경기를 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void query.refetch()} />;
  }
  const match = query.data;
  const attendees = match.vote?.attendees ?? null;
  if (!match.canManage || attendees === null) return <EmptyState title="팀을 짤 권한이 없어요" sub="팀장·매니저만 마감하고 팀을 짤 수 있어요." />;
  if (match.status !== 'voting') {
    return <EmptyState title="이미 팀을 짠 경기예요" sub="경기 화면에서 편성과 결과를 볼 수 있어요." />;
  }

  const going = attendees.filter((row) => row.status === 'GOING');
  const noResponse = attendees.filter((row) => row.status === 'NO_RESPONSE');
  const notGoing = attendees.filter((row) => row.status === 'NOT_GOING');
  const selected = picked ?? going.map((row) => row.userId);
  const perTeam = Math.floor(selected.length / teamCount);

  const change = (next: string[]) => { setPicked(next); setSides(null); };
  const toggle = (userId: string) => change(selected.includes(userId) ? selected.filter((id) => id !== userId) : [...selected, userId]);
  const addNoResponse = () => change([...selected, ...noResponse.map((row) => row.userId).filter((id) => !selected.includes(id))]);
  const noResponseLeft = noResponse.filter((row) => !selected.includes(row.userId)).length;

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

  function save() {
    if (!sides || sides.some((side) => side.players.length === 0)) { setError('모든 팀에 선수가 1명 이상 있어야 해요.'); return; }
    setError(null);
    form.mutate(
      { sides: sides.map((side) => ({ userIds: side.players.map((p) => p.userId) })) },
      {
        onSuccess: () => router.replace(`/teams/${teamId}/internal-matches/${matchId}`),
        onError: (err) => setError(internalMatchErrorMessageUnlessGated(err, '저장하지 못했어요.')),
      },
    );
  }

  return (
    <div style={{ padding: '16px 20px 40px', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Card>
        <div className="tm-text-label" style={{ marginBottom: 8 }}>몇 팀으로 나눌까요?</div>
        <div style={{ display: 'flex', gap: 8 }}>
          {INTERNAL_MATCH_TEAM_COUNTS.map((count) => (
            <button key={count} type="button" aria-pressed={teamCount === count} className={`tm-chip ${teamCount === count ? 'tm-chip-active' : ''}`} onClick={() => { setTeamCount(count); setSides(null); }}>
              {count}팀
            </button>
          ))}
        </div>
        <p className="tm-text-caption tab-num" style={{ margin: '8px 0 0' }}>
          {selected.length >= teamCount ? `참여 ${selected.length}명 → 팀당 ${perTeam}명 안팎` : `참여 ${selected.length}명`}
        </p>
      </Card>

      <Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12 }}>
          <div className="tm-text-label" style={{ color: 'var(--text-muted)' }}>참여 팀원 <span className="tab-num">{selected.length}</span>명</div>
          {noResponse.length > 0 ? (
            <button type="button" className="tm-btn tm-btn-sm tm-btn-neutral" disabled={noResponseLeft === 0} onClick={addNoResponse}>
              {noResponseLeft === 0 ? '미응답 모두 더했어요' : `미응답 ${noResponseLeft}명 더하기`}
            </button>
          ) : null}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }} role="group" aria-label="참여 팀원">
          {going.map((row) => (
            <button key={row.userId} type="button" aria-pressed={selected.includes(row.userId)} className={`tm-chip ${selected.includes(row.userId) ? 'tm-chip-active' : ''}`} onClick={() => toggle(row.userId)}>
              {row.name}
            </button>
          ))}
          {noResponse.map((row) => (
            <button key={row.userId} type="button" aria-pressed={selected.includes(row.userId)} className={`tm-chip ${selected.includes(row.userId) ? 'tm-chip-active' : ''}`} onClick={() => toggle(row.userId)}>
              {row.name} <span className="tm-text-caption">미응답</span>
            </button>
          ))}
          {notGoing.map((row) => (
            <button key={row.userId} type="button" disabled className="tm-chip" style={{ opacity: 0.45 }} aria-label={`${row.name} 불참`}>
              {row.name} <span className="tm-text-caption">불참</span>
            </button>
          ))}
        </div>
        <p className="tm-text-caption" style={{ margin: '12px 0 0' }}>
          참석으로 답한 팀원이 선택돼 있어요. 불참한 팀원은 넣을 수 없어요. 미응답 팀원을 더하면 참석으로 함께 기록돼요.
        </p>
      </Card>

      {error ? <AlertBanner tone="error" message={error} /> : null}

      <button type="button" className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block" disabled={selected.length < teamCount || preview.isPending} onClick={() => runPreview(0)}>
        {preview.isPending ? '편성 중…' : '자동 편성하기'}
      </button>
      {selected.length < teamCount ? <p className="tm-text-caption">팀 수({teamCount}팀)보다 많은 팀원이 참여해야 해요.</p> : null}

      {sides ? (
        <InternalMatchSidesEditor
          sides={sides}
          rerollPending={preview.isPending}
          savePending={form.isPending}
          saveLabel="확정하고 저장"
          onReroll={() => runPreview(seed + 1)}
          onMove={(userId, toSideNumber) => setSides((current) => (current ? moveInternalMatchPlayer(current, userId, toSideNumber) : current))}
          onSave={save}
        />
      ) : null}
    </div>
  );
}
