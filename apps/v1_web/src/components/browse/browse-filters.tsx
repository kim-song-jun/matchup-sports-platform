'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { MapPinIcon } from 'lucide-react';
import { useV1MasterRegions } from '@/hooks/use-v1-api';

export type BrowseFilterValue = { regionId: string; fromHour: number | null; fixedOnly: boolean; womenOnly: boolean; discountOnly?: boolean };
export type BrowseKind = 'all' | 'team' | 'personal' | 'rental';

const HOURS = [18, 20, 22] as const;
const KINDS = [
  { id: 'all', label: '전체', href: '/home' },
  { id: 'team', label: '팀매치', href: '/team-matches' },
  { id: 'personal', label: '용병', href: '/matches' },
  { id: 'rental', label: '대관', href: '/rentals' },
] as const;

/** 조건. 데스크톱은 왼쪽 열(제목 있음), 모바일은 칩 한 줄. */
export function BrowseFilters({ kind, value, onChange, children, conditions, discountChip }: { kind: BrowseKind; value: BrowseFilterValue; onChange: (patch: Partial<BrowseFilterValue>) => void; children?: ReactNode; conditions?: ReactNode; discountChip?: boolean }) {
  const regions = useV1MasterRegions();
  const chip = (label: string, active: boolean, onClick: () => void) => (
    <button key={label} type="button" className={`tm-chip${active ? ' tm-chip-active' : ''}`} aria-pressed={active} onClick={onClick}>
      {label}
    </button>
  );
  return (
    <aside className="tm-browse-filters" aria-label="조건">
      <div className="tm-browse-filter-group">
        <h3>지역</h3>
        {/* 시안: 📍지역 + 바꾸기. 고르는 창은 기기 기본 선택기를 위에 겹쳐 쓴다. */}
        <span className="tm-region-pick">
          <span className={`tm-chip${value.regionId ? ' tm-chip-active' : ''}`} aria-hidden="true">
            <MapPinIcon size={16} strokeWidth={2} />
            {(regions.data ?? []).find((region) => region.id === value.regionId)?.name ?? '전체'}
          </span>
          <span className="tm-chip tm-region-change" aria-hidden="true">바꾸기</span>
          <select aria-label="지역" value={value.regionId} onChange={(event) => onChange({ regionId: event.target.value })}>
            <option value="">전체 지역</option>
            {(regions.data ?? []).filter((region) => region.parentId === null).map((region) => (
              <option key={region.id} value={region.id}>{region.name}</option>
            ))}
          </select>
        </span>
      </div>
      <div className="tm-browse-filter-group tm-browse-filter-kind">
        <h3>종류</h3>
        {KINDS.map((item) => (
          <Link key={item.id} className={`tm-chip${item.id === kind ? ' tm-chip-active' : ''}`} href={item.href}>{item.label}</Link>
        ))}
      </div>
      {/* 시안: 모바일에는 시간 칩이 없다. */}
      <div className="tm-browse-filter-group tm-browse-filter-time">
        <h3>시간</h3>
        {HOURS.map((hour) => chip(`${hour}시 이후`, value.fromHour === hour, () => onChange({ fromHour: value.fromHour === hour ? null : hour })))}
      </div>
      <div className="tm-browse-filter-group">
        <h3>조건</h3>
        {/* 용병·대관은 조건 칩을 화면이 직접 준다. 대관에는 성별 조건이 없다. */}
        {kind === 'personal' || kind === 'rental' ? conditions : chip('구장 확정', value.fixedOnly, () => onChange({ fixedOnly: !value.fixedOnly }))}
        {kind === 'rental' ? null : chip('여성 전용', value.womenOnly, () => onChange({ womenOnly: !value.womenOnly }))}
        {/* 홈 전체 목록에 대관이 섞여 나올 때만: 할인 중인 대관 시간만 모아 본다. */}
        {kind === 'all' && discountChip ? chip('할인 중', Boolean(value.discountOnly), () => onChange({ discountOnly: !value.discountOnly })) : null}
      </div>
      {children}
    </aside>
  );
}

/** 장소 이름이 있고 「미정」이 아니면 구장이 정해진 것으로 본다. */
export function isVenueFixed(placeName: string | null | undefined): boolean {
  return Boolean(placeName) && !placeName!.includes('미정');
}
