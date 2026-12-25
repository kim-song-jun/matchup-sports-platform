import Link from 'next/link';
import type { ListRegionSlot } from '@/lib/list-region-preference';

/**
 * 목록 머리의 "내 주변 ○○를 보려면?" 안내 한 줄 — 팀·매치·팀 매치·대회/리그 목록이 같이 쓴다.
 * 저장한 활동 지역을 쓰면 안내 글만, 활동 지역이 없는 로그인 사용자에게는 글 오른쪽 끝에 파란 밑줄 링크
 * "내 지역 설정하기"가 붙는다. 눈에 보이는 글자는 작지만 누르는 영역은 링크 전체(44px)다.
 */
export function ListRegionNotice({ notice }: { readonly notice: ListRegionSlot | undefined }) {
  if (!notice) return null;
  if (notice === 'reserve') return <ListRegionReserve />;
  if (!notice.link) {
    return (
      <p
        className="tm-text-caption tm-list-region-notice"
        aria-hidden={notice.hidden || undefined}
        style={notice.hidden ? { visibility: 'hidden' } : undefined}
      >
        {notice.text}
      </p>
    );
  }
  return (
    <div className="tm-list-region-notice tm-list-region-notice-action">
      <span className="tm-text-caption">{notice.text}</span>
      <Link className="tm-list-region-notice-link" href={notice.link.href}>
        {notice.link.label}
      </Link>
    </div>
  );
}

/**
 * 첫 화면의 안내 줄 자리 — 실제 줄과 같은 클래스라 높이가 같다. 지난 방문에 지역을 기억한 기기에서만 CSS 가 한 모양을 골라 보인다
 * (`html[data-list-region]`). 누를 수 있는 것은 없다.
 */
function ListRegionReserve() {
  return (
    <>
      <p aria-hidden="true" className="tm-text-caption tm-list-region-notice tm-list-region-reserve tm-list-region-reserve-text">
        &nbsp;
      </p>
      <div aria-hidden="true" className="tm-list-region-notice tm-list-region-notice-action tm-list-region-reserve tm-list-region-reserve-link">
        <span className="tm-text-caption">&nbsp;</span>
        <span className="tm-list-region-notice-link">&nbsp;</span>
      </div>
    </>
  );
}
