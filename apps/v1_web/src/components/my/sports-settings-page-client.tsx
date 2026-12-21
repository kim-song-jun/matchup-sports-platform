'use client';

import { PreferredPositionPicker } from './preferred-position-picker';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { ChevronLeftIcon } from '@/components/v1-ui/icons';
import { Card } from '@/components/v1-ui/primitives';
import { extractErrorMessage } from '@/lib/error-message';
import { useV1MasterRegions, useV1MasterSports, useV1Profile, useV1UpdateMyPreferences } from '@/hooks/use-v1-api';
import type { V1Region, V1Sport } from '@/types/api';

type SettingsRegionOption = {
  id: string;
  name: string;
  shortName: string;
  parentId: string;
};

type SettingsRegionGroup = {
  id: string;
  name: string;
  options: SettingsRegionOption[];
};

export function SportsSettingsPageClient() {
  const router = useRouter();
  const profile = useV1Profile();
  const sportsQuery = useV1MasterSports();
  const regionsQuery = useV1MasterRegions();
  const updatePreferences = useV1UpdateMyPreferences();
  const sports = sportsQuery.data ?? [];
  const regionGroups = useMemo(() => toSettingsRegionGroups(regionsQuery.data ?? []), [regionsQuery.data]);
  const [selectedSports, setSelectedSports] = useState<
    Array<{
      sportId: string;
      levelId: string | null;
      // [D14] 종목별 선호 포지션(주/부). 둘 다 null 이 정상 상태다 -- 강제하지 않는다.
      preferredPosition: string | null;
      secondaryPreferredPosition: string | null;
    }>
  >([]);
  const [selectedRegionIds, setSelectedRegionIds] = useState<[string, string]>(['', '']);
  const [selectedRegionGroupIds, setSelectedRegionGroupIds] = useState<[string, string]>(['', '']);
  const [hydratedUserId, setHydratedUserId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!profile.data || hydratedUserId === profile.data.userId) return;
    setSelectedSports(
      (profile.data.sports ?? []).map((sport) => ({
        sportId: sport.sportId,
        levelId: sport.levelId,
        preferredPosition: sport.preferredPosition ?? null,
        secondaryPreferredPosition: sport.secondaryPreferredPosition ?? null,
      })),
    );
    const profileRegions = profile.data.regions ?? [];
    const primaryRegion = profileRegions.find((region) => region.primary) ?? profileRegions[0];
    const secondaryRegion = profileRegions.find((region) => region.regionId !== primaryRegion?.regionId);
    setSelectedRegionIds([primaryRegion?.regionId ?? '', secondaryRegion?.regionId ?? '']);
    setSelectedRegionGroupIds([
      findSettingsRegionGroupId(regionGroups, primaryRegion?.regionId) ?? '',
      findSettingsRegionGroupId(regionGroups, secondaryRegion?.regionId) ?? '',
    ]);
    setHydratedUserId(profile.data.userId);
  }, [hydratedUserId, profile.data, regionGroups]);

  useEffect(() => {
    if (regionGroups.length === 0) return;
    setSelectedRegionGroupIds((current) => [
      current[0] || findSettingsRegionGroupId(regionGroups, selectedRegionIds[0]) || '',
      current[1] || findSettingsRegionGroupId(regionGroups, selectedRegionIds[1]) || '',
    ]);
  }, [regionGroups, selectedRegionIds]);

  const toggleSport = (sportId: string) => {
    setSelectedSports((current) => {
      const exists = current.some((sport) => sport.sportId === sportId);
      return exists
        ? current.filter((sport) => sport.sportId !== sportId)
        : [...current, { sportId, levelId: null, preferredPosition: null, secondaryPreferredPosition: null }];
    });
  };

  const setSportLevel = (sportId: string, levelId: string) => {
    setSelectedSports((current) => current.map((sport) => (sport.sportId === sportId ? { ...sport, levelId } : sport)));
  };

  const setSportPositions = (sportId: string, next: { primary: string | null; secondary: string | null }) => {
    setSelectedSports((current) =>
      current.map((sport) =>
        sport.sportId === sportId
          ? { ...sport, preferredPosition: next.primary, secondaryPreferredPosition: next.secondary }
          : sport,
      ),
    );
  };

  const missingLevels = selectedSports.some((sport) => !sport.levelId);
  const selectedRegionPayload = selectedRegionIds
    .filter((regionId, index, self) => regionId && self.indexOf(regionId) === index)
    .map((regionId, index) => ({ regionId, primary: index === 0 }));
  const setRegionGroup = (slot: 0 | 1, groupId: string) => {
    setSelectedRegionGroupIds((current) => {
      const next: [string, string] = [...current];
      next[slot] = groupId;
      return next;
    });
    setSelectedRegionIds((current) => {
      const next: [string, string] = [...current];
      next[slot] = '';
      return next;
    });
  };
  const setRegion = (slot: 0 | 1, regionId: string) => {
    setSelectedRegionIds((current) => {
      const next: [string, string] = [...current];
      next[slot] = regionId;
      return next;
    });
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setMessage(null);
    if (missingLevels) {
      setMessage('선택한 종목의 난이도를 모두 선택해 주세요.');
      return;
    }

    try {
      await updatePreferences.mutateAsync({
        sports: selectedSports,
        regions: selectedRegionPayload,
      });
      router.replace('/my');
    } catch (error) {
      setMessage(extractErrorMessage(error, '운동 정보 저장에 실패했어요.'));
    }
  };

  return (
    <>
      <form className="tm-create-shell tm-profile-edit-shell tm-my-sports-desktop tm-content-enter" id="v1-sports-settings-form" onSubmit={submit}>
        <div className="tm-desktop-page-head tm-show-desktop">
          <AppBackLink className="tm-desktop-back" fallbackHref={"/my"}>
            <ChevronLeftIcon size={22} strokeWidth={2.5} />
          </AppBackLink>
          <h1 className="tm-text-heading">운동 정보</h1>
        </div>
        <Card pad={16}>
          <div className="tm-text-body-lg">운동 종목</div>
          <div className="tm-auth-sport-grid" style={{ marginTop: 12 }}>
            {sports.map((sport) => {
              const selected = selectedSports.some((item) => item.sportId === sport.id);
              return (
                <button
                  className={`tm-card tm-auth-option-card ${selected ? 'tm-auth-option-selected' : ''}`}
                  key={sport.id}
                  onClick={() => toggleSport(sport.id)}
                  type="button"
                  aria-pressed={selected}
                >
                  <div className="tm-text-body-lg">{sport.name}</div>
                  <div className="tm-text-caption" aria-hidden="true">{selected ? '선택됨' : ''}</div>
                </button>
              );
            })}
          </div>
        </Card>

        {selectedSports.length > 0 ? (
          <Card pad={16}>
            <div className="tm-text-body-lg">난이도</div>
            <div className="tm-text-caption" style={{ marginTop: 4 }}>선택한 종목마다 현재 실력에 가까운 난이도를 선택해 주세요.</div>
            <div className="tm-auth-stack" style={{ marginTop: 16 }}>
              {selectedSports.map(({ sportId, levelId, preferredPosition, secondaryPreferredPosition }) => {
                const sport = sports.find((candidate) => candidate.id === sportId);
                if (!sport) return null;
                // [D14] 그 종목의 자리 목록은 **서버가 준다**(프리셋이 단일 출처).
                // 목록이 비면 포지션 개념이 없는 종목(러닝·수영)이라 피커가 스스로
                // 아무것도 렌더하지 않는다 -- 빈 코트를 보여주지 않는다.
                // [D14] **선택지는 마스터에서 읽는다.** 예전엔 저장된 프로필에서 읽었는데,
                // 방금 고른 종목은 아직 저장 전이라 목록이 비어 **포지션 UI 가 아예 안 떴다**
                // (alpha 실측에서 드러났다 -- 정적으로는 연결이 전부 맞아 보인다).
                //
                // 원칙: **"무엇을 고를 수 있는가"는 마스터 / "무엇을 골랐는가"는 프로필.**
                const positionOptions = sport.positionOptions ?? [];
                const positionFormations = sport.positionFormations ?? [];
                return (
                  <div key={sportId}>
                    <SportLevelPicker levelId={levelId} onSelect={(nextLevelId) => setSportLevel(sportId, nextLevelId)} sport={sport} />
                    {positionOptions.length > 0 ? (
                      <div style={{ marginTop: 20 }}>
                        {/* 이 종목 한정으로 등장하는 [D14] 위젯이 바로 위 "난이도" 섹션의 하위
                            요소처럼 보였다 — 자체 제목이 없어 사용자가 난이도 선택 UI의 일부로
                            오인했다(실사고). 이 선택이 실제로 무엇에 쓰이는지(전 대회·리그 자동
                            적용, 기록·선수 카드 반영)도 위젯 자체 캡션(조작법만 설명)엔 없어 여기서
                            보강한다. */}
                        <div className="tm-text-body-lg">선호 포지션</div>
                        <div className="tm-text-caption" style={{ marginTop: 4 }}>
                          선택하면 이 종목의 모든 대회·리그에 자동 적용돼요. 경기 기록과 선수 카드에도 반영돼요.
                        </div>
                        <div style={{ marginTop: 12 }}>
                          <PreferredPositionPicker
                            formations={positionFormations}
                            onChange={(next) => setSportPositions(sportId, next)}
                            options={positionOptions}
                            primary={preferredPosition}
                            secondary={secondaryPreferredPosition}
                            sportName={sport.name}
                          />
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </Card>
        ) : null}

        <Card pad={16}>
          <div className="tm-text-body-lg">기본 활동 지역</div>
          <div className="tm-text-caption" style={{ marginTop: 4 }}>최대 2개까지 골라요.</div>
          <SettingsRegionSlot
            groupId={selectedRegionGroupIds[0]}
            groups={regionGroups}
            label="기본 활동 지역 1"
            onGroupChange={(groupId) => setRegionGroup(0, groupId)}
            onRegionChange={(regionId) => setRegion(0, regionId)}
            regionId={selectedRegionIds[0]}
            unavailableRegionId={selectedRegionIds[1]}
          />
          <SettingsRegionSlot
            groupId={selectedRegionGroupIds[1]}
            groups={regionGroups}
            label="기본 활동 지역 2"
            onGroupChange={(groupId) => setRegionGroup(1, groupId)}
            onRegionChange={(regionId) => setRegion(1, regionId)}
            regionId={selectedRegionIds[1]}
            unavailableRegionId={selectedRegionIds[0]}
          />
        </Card>

        <Card pad={16} className="tm-on-tint" style={{ marginTop: 16, background: message?.includes('실패') || message?.includes('선택해') ? 'var(--red50)' : 'var(--blue50)' }}>
          <div className="tm-text-label">{message ?? '운동 정보만 별도로 저장돼요.'}</div>
        </Card>
      </form>
      <div className="tm-fixed-cta tm-my-sports-cta">
        <button className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block" type="submit" form="v1-sports-settings-form" disabled={updatePreferences.isPending}>
          {updatePreferences.isPending ? '저장 중' : '운동 정보 저장'}
        </button>
      </div>
    </>
  );
}

function SportLevelPicker({
  levelId,
  onSelect,
  sport,
}: {
  levelId: string | null;
  onSelect: (levelId: string) => void;
  sport: V1Sport;
}) {
  return (
    <div className="tm-profile-level-panel">
      <div className="tm-text-label">{sport.name}</div>
      <div className="tm-auth-chip-wrap" style={{ marginTop: 12 }}>
        {sport.levels.map((level) => (
          <button className={`tm-chip ${levelId === level.id ? 'tm-chip-active' : ''}`} key={level.id} onClick={() => onSelect(level.id)} type="button" aria-pressed={levelId === level.id}>
            {level.name}
          </button>
        ))}
      </div>
    </div>
  );
}

function SettingsRegionSlot({
  groupId,
  groups,
  label,
  onGroupChange,
  onRegionChange,
  regionId,
  unavailableRegionId,
}: {
  groupId: string;
  groups: SettingsRegionGroup[];
  label: string;
  onGroupChange: (groupId: string) => void;
  onRegionChange: (regionId: string) => void;
  regionId: string;
  unavailableRegionId: string;
}) {
  const selectedGroup = groups.find((group) => group.id === groupId) ?? null;

  return (
    <div className="tm-create-field" style={{ marginTop: 16 }}>
      <div className="tm-text-label">{label}</div>
      <div className="tm-create-two-col" style={{ marginTop: 8 }}>
        <label>
          <span className="sr-only">{label} 시/도</span>
          <select className="tm-input" value={groupId} onChange={(event) => onGroupChange(event.target.value)}>
            <option value="">시/도 선택</option>
            {groups.map((group) => (
              <option key={group.id} value={group.id}>{group.name}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr-only">{label} 상세 지역</span>
          <select className="tm-input" value={regionId} onChange={(event) => onRegionChange(event.target.value)} disabled={!selectedGroup}>
            <option value="">상세 지역 선택</option>
            {(selectedGroup?.options ?? []).map((region) => (
              <option key={region.id} value={region.id} disabled={region.id === unavailableRegionId}>{region.shortName}</option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}

function toSettingsRegionGroups(regions: V1Region[]): SettingsRegionGroup[] {
  const parents = regions.filter((region) => region.level === 1 || !region.parentId);
  const childrenByParentId = new Map<string, V1Region[]>();

  regions.forEach((region) => {
    if (region.level !== 2 || !region.parentId) return;
    const current = childrenByParentId.get(region.parentId) ?? [];
    current.push(region);
    childrenByParentId.set(region.parentId, current);
  });

  return parents.map((parent) => ({
    id: parent.id,
    name: parent.name,
    options: [
      {
        id: parent.id,
        name: `${parent.name} 전체`,
        shortName: '전체',
        parentId: parent.id,
      },
      ...(childrenByParentId.get(parent.id) ?? []).map((child) => ({
        id: child.id,
        name: `${parent.name} ${child.name}`,
        shortName: child.name,
        parentId: parent.id,
      })),
    ],
  }));
}

function findSettingsRegionGroupId(groups: SettingsRegionGroup[], regionId: string | null | undefined) {
  if (!regionId) return null;
  return groups.find((group) => group.options.some((option) => option.id === regionId))?.id ?? null;
}
