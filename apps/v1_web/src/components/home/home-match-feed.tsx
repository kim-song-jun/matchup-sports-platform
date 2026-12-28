'use client';

import Link from 'next/link';
import { useState } from 'react';
import { EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { BrowseFilters, type BrowseFilterValue } from '@/components/browse/browse-filters';
import { DateStrip } from '@/components/browse/date-strip';
import { useV1Matches, useV1TeamMatches } from '@/hooks/use-v1-api';
import { toKstDateString } from '@/lib/kst-calendar';
import { formatCardTime } from '@/lib/date-utils';
import { buildHomeFeed } from './home-match-feed-model';
import { optimizedCssUrl, responsiveBackgroundImageVars } from '@/lib/assets';
import { SportIllustration } from '@/components/v1-ui/sport-illustration';

const PAGE_LIMIT = 50;
const SHOWN_STEP = 10;
const THUMB_PX = 104;

/**
 * 홈의 날짜별 모집 목록. 팀매치(일반)와 용병(개인 매치)을 시작 시각순으로 섞는다.
 * 날짜·시간·지역·성별은 서버가 거르고, 구장 확정만 받아 온 목록에서 거른다.
 */
export function HomeMatchFeed() {
  const [today] = useState(() => toKstDateString(new Date()));
  const [date, setDate] = useState(today);
  const [filter, setFilter] = useState<BrowseFilterValue>({ regionId: '', fromHour: null, fixedOnly: false, womenOnly: false });
  const [shown, setShown] = useState(SHOWN_STEP);

  const params = {
    date,
    recruitingOnly: true,
    sort: 'starts_at',
    limit: PAGE_LIMIT,
    ...(filter.fromHour !== null ? { fromHour: filter.fromHour } : {}),
    ...(filter.regionId ? { regionId: filter.regionId } : {}),
    ...(filter.womenOnly ? { genderRule: '여' } : {}),
  };
  const matches = useV1Matches(params);
  const teamMatches = useV1TeamMatches({ ...params, kind: 'friendly' });

  // 날짜를 바꾸는 동안 이전 날짜의 목록이 새 날짜 아래에 남지 않게 한다.
  const loading = matches.isPending || teamMatches.isPending || matches.isPlaceholderData || teamMatches.isPlaceholderData;
  const failed = matches.isError || teamMatches.isError;
  const rows = buildHomeFeed(matches.data?.items ?? [], teamMatches.data?.items ?? [], filter.fixedOnly);

  return (
    <section className="tm-home-feed" aria-label="날짜별 모집">
      <DateStrip value={date} onChange={(next) => setDate(next ?? today)} />
      <div className="tm-browse-layout">
      <BrowseFilters kind="all" value={filter} onChange={(patch) => setFilter((prev) => ({ ...prev, ...patch }))} />
      <div className="tm-browse-result">
      {failed ? (
        <ErrorState
          title="목록을 불러오지 못했어요"
          message="잠시 후 다시 시도해 주세요."
          onRetry={() => { void matches.refetch(); void teamMatches.refetch(); }}
          retryLabel="다시 불러오기"
        />
      ) : loading ? (
        <div className="tm-home-feed-list" aria-busy="true">
          {[0, 1, 2, 3, 4].map((index) => <div key={index} className="tm-skeleton tm-home-feed-skeleton" aria-hidden="true" />)}
        </div>
      ) : rows.length === 0 ? (
        <EmptyState title="조건에 맞는 모집이 없어요" sub="날짜나 조건을 바꿔 보세요." />
      ) : (
        <ul className="tm-home-feed-list">
          {rows.slice(0, shown).map((row) => (
            <li key={row.href}>
              <Link className="tm-home-feed-row tm-card-interactive tm-pressable" href={row.href}>
                <span className={`tm-match-row-thumb${row.image ? '' : ' tm-match-media-sport'}`} style={row.image ? { backgroundImage: optimizedCssUrl(row.image, THUMB_PX) } : undefined}>
                  {row.image ? null : <SportIllustration sport={row.sport ?? undefined} sizes="76px" />}
                </span>
                <span className="tm-home-feed-body">
                  <span className="tm-home-feed-head">
                    <strong className="tm-home-feed-time">{formatCardTime(row.startsAt)}</strong>
                    <span className={`tm-badge ${row.kind === 'team' ? 'tm-badge-blue' : 'tm-badge-green'}`}>{row.kind === 'team' ? '팀매치' : '용병'}</span>
                    {row.count ? <span className="tm-badge tm-badge-blue">{row.count}</span> : null}
                    {row.genderOnly ? <span className="tm-badge tm-badge-grey">{row.genderOnly}성 전용</span> : null}
                  </span>
                  <span className="tm-text-body-lg tm-home-feed-title">{row.title}</span>
                  <span className="tm-text-caption">{row.detail}</span>
                  {row.cost ? <span className="tm-text-caption tm-home-feed-cost">{row.cost}</span> : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {!loading && !failed && rows.length > shown ? (
        <button type="button" className="tm-btn tm-btn-md tm-btn-neutral tm-home-feed-expand" onClick={() => setShown(shown + SHOWN_STEP)}>더 보기</button>
      ) : null}

      {/* 한 쪽(50건)씩만 받는다 — 나머지와 다른 날짜는 전체 목록에서 본다. */}
      <div className="tm-home-feed-more">
        <Link className="tm-btn tm-btn-sm tm-btn-ghost" href="/team-matches">팀매치 전체 보기</Link>
        <Link className="tm-btn tm-btn-sm tm-btn-ghost" href="/matches">용병 전체 보기</Link>
      </div>
      </div>
      </div>
    </section>
  );
}
