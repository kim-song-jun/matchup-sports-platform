import type { ReactNode } from 'react';
import Link from 'next/link';
import { gaClick } from '@/lib/click-analytics';
import { BrowseFilters, type BrowseKind } from './browse-filters';
import { DateStrip } from './date-strip';
import type { ListBrowse } from './browse-params';

/** 팀매치·용병 목록의 날짜 줄 + 조건(왼쪽 열/칩) + 결과. */
export function ListBrowseLayout({ kind, browse, filterHref, extra, children }: { kind: BrowseKind; browse?: ListBrowse; filterHref?: string; extra?: ReactNode; children: ReactNode }) {
  if (!browse) return <>{extra}{children}</>;
  return (
    <>
      <DateStrip value={browse.date} onChange={browse.onDate} />
      <div className="tm-browse-layout">
        <BrowseFilters
          kind={kind}
          value={browse.filter}
          onChange={browse.onFilter}
          conditions={<button type="button" className={`tm-chip${browse.recruitingOnly ? ' tm-chip-active' : ''}`} aria-pressed={browse.recruitingOnly} onClick={browse.onRecruitingOnly}>마감 가리기</button>}
        >
          {/* 웹은 검색창 옆 아이콘 대신 여기서 종목·수준·정렬을 연다. */}
          {filterHref ? (
            <div className="tm-browse-filter-group tm-browse-filter-more">
              <Link className="tm-chip" href={filterHref} scroll={false} {...gaClick('filter_open')}>종목·수준·정렬</Link>
            </div>
          ) : null}
          {extra}
        </BrowseFilters>
        <div className="tm-browse-list">{children}</div>
      </div>
    </>
  );
}
