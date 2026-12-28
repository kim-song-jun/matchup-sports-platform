import type { ReactNode } from 'react';
import { BrowseFilters, type BrowseKind } from './browse-filters';
import { DateStrip } from './date-strip';
import type { ListBrowse } from './browse-params';

/** 팀매치·용병 목록의 날짜 줄 + 조건(왼쪽 열/칩) + 결과. */
export function ListBrowseLayout({ kind, browse, extra, children }: { kind: BrowseKind; browse?: ListBrowse; extra?: ReactNode; children: ReactNode }) {
  if (!browse) return <>{extra}{children}</>;
  return (
    <>
      <DateStrip value={browse.date} onChange={browse.onDate} />
      <div className="tm-browse-layout">
        <BrowseFilters kind={kind} value={browse.filter} onChange={browse.onFilter}>
          <div className="tm-browse-filter-group">
            <button type="button" className={`tm-chip${browse.recruitingOnly ? ' tm-chip-active' : ''}`} aria-pressed={browse.recruitingOnly} onClick={browse.onRecruitingOnly}>마감 가리기</button>
          </div>
          {extra}
        </BrowseFilters>
        <div className="tm-browse-list">{children}</div>
      </div>
    </>
  );
}
