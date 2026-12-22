import type { ReactNode } from 'react';
import type { ListRegionHoldView } from '@/hooks/use-list-region-hold';

/**
 * 목록의 카드 자리. 가리는 동안에도 실제 카드를 `visibility: hidden` 으로 남겨 높이를 그대로 잡고
 * (읽기 도구·터치에서는 빠진다), 그 위에 스켈레톤을 겹친다. 어느 모양을 보일지는 `globals.css` 가 정한다.
 */
export function ListRegionHold({ hold, skeleton, children }: {
  readonly hold: ListRegionHoldView;
  readonly skeleton: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="tm-list-hold" data-list-hold={hold.state} aria-busy={hold.state === 'on' || undefined}>
      <div className="tm-list-hold-content" key={hold.orderKey}>{children}</div>
      {hold.state === 'off' ? null : <div className="tm-list-hold-layer" aria-hidden="true">{skeleton}</div>}
    </div>
  );
}
