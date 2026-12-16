'use client';

import { Medal } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';

export type AwardPodiumPosition = 1 | 2 | 3;

/**
 * 시상대 한 칸. 이름이 있으면 메달·순위 단을 그리고, `emptyLabel` 이면 올라설 사람이 없는 빈 단(회색)에
 * 그 문구만 적는다(예: 선수 기록의 "1골이면 올라가요").
 */
export type AwardPodiumSlot =
  | { readonly pos: AwardPodiumPosition; readonly name: ReactNode; readonly sub?: ReactNode }
  | { readonly pos: AwardPodiumPosition; readonly emptyLabel: string };

/** 2위(왼) / 1위(가운데) / 3위(오) 배치 */
const PODIUM_ORDER: readonly AwardPodiumPosition[] = [2, 1, 3];
/** 3위 → 2위 → 1위 순으로 차오르는 등장 딜레이(1위 공개에 살짝 뜸을 둠) */
const REVEAL_DELAY_MS: Record<AwardPodiumPosition, number> = { 3: 0, 2: 140, 1: 300 };
const MEDAL_TONE: Record<AwardPodiumPosition, string> = { 1: 'gold', 2: 'silver', 3: 'bronze' };

/**
 * 금·은·동 시상대 — 대회 시상 페이지에서 꺼낸 공용 부품(2026-12-06). 대회 시상(팀 1·2·3위)과 팀 상세
 * 선수 기록(득점왕·도움왕·출전왕)이 같은 모양을 쓴다. 넘기지 않은 순위 칸은 그리지 않는다.
 */
export function AwardPodium({
  slots,
  label,
  announceRank = false,
}: {
  slots: readonly AwardPodiumSlot[];
  label: string;
  /**
   * 화면에 2·1·3 순서로 놓여 스크린리더가 순위를 알 수 없을 때 "N위" 를 숨김 글자로 읽힌다. 대회 시상은 위 축하
   * 한 줄과 상금 목록이 순위를 알려 주므로 켜지 않는다(그 화면의 "1위" 글자와 겹치지 않게).
   */
  announceRank?: boolean;
}) {
  return (
    <div className="tm-awards-podium mx-auto w-full max-w-xl" aria-label={label}>
      {PODIUM_ORDER.map((pos) => {
        const slot = slots.find((item) => item.pos === pos);
        if (!slot) return null;
        const style = { '--podium-delay': `${REVEAL_DELAY_MS[pos]}ms` } as CSSProperties;
        if ('emptyLabel' in slot) {
          return (
            <div key={pos} className={`tm-awards-podium-slot tm-awards-podium-${pos} tm-awards-podium-empty`} style={style}>
              {announceRank ? <span className="sr-only">{`${pos}위 빈 자리`}</span> : null}
              <span className="tm-awards-podium-name">{slot.emptyLabel}</span>
              <div className="tm-awards-podium-block" aria-hidden="true" />
            </div>
          );
        }
        return (
          <div key={pos} className={`tm-awards-podium-slot tm-awards-podium-${pos}`} style={style}>
            {announceRank ? <span className="sr-only">{`${pos}위`}</span> : null}
            <span className="tm-awards-podium-name">{slot.name}</span>
            {slot.sub !== undefined ? <span className="tm-awards-podium-sub">{slot.sub}</span> : null}
            <span className={`tm-awards-podium-pos tm-medal-${MEDAL_TONE[pos]}`} aria-hidden="true">
              <Medal size={pos === 1 ? 26 : 22} strokeWidth={2} />
            </span>
            <div className="tm-awards-podium-block" aria-hidden="true">
              <span className="tm-awards-podium-rank">{pos}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
