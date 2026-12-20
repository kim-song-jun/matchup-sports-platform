'use client';

import { ErrorState } from '@/components/v1-ui/primitives';

import { useEffect, useRef, useState } from 'react';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useBackOrigin } from '@/components/v1-ui/use-back-origin';
import { useUnsavedChangesGuard } from '@/components/v1-ui/use-unsaved-changes-guard';
import { useRouter, useSearchParams } from 'next/navigation';
import { useV1CreateTeam, useV1MasterRegions, useV1MasterSports, useV1Profile, useV1TeamDetail, useV1TeamNameAvailability, useV1UpdateTeam, useV1UploadImages } from '@/hooks/use-v1-api';
import { trackEvent } from '@/lib/analytics';
import { V1ApiError } from '@/lib/api-client';
import { getCreatorProfilePrompt, profileEditHref } from '@/lib/creator-profile';
import { isGloballyHandledError } from '@/lib/error-message';
import { isTeamOperatorRole } from '@/lib/team-role';
import { rememberApplyTeamId } from '@/components/team-matches/team-match-next-step';
import { TEAM_NAME_TAKEN_MESSAGE, teamErrorMessage } from '@/lib/team-error-messages';
import { labelToLevelCode } from '@/lib/v1-levels';
import { formatProvinceWide, toTeamRegionOptions } from '@/lib/v1-regions';
import type { V1TeamMutationPayload } from '@/types/api';
import { TeamCreateWizardView, type WizardStep } from './teams-create-wizard';
import { TeamDetailPageSkeleton, TeamFormPageView } from './teams-page';
import { getRandomTeamLogoPreset } from '@/lib/team-logo-presets';
import type { TeamFormViewModel } from './teams.types';
import { getTeamFormViewModel } from './teams.view-model';

type TeamDraft = TeamFormViewModel['team'];

/**
 * 팀 수정 폼의 초기 draft — 실제 팀 데이터가 도착하기 전까지 잠깐이라도 렌더될 경우를 대비한
 * 중립값이다. 예전에는 `getTeamFormViewModel('edit').team`(목업 "성수 러너스 FC")을 그대로
 * 썼는데, `team.name`이 이 값을 바로 텍스트 입력의 value로 쓰기 때문에 실제 팀 정보가 오기
 * 전 짧은 순간 편집 가능한 입력창에 남의 팀 이름이 채워져 있었다. 지금은 `!query.data`인
 * 동안 폼 자체를 스켈레톤으로 가리므로 이 값이 실제로 렌더될 일은 없지만, 방어적으로도
 * 목업이 아닌 빈 값을 쓴다.
 */
const EMPTY_TEAM_DRAFT: TeamDraft = {
  name: '',
  logoUrl: null,
  coverImageUrl: null,
  sport: '',
  region: '',
  description: '',
  sports: [],
  city: '',
  county: '',
  level: '',
  genderRule: '성별 무관',
  activityDays: [],
  activityFrequency: '',
  activityTimeSlots: [],
  activityTypes: [],
  activityMemo: '',
  capacity: 0,
  membershipFee: null,
};

export function TeamCreatePageClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // 팀매치의 "팀 만들고 신청하기"로 왔으면 만든 뒤(이전을 눌러도) 그 팀매치로 돌아간다 — 새 팀 상세가 아니라.
  const origin = useBackOrigin();
  const teamMatchReturn = origin?.startsWith('/team-matches/') ? origin : null;
  const requestedSportId = searchParams.get('sportId');
  const { confirm, ConfirmModal } = useConfirm();
  const sports = useV1MasterSports();
  const regions = useV1MasterRegions();
  const createTeam = useV1CreateTeam();
  const uploadImages = useV1UploadImages();
  const uploadImage = async (file: File) => {
    const result = await uploadImages.mutateAsync([file]);
    const url = result.urls[0];
    if (!url) throw new Error('이미지를 올리지 못했어요. 다시 시도해 주세요.');
    return url;
  };
  // 레벨은 칩으로 고른다 — 고르지 않으면 전체 레벨로 저장된다(buildPayload).
  const [draft, setDraft] = useState<TeamDraft>(() => ({ ...getTeamFormViewModel('create').team, level: '' }));
  const defaultLogoAssignedRef = useRef(false);
  const [sportId, setSportId] = useState('');
  const [regionId, setRegionId] = useState('');
  const [joinPolicy, setJoinPolicy] = useState<'approval_required' | 'closed'>('approval_required');
  const [error, setError] = useState<string | null>(null);
  const submitLockRef = useRef(false);
  const regionOptions = toTeamRegionOptions(regions.data ?? []);
  // 종목은 비워 두고 시작한다 — 첫 종목을 몰래 채우면 못 보고 넘어간다. 팀매치에서 넘어온 종목만 미리 고른다.
  const defaultSportId = sports.data?.find((sport) => sport.id === requestedSportId)?.id;
  const selectedSportId = sportId || defaultSportId || '';
  const [touched, setTouched] = useState(false);
  const [wizardStep, setWizardStep] = useState<WizardStep>(1);
  // Past step 1 the device back goes one step back; only on step 1 does it ask before leaving.
  const { UnsavedChangesModal, confirmLeave } = useUnsavedChangesGuard(touched, {
    stepBack: wizardStep > 1 ? () => setWizardStep((current) => (current > 1 ? ((current - 1) as WizardStep) : current)) : undefined,
  });
  const profile = useV1Profile();
  const [regionPrefilled, setRegionPrefilled] = useState(false);
  const nameError = useTeamNameError({ name: draft.name, sportId: selectedSportId, regionId });
  const edited = userEdits(() => setTouched(true), {
    setDraft,
    setSportId,
    setRegionId: (nextRegionId: string) => {
      setRegionPrefilled(false);
      setRegionId(nextRegionId);
    },
    setJoinPolicy,
  });

  const createTeamWithActivityCompatibility = async (payload: V1TeamMutationPayload, draft: TeamDraft) => {
    try {
      return await createTeam.mutateAsync(payload);
    } catch (err) {
      if (!isUnsupportedActivityFieldsError(err)) throw err;
      return createTeam.mutateAsync(toLegacyActivityPayload(payload, draft));
    }
  };

  // 온보딩에서 고른 내 지역으로 채운다(F23). 프로필에 지역이 없으면 비워 두고 직접 고르게 한다.
  const profilePending = profile.isPending;
  const profileRegions = profile.data?.regions;
  useEffect(() => {
    if (defaultLogoAssignedRef.current) return;
    defaultLogoAssignedRef.current = true;
    const defaultLogoUrl = getRandomTeamLogoPreset();
    setDraft((current) => current.logoUrl?.trim() ? current : { ...current, logoUrl: defaultLogoUrl });
  }, []);
  useEffect(() => {
    if (regionId || !regionOptions[0] || profilePending) return;
    const mine = profileRegions?.find((region) => region.primary) ?? profileRegions?.[0];
    const match = mine ? regionOptions.find((option) => option.id === mine.regionId) : undefined;
    if (!match) return;
    setRegionId(match.id);
    setRegionPrefilled(true);
  }, [profilePending, profileRegions, regionId, regionOptions]);

  const model = buildModel({
    mode: 'create',
    uploadImage,
    draft,
    sportId: selectedSportId,
    regionId,
    joinPolicy,
    sports: sports.data?.map((sport) => ({ id: sport.id, name: sport.name })) ?? [],
    regions: regionOptions,
    regionPrefilled,
    nameError,
    error,
    submitting: createTeam.isPending,
    ...edited,
    onSubmit: () => {
      if (submitLockRef.current || createTeam.isPending) return;
      setError(null);
      const payload = buildPayload(draft, selectedSportId, regionId, joinPolicy);
      if (!payload) {
        setError('팀 이름, 종목, 지역을 모두 입력해 주세요.');
        return;
      }
      submitLockRef.current = true;
      void createTeamWithActivityCompatibility(payload, draft)
        .then((result) => {
          const sportType = sports.data?.find((sport) => sport.id === selectedSportId)?.code ?? selectedSportId;
          trackEvent('team_create_complete', { sportType });
          if (teamMatchReturn) {
            // 돌아간 팀매치의 신청 팀 기본값을 새 팀으로 — 팀이 여럿이어도 새 팀이 골라진 채로 열린다.
            rememberApplyTeamId(result.teamId);
            router.push(teamMatchReturn);
            return;
          }
          router.push(withCreatedFlag(result.detailRoute || `/teams/${result.teamId}`));
        })
        .catch((err) => {
          const prompt = getCreatorProfilePrompt(err, '팀');
          if (prompt) {
            setError(prompt);
            void confirm({
              title: '프로필 정보가 필요해요',
              message: prompt,
              confirmLabel: '프로필 수정',
            }).then(async (ok) => {
              // Leaving the form for the profile — the unsaved-changes guard still asks.
              // 종목 같은 쿼리를 그대로 실어야 돌아와서도 같은 입력으로 만들 수 있다.
              const query = searchParams.toString();
              if (ok && (await confirmLeave())) router.push(profileEditHref(query ? `/teams/new?${query}` : '/teams/new'));
            });
            return;
          }
          // 게이트 오류는 전역 안내 창이 이미 설명한다.
          if (isGloballyHandledError(err)) return;
          setError(teamErrorMessage(err, '팀을 만들지 못했어요. 잠시 후 다시 시도해 주세요.'));
        })
        .finally(() => {
          submitLockRef.current = false;
        });
    },
  });

  return (
    <>
      {/* 종목 목록이 오는 동안에도 이름·로고는 입력할 수 있어야 한다 — form 을 비우지 않고 로딩만 따로 알린다. */}
      <TeamCreateWizardView model={model} step={wizardStep} onStepChange={setWizardStep} sportsLoading={sports.isPending && sports.data === undefined} cancelHref={teamMatchReturn ?? undefined} />
      {ConfirmModal}
      {UnsavedChangesModal}
    </>
  );
}

export function TeamEditPageClient({ teamId }: { teamId: string }) {
  const router = useRouter();
  // 취소하면 들어온 곳(보통 팀 상세)으로 돌아간다 — 팀 목록으로 보내면 방금 보던 팀을 잃는다.
  const cancelHref = useBackOrigin() ?? `/teams/${teamId}`;
  const query = useV1TeamDetail(teamId);
  const sports = useV1MasterSports();
  const regions = useV1MasterRegions();
  const updateTeam = useV1UpdateTeam(teamId);
  const uploadImages = useV1UploadImages();
  const uploadImage = async (file: File) => {
    const result = await uploadImages.mutateAsync([file]);
    const url = result.urls[0];
    if (!url) throw new Error('이미지를 올리지 못했어요. 다시 시도해 주세요.');
    return url;
  };
  const [draft, setDraft] = useState<TeamDraft>(() => EMPTY_TEAM_DRAFT);
  const [sportId, setSportId] = useState('');
  const [regionId, setRegionId] = useState('');
  const [joinPolicy, setJoinPolicy] = useState<'approval_required' | 'closed'>('approval_required');
  const [membersVisibilityEnabled, setMembersVisibilityEnabled] = useState(false);
  const [recordsVisibilityEnabled, setRecordsVisibilityEnabled] = useState(true);
  const [version, setVersion] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const { UnsavedChangesModal } = useUnsavedChangesGuard(touched);
  const edited = userEdits(() => setTouched(true), {
    setDraft,
    setSportId,
    setRegionId,
    setJoinPolicy,
    setMembersVisibilityEnabled,
    setRecordsVisibilityEnabled,
  });
  const submitLockRef = useRef(false);
  const regionOptions = toTeamRegionOptions(regions.data ?? []);
  const nameError = useTeamNameError({ name: draft.name, sportId, regionId }, teamId);
  const updateTeamWithActivityCompatibility = async (
    payload: V1TeamMutationPayload & { version: string; membersVisibilityEnabled?: boolean; recordsVisibilityEnabled?: boolean },
    draft: TeamDraft,
  ) => {
    try {
      return await updateTeam.mutateAsync(payload);
    } catch (err) {
      if (!isUnsupportedActivityFieldsError(err)) throw err;
      return updateTeam.mutateAsync(toLegacyActivityPayload(payload, draft));
    }
  };

  useEffect(() => {
    if (!query.data) return;
    const hydratedRegionName = formatTeamRegionName(query.data.region);
    setDraft({
      ...EMPTY_TEAM_DRAFT,
      name: query.data.name,
      logoUrl: query.data.profile.logoUrl ?? null,
      coverImageUrl: query.data.profile.coverImageUrl ?? null,
      sport: query.data.sport.name,
      region: query.data.region?.name ?? '지역 미정',
      description: query.data.profile.introduction ?? '',
      sports: [query.data.sport.name],
      city: query.data.region?.name ?? '',
      county: '',
      level: query.data.profile.levelLabel ?? query.data.profile.skillLevelText ?? '',
      // 저장값이 없는 팀은 선택하지 않은 상태로 연다 — '성별 무관'으로 보여 주면 설정된 줄 알고 넘어간다.
      genderRule: query.data.profile.genderRule ?? '',
      activityDays: query.data.profile.activityDays ?? [],
      activityFrequency: query.data.profile.activityFrequency ?? '',
      activityTimeSlots: query.data.profile.activityTimeSlots ?? [],
      activityTypes: query.data.profile.activityTypes ?? [],
      activityMemo: normalizeHydratedActivityMemo(query.data.profile),
      // 미정 정원을 숫자 하한으로 바꾸면 소개만 저장해도 모집 조건이 달라진다.
      capacity: query.data.profile.memberGoalCount == null ? 0 : Math.max(2, query.data.profile.memberGoalCount, query.data.memberCount),
      membershipFee: query.data.profile.membershipFee ?? null,
    });
    setDraft((current) => ({
      ...current,
      region: hydratedRegionName ?? current.region,
      city: getTeamRegionCity(query.data.region),
      county: getTeamRegionCounty(query.data.region),
    }));
    setSportId(query.data.sport.sportId);
    setRegionId(query.data.region?.regionId ?? '');
    setJoinPolicy(query.data.profile.joinPolicy === 'closed' ? 'closed' : 'approval_required');
    setMembersVisibilityEnabled(query.data.membersVisibilityEnabled);
    // 옛 응답에는 값이 없다 — 기본값은 공개다.
    setRecordsVisibilityEnabled(query.data.recordsVisibilityEnabled ?? true);
    setVersion(query.data.version ?? '');
  }, [query.data]);

  // 데이터가 오기 전에는 draft(EMPTY_TEAM_DRAFT)를 실제 편집 입력창에 노출하지 않는다 —
  // teams-client.tsx의 TeamDetailPageClient(`if (!query.data) return <TeamDetailPageSkeleton />`)와
  // 동일 패턴. 이 gate가 hooks 아래(모든 useState/useEffect 호출 이후)에 있어야 한다.
  // 오류를 먼저 — 로딩 게이트가 isError 까지 가리면 조회 실패 시 스켈레톤만 영원히 남는다(Copilot 리뷰).
  if (query.isError) {
    return <ErrorState title="팀 정보를 불러오지 못했어요" message="잠시 후 다시 시도해 주세요." onRetry={() => void query.refetch()} retryLabel="다시 불러오기" />;
  }
  if (!query.data) {
    return <TeamDetailPageSkeleton />;
  }
  // 저장은 서버가 403 으로 막지만, 폼을 채우게 둔 뒤 거절하면 헛수고다.
  if (!isTeamOperatorRole(query.data.viewer?.role)) {
    return (
      <ErrorState
        title="팀장·매니저만 고칠 수 있어요"
        message="팀 정보 수정은 팀장·매니저가 해요. 바꾸고 싶은 게 있으면 팀장에게 알려 주세요."
        back={{ href: `/teams/${teamId}`, label: '팀 상세로 돌아가기' }}
      />
    );
  }

  const model = buildModel({
    mode: 'edit',
    uploadImage,
    draft,
    sportId,
    regionId,
    joinPolicy,
    membersVisibilityEnabled,
    recordsVisibilityEnabled,
    minCapacity: query.data.memberCount,
    nameError,
    // query.data는 위 skeleton gate를 통과했으므로 여기서는 항상 정의돼 있다.
    sports: sports.data?.map((sport) => ({ id: sport.id, name: sport.name })) ?? [{ id: query.data.sport.sportId, name: query.data.sport.name }],
    regions: regionOptions.length
      ? regionOptions
      : query.data.region
        ? [toTeamRegionFallbackOption(query.data.region)]
        : [],
    error: query.isError ? '팀 정보를 불러오지 못했어요.' : error,
    submitting: query.isLoading || updateTeam.isPending,
    ...edited,
    onSubmit: () => {
      if (submitLockRef.current || updateTeam.isPending) return;
      setError(null);
      const payload = buildPayload(draft, sportId, regionId, joinPolicy);
      if (!payload || !version) {
        setError('팀 정보를 다시 확인하고 저장해 주세요.');
        return;
      }
      // 수정 API는 프로필 전체를 저장한다. 표시 라벨로 원본 코드·텍스트를 다시 만들면
      // 소개만 고쳐도 null이 전체 범위로, 원본 skillLevelText가 범위 라벨로 덮인다.
      const profile = query.data.profile;
      if (draft.level === (profile.levelLabel ?? profile.skillLevelText ?? '')) {
        payload.skillLevelText = profile.skillLevelText ?? null;
        payload.minLevelCode = profile.minLevel?.code ?? null;
        payload.maxLevelCode = profile.maxLevel?.code ?? null;
      } else if (!draft.level.trim()) {
        payload.skillLevelText = null;
        payload.minLevelCode = null;
        payload.maxLevelCode = null;
      }
      submitLockRef.current = true;
      void updateTeamWithActivityCompatibility({ ...payload, version, membersVisibilityEnabled, recordsVisibilityEnabled }, draft)
        .then((result) => router.push(result.detailRoute ?? `/teams/${teamId}`))
        .catch((err) => {
          if (isGloballyHandledError(err)) return;
          setError(teamErrorMessage(err, '팀 정보를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.', { memberCount: query.data.memberCount }));
        })
        .finally(() => {
          submitLockRef.current = false;
        });
    },
  });

  // 해체는 팀장만 — 멤버가 있는 팀은 여기가 해체 화면으로 가는 입구다(혼자면 멤버 관리에도 있다).
  if (query.data.viewer?.role === 'owner') {
    model.dissolveHref = `/teams/${teamId}/dissolve`;
  }

  return (
    <>
      <TeamFormPageView
        model={sports.isPending && sports.data === undefined ? { ...model, form: undefined } : model}
        teamId={teamId}
        cancelHref={cancelHref}
      />
      {UnsavedChangesModal}
    </>
  );
}

const NAME_CHECK_DELAY_MS = 300;

/**
 * 입력을 멈추면 같은 종목·지역에 같은 이름의 팀이 있는지 묻는다(H2). 같은 이름 판정과 "수정 중 처음 그대로면 통과"는
 * 서버(excludeTeamId)가 저장과 같은 규칙으로 답한다 — 여기서 따로 비교하면 정규화가 어긋난다.
 */
function useTeamNameError(target: { name: string; sportId: string; regionId: string }, editingTeamId?: string): string | undefined {
  const name = target.name.trim();
  const params =
    name && target.sportId && target.regionId
      ? { name, sportId: target.sportId, regionId: target.regionId, excludeTeamId: editingTeamId }
      : null;
  const key = params ? JSON.stringify(params) : null;
  const [settledKey, setSettledKey] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setSettledKey(key), NAME_CHECK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [key]);
  // 아직 치는 중이면(입력이 확인한 값과 다르면) 앞 이름의 결과를 보이지 않는다.
  const availability = useV1TeamNameAvailability(key !== null && settledKey === key ? params : null);
  return availability.data?.available === false ? TEAM_NAME_TAKEN_MESSAGE : undefined;
}

/** 팀 상세가 "막 만든 팀" 안내를 한 번 보이도록 표시를 붙인다(서버가 준 경로의 쿼리는 보존). */
function withCreatedFlag(path: string) {
  const url = new URL(path, 'https://teameet.internal');
  url.searchParams.set('created', '1');
  return `${url.pathname}${url.search}`;
}

/** 사용자가 바꾼 입력만 표시한다 — 서버 값·기본값을 채우는 effect 는 원래 setter 를 쓴다. */
function userEdits<T extends Record<string, ((...args: never[]) => void) | undefined>>(markTouched: () => void, setters: T): T {
  const wrapped: Record<string, unknown> = {};
  for (const [key, setter] of Object.entries(setters)) {
    wrapped[key] = setter
      ? (...args: never[]) => {
          markTouched();
          setter(...args);
        }
      : undefined;
  }
  return wrapped as T;
}

function buildModel({
  mode,
  uploadImage,
  draft,
  sportId,
  regionId,
  joinPolicy,
  membersVisibilityEnabled,
  recordsVisibilityEnabled,
  minCapacity,
  regionPrefilled,
  nameError,
  sports,
  regions,
  error,
  submitting,
  setDraft,
  setSportId,
  setRegionId,
  setJoinPolicy,
  setMembersVisibilityEnabled,
  setRecordsVisibilityEnabled,
  onSubmit,
}: {
  mode: 'create' | 'edit';
  uploadImage?: (file: File) => Promise<string>;
  draft: TeamDraft;
  sportId: string;
  regionId: string;
  joinPolicy: 'approval_required' | 'closed';
  membersVisibilityEnabled?: boolean;
  recordsVisibilityEnabled?: boolean;
  minCapacity?: number;
  regionPrefilled?: boolean;
  nameError?: string;
  sports: Array<{ id: string; name: string }>;
  regions: Array<{ id: string; name: string; shortName?: string; parentName?: string }>;
  error: string | null;
  submitting: boolean;
  setDraft: (updater: (current: TeamDraft) => TeamDraft) => void;
  setSportId: (sportId: string) => void;
  setRegionId: (regionId: string) => void;
  setJoinPolicy: (joinPolicy: 'approval_required' | 'closed') => void;
  setMembersVisibilityEnabled?: (enabled: boolean) => void;
  setRecordsVisibilityEnabled?: (enabled: boolean) => void;
  onSubmit: () => void;
}): TeamFormViewModel {
  const selectedSport = sports.find((sport) => sport.id === sportId);

  return {
    mode,
    team: selectedSport
      ? { ...draft, sport: selectedSport.name, sports: [selectedSport.name] }
      : { ...draft, sports: [] },
    form: {
      sportId,
      regionId,
      regions,
      sports,
      joinPolicy,
      membersVisibilityEnabled,
      recordsVisibilityEnabled,
      minCapacity,
      regionPrefilled,
      nameError,
      onFieldChange: (field, value) => setDraft((current) => ({ ...current, [field]: value })),
      onSportChange: setSportId,
      onRegionChange: (nextRegionId) => {
        const region = regions.find((item) => item.id === nextRegionId);
        setRegionId(nextRegionId);
        if (region) {
          setDraft((current) => ({
            ...current,
            region: region.name,
            city: getTeamRegionOptionCity(region),
            county: getTeamRegionOptionCounty(region),
          }));
        }
      },
      onJoinPolicyChange: setJoinPolicy,
      onMembersVisibilityChange: setMembersVisibilityEnabled,
      onRecordsVisibilityChange: setRecordsVisibilityEnabled,
      uploadImage,
      onSubmit,
      submitting,
      error,
    },
  };
}

function formatTeamRegionName(region?: { name: string; parentName?: string | null } | null) {
  if (!region) return null;
  return region.parentName ? `${region.parentName} ${region.name}` : formatProvinceWide(region.name);
}

function toTeamRegionFallbackOption(region: { regionId: string; name: string; parentName?: string | null }) {
  if (region.parentName) {
    return {
      id: region.regionId,
      name: `${region.parentName} ${region.name}`,
      shortName: region.name,
      parentName: region.parentName,
    };
  }

  return {
    id: region.regionId,
    name: formatProvinceWide(region.name),
    shortName: '전체',
    parentName: region.name,
  };
}

function getTeamRegionCity(region?: { name: string; parentName?: string | null } | null) {
  if (!region) return '';
  if (region.parentName) return region.parentName;
  return region.name;
}

function getTeamRegionCounty(region?: { name: string; parentName?: string | null } | null) {
  if (!region) return '';
  if (region.parentName) return region.name;
  const [city, ...countyParts] = region.name.trim().split(/\s+/);
  return countyParts.length ? countyParts.join(' ') : '전체';
}

function getTeamRegionOptionCity(region: { name: string; shortName?: string; parentName?: string }) {
  if (region.parentName) return region.parentName;
  const [city, ...countyParts] = region.name.trim().split(/\s+/);
  return countyParts.length ? city : '';
}

function getTeamRegionOptionCounty(region: { name: string; shortName?: string; parentName?: string }) {
  if (region.parentName) return region.shortName ?? region.name;
  const [city, ...countyParts] = region.name.trim().split(/\s+/);
  return countyParts.length ? countyParts.join(' ') : region.shortName ?? city;
}

function buildPayload(draft: TeamDraft, sportId: string, regionId: string, joinPolicy: 'approval_required' | 'closed'): V1TeamMutationPayload | null {
  if (!sportId || !regionId || !draft.name.trim()) return null;
  const [minLevelText, maxLevelText] = parseDraftLevelRange(draft.level);
  return {
    sportId,
    regionId,
    name: draft.name.trim(),
    logoUrl: draft.logoUrl || null,
    coverImageUrl: draft.coverImageUrl || null,
    introduction: draft.description.trim() || null,
    activityAreaText: draft.activityMemo.trim() || null,
    activityDays: draft.activityDays,
    activityFrequency: draft.activityFrequency || null,
    activityTimeSlots: draft.activityTimeSlots,
    activityTypes: draft.activityTypes,
    activityMemo: draft.activityMemo.trim() || null,
    skillLevelText: draft.level.trim() || null,
    minLevelCode: minLevelText ? labelToLevelCode(minLevelText) : null,
    maxLevelCode: maxLevelText ? labelToLevelCode(maxLevelText) : null,
    genderRule: normalizeGenderRule(draft.genderRule),
    joinPolicy,
    memberGoalCount: Number(draft.capacity) || null,
    membershipFee: draft.membershipFee,
  };
}

function isUnsupportedActivityFieldsError(err: unknown) {
  if (!(err instanceof V1ApiError) || err.code !== 'VALIDATION_ERROR') return false;
  const details = JSON.stringify(err.details ?? '');
  return ['activityDays', 'activityFrequency', 'activityTimeSlots', 'activityTypes', 'activityMemo'].some((field) => details.includes(field));
}

function toLegacyActivityPayload<T extends V1TeamMutationPayload>(payload: T, draft: TeamDraft): T {
  const {
    activityDays: _activityDays,
    activityFrequency: _activityFrequency,
    activityTimeSlots: _activityTimeSlots,
    activityTypes: _activityTypes,
    activityMemo: _activityMemo,
    ...legacyPayload
  } = payload;

  return {
    ...legacyPayload,
    activityAreaText: formatLegacyActivitySummary(draft),
  } as T;
}

function formatLegacyActivitySummary(draft: TeamDraft) {
  const parts = [
    formatActivityDays(draft.activityDays),
    formatActivityLabels(draft.activityTimeSlots, {
      morning: '오전',
      lunch: '점심',
      afternoon: '오후',
      evening: '저녁',
      late_night: '심야',
    }).join('/'),
    draft.activityFrequency
      ? ({
          weekly_1: '주 1회',
          weekly_2: '주 2회',
          weekly_3: '주 3회',
          weekly_4_plus: '주 4회 이상',
          biweekly_1: '격주 1회',
          irregular: '비정기',
        } as Record<string, string>)[draft.activityFrequency]
      : null,
    formatActivityLabels(draft.activityTypes, {
      regular_meetup: '정기 모임',
      friendly_match: '친선 경기',
      team_match: '팀매치',
      tournament_prep: '대회 준비',
      training: '훈련/레슨',
      free_participation: '자유 참여',
      beginner_friendly: '초보 환영',
      competitive: '실력 중심',
    }).join('/'),
    draft.activityMemo.trim(),
  ].filter(Boolean);

  return parts.join(' · ').slice(0, 500) || null;
}

function normalizeHydratedActivityMemo(profile: {
  activityAreaText?: string | null;
  activityDays?: string[] | null;
  activityFrequency?: string | null;
  activityTimeSlots?: string[] | null;
  activityTypes?: string[] | null;
  activityMemo?: string | null;
}) {
  const memo = profile.activityMemo ?? profile.activityAreaText ?? '';
  const hasStructuredValues = Boolean(
    profile.activityDays?.length ||
    profile.activityFrequency ||
    profile.activityTimeSlots?.length ||
    profile.activityTypes?.length,
  );
  if (hasStructuredValues) return memo;
  return extractMemoFromLegacyActivitySummary(memo);
}

function extractMemoFromLegacyActivitySummary(value: string) {
  const parts = value.split(' · ').map((part) => part.trim()).filter(Boolean);
  if (parts.length <= 1) return value;

  const last = parts[parts.length - 1];
  return isKnownActivitySummaryPart(last) ? '' : last;
}

function isKnownActivitySummaryPart(value: string) {
  const known = new Set([
    '매일',
    '평일',
    '주말',
    '오전',
    '점심',
    '오후',
    '저녁',
    '심야',
    '주 1회',
    '주 2회',
    '주 3회',
    '주 4회 이상',
    '격주 1회',
    '비정기',
    '정기 모임',
    '친선 경기',
    '팀매치',
    '대회 준비',
    '훈련/레슨',
    '자유 참여',
    '초보 환영',
    '실력 중심',
  ]);
  if (known.has(value)) return true;
  return value.split(/[·/]/).map((part) => part.trim()).filter(Boolean).every((part) => known.has(part));
}

function formatActivityDays(days: string[]) {
  const ordered = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].filter((day) => days.includes(day));
  if (ordered.length === 7) return '매일';
  if (ordered.join(',') === 'mon,tue,wed,thu,fri') return '평일';
  if (ordered.join(',') === 'sat,sun') return '주말';
  return formatActivityLabels(ordered, { mon: '월', tue: '화', wed: '수', thu: '목', fri: '금', sat: '토', sun: '일' }).join('·');
}

function formatActivityLabels(values: string[], labels: Record<string, string>) {
  return values.map((value) => labels[value]).filter(Boolean);
}

function parseDraftLevelRange(value: string) {
  const trimmed = value.trim();
  if (!trimmed || trimmed === '전체 레벨') return ['입문', '고수'] as const;
  const [minLevel, maxLevel] = trimmed.split(/[-~]/).map((item) => item.trim()).filter(Boolean);
  return [minLevel ?? trimmed, maxLevel ?? minLevel ?? trimmed] as const;
}

function normalizeGenderRule(value?: string | null) {
  if (value === '남' || value === '여') return value;
  // 고르지 않았으면 비워 둔다 — 말없이 '성별 무관'을 써 넣지 않는다.
  if (!value) return null;
  return '성별 무관';
}
