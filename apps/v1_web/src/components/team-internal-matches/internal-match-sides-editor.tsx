'use client';

import { Card } from '@/components/v1-ui/primitives';
import type { InternalMatchPreview } from '@/hooks/use-team-internal-matches';

export type InternalMatchSide = InternalMatchPreview['sides'][number];

/** 편성 결과를 다른 팀으로 옮긴 새 목록. 없는 선수면 그대로 돌려준다. */
export function moveInternalMatchPlayer(sides: InternalMatchSide[], userId: string, toSideNumber: number): InternalMatchSide[] {
  const player = sides.flatMap((side) => side.players).find((p) => p.userId === userId);
  if (!player) return sides;
  return sides.map((side) => ({
    ...side,
    players: side.sideNumber === toSideNumber
      ? [...side.players.filter((p) => p.userId !== userId), player]
      : side.players.filter((p) => p.userId !== userId),
  }));
}

/** 자동 편성 결과 — 다시 뽑기와 팀 옮기기, 확정 버튼. 직접 짜기·마감하고 팀 짜기가 함께 쓴다. */
export function InternalMatchSidesEditor({
  sides,
  rerollPending,
  savePending,
  saveLabel,
  savePendingLabel = '저장 중…',
  onReroll,
  onMove,
  onSave,
}: {
  sides: InternalMatchSide[];
  rerollPending: boolean;
  savePending: boolean;
  saveLabel: string;
  savePendingLabel?: string;
  onReroll: () => void;
  onMove: (userId: string, toSideNumber: number) => void;
  onSave: () => void;
}) {
  return (
    <Card>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <div className="tm-text-label" style={{ color: 'var(--text-muted)' }}>편성 결과</div>
        <button type="button" className="tm-btn tm-btn-sm tm-btn-neutral" disabled={rerollPending} onClick={onReroll}>다시 뽑기</button>
      </div>
      <p className="tm-text-caption" style={{ marginBottom: 12 }}>선수 옆 선택칸으로 다른 팀에 옮길 수 있어요. 다시 뽑으면 직접 옮긴 내용은 사라져요.</p>
      {sides.map((side) => (
        <div key={side.sideNumber} style={{ paddingTop: 12, marginTop: 12, borderTop: side.sideNumber === 1 ? 'none' : '1px solid var(--border)' }}>
          <div className="tm-text-body-lg">{side.name} <span className="tm-text-caption tab-num">{side.players.length}명</span></div>
          <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'grid', gap: 6 }}>
            {side.players.map((player) => (
              <li key={player.userId} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span className="tm-text-body">{player.name}</span>
                <select className="tm-input" style={{ width: 'auto' }} aria-label={`${player.name} 팀 옮기기`} value={side.sideNumber} onChange={(e) => onMove(player.userId, Number(e.target.value))}>
                  {sides.map((target) => <option key={target.sideNumber} value={target.sideNumber}>{target.name}</option>)}
                </select>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <button type="button" className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block" style={{ marginTop: 16 }} disabled={savePending} onClick={onSave}>
        {savePending ? savePendingLabel : saveLabel}
      </button>
    </Card>
  );
}
