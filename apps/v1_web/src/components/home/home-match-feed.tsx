'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ErrorState } from '@/components/v1-ui/primitives';
import { BrowseFilters, type BrowseFilterValue } from '@/components/browse/browse-filters';
import { DateStrip } from '@/components/browse/date-strip';
import { useMyRegion } from '@/components/browse/use-my-region';
import { useV1AllTournaments, useV1MasterRegions, useV1Matches, useV1TeamMatches } from '@/hooks/use-v1-api';
import { useRentalFreeSlots, useRentalStatus } from '@/hooks/use-v1-rental';
import { toKstDateString } from '@/lib/kst-calendar';
import { formatCardTime } from '@/lib/date-utils';
import { CompetitionRow, HomeMonthCalendar } from './home-competition-calendar';
import { competitionEvents, competitionsOn, isRecruitingNow } from './home-recruiting';
import { buildHomeFeed } from './home-match-feed-model';
import { rentalFeedRows } from './home-rental-feed';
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
  const [filter, setFilter] = useState<Omit<BrowseFilterValue, 'regionId'>>({ fromHour: null, fixedOnly: false, womenOnly: false });
  // null = 아직 안 고름(내 지역), '' = 전체를 직접 고름.
  const [chosenRegion, setChosenRegion] = useState<string | null>(null);
  const myRegion = useMyRegion();
  const regionId = chosenRegion ?? myRegion.regionId ?? '';
  const [shown, setShown] = useState(SHOWN_STEP);
  const [calendarOpen, setCalendarOpen] = useState(false);

  const params = {
    date,
    recruitingOnly: true,
    sort: 'starts_at',
    limit: PAGE_LIMIT,
    ...(filter.fromHour !== null ? { fromHour: filter.fromHour } : {}),
    ...(regionId ? { regionId } : {}),
    ...(filter.womenOnly ? { genderRule: '여' } : {}),
  };
  // 내 지역을 읽기 전에 전체 목록이 먼저 번쩍이지 않게 기다린다. 조회가 끝내 실패하면 전체로 푼다.
  const ready = chosenRegion !== null || !myRegion.pending;
  const matches = useV1Matches(params, { enabled: ready });
  const teamMatches = useV1TeamMatches({ ...params, kind: 'friendly' }, { enabled: ready });
  // 날짜 줄의 점, 달력, 목록 위 대회 칸이 같이 쓰는 「신청 받는 대회·리그」.
  const tournaments = useV1AllTournaments({ status: 'open' }).data ?? [];
  const recruiting = tournaments.filter((item) => isRecruitingNow(item, Date.now()));
  const events = competitionEvents(recruiting);
  const marked = new Set(events.map((event) => event.day));
  // 시안: 달력이 열려 있거나 경기 조건(구장 확정·여성 전용)을 켜면 대회 칸은 숨긴다.
  const competitions = calendarOpen || filter.fixedOnly || filter.womenOnly ? [] : competitionsOn(events, date);

  // 대관은 켜져 있을 때만 섞는다. 느리거나 실패해도 매치 목록의 불러오는 중·오류에는 끼지 않는다(「할인 중」만 볼 때는 기다린다).
  const rentalOn = useRentalStatus().data?.enabled === true;
  const rentalSlots = useRentalFreeSlots(date, rentalOn);
  const regionName = (useV1MasterRegions().data ?? []).find((region) => region.id === regionId)?.name ?? null;
  const rentalRows = rentalOn ? rentalFeedRows(rentalSlots.data?.items ?? [], date, { region: regionName, fromHour: filter.fromHour, discountOnly: Boolean(filter.discountOnly), womenOnly: filter.womenOnly }) : [];
  const discountOnly = rentalOn && Boolean(filter.discountOnly);

  // 날짜를 바꾸는 동안 이전 날짜의 목록이 새 날짜 아래에 남지 않게 한다.
  const loading = matches.isPending || teamMatches.isPending || matches.isPlaceholderData || teamMatches.isPlaceholderData || (discountOnly && rentalSlots.isPending);
  const failed = matches.isError || teamMatches.isError;
  const rows = [
    ...buildHomeFeed(discountOnly ? [] : matches.data?.items ?? [], discountOnly ? [] : teamMatches.data?.items ?? [], filter.fixedOnly),
    ...rentalRows,
  ].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));

  return (
    <section className="tm-home-feed" aria-label="날짜별 모집">
      {calendarOpen ? (
        <HomeMonthCalendar today={today} value={date} events={events} onSelect={setDate} onClose={() => setCalendarOpen(false)} />
      ) : (
        <DateStrip value={date} onChange={(next) => setDate(next ?? today)} marked={marked} onOpenCalendar={() => setCalendarOpen(true)} />
      )}
      <div className="tm-browse-layout">
      <BrowseFilters
        kind="all"
        discountChip={rentalOn}
        value={{ ...filter, regionId }}
        onChange={({ regionId: nextRegion, ...patch }) => {
          if (nextRegion !== undefined) setChosenRegion(nextRegion);
          setFilter((prev) => ({ ...prev, ...patch }));
        }}
      />
      <div className="tm-browse-result">
      {competitions.length > 0 ? (
        <>
          <h3 className="tm-home-feed-heading">신청 받는 대회·리그 <span>{competitions.length}</span></h3>
          <ul className="tm-home-feed-list">
            {competitions.map(({ item, kind }) => <CompetitionRow key={item.id} item={item} kind={kind} />)}
          </ul>
          <h3 className="tm-home-feed-heading">{rentalOn ? '매치·대관' : '매치'}{loading || failed ? null : <> <span>{rows.length}</span></>}</h3>
        </>
      ) : null}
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
        <p className="tm-text-caption tm-home-feed-none">조건에 맞는 모집이 없어요. 날짜나 조건을 바꿔 보세요.</p>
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
                    <span className={`tm-badge ${row.kind === 'team' ? 'tm-badge-blue' : row.kind === 'rental' ? 'tm-badge-grey' : 'tm-badge-green'}`}>{row.kind === 'team' ? '팀매치' : row.kind === 'rental' ? '대관' : '용병'}</span>
                    {row.discountPercent ? <span className="tm-badge tm-badge-red">-{row.discountPercent}%</span> : null}
                    {row.count ? <span className="tm-badge tm-badge-blue">{row.count}</span> : null}
                    {row.genderOnly ? <span className="tm-badge tm-badge-grey">{row.genderOnly}성 전용</span> : null}
                  </span>
                  <span className="tm-text-body-lg tm-home-feed-title">{row.title}</span>
                  <span className="tm-text-caption">{row.detail}</span>
                  {row.cost ? <span className="tm-text-caption tm-home-feed-cost">{row.cost}{row.listPrice ? <s className="tm-home-feed-list-price"> {row.listPrice}</s> : null}</span> : null}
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
        <Link className="tm-btn tm-btn-sm tm-btn-ghost" href="/team-matches?date=all">팀매치 전체 보기</Link>
        <Link className="tm-btn tm-btn-sm tm-btn-ghost" href="/matches?date=all">용병 전체 보기</Link>
        <Link className="tm-btn tm-btn-sm tm-btn-ghost" href="/tournaments">대회 전체 보기</Link>
      </div>
      </div>
      </div>
    </section>
  );
}
