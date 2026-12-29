'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import { AdminButton, AdminLinkButton, AdminPageHeader, AdminToasts } from '@/components/admin';
import { useLeagueToast } from './[leagueId]/league-admin-context';
import { EntityPicker, type EntityPickerItem } from '@/components/admin/entity-picker';
import { WizardStepper } from '@/components/admin/wizard-stepper';
import { GenderCategoryField, genderCategoryLabel } from '@/components/admin/gender-category-field';
import { deciderFieldId, MatchDeciderFields } from '@/components/admin/match-decider-fields';
import { deciderError, deciderFormOf, deciderPayloadOf, deciderSummaryText, type MatchDecider } from '@/lib/match-decider';
import { periodLabels, switchPeriodCount } from '@/lib/tournament-period-phases';
import { v1Get } from '@/lib/api-client';
import {
  useSaveTournamentPeriodSettings,
  type TournamentPeriodSettingsResponse,
} from '@/hooks/use-tournament-period-settings';
import {
  useV1MasterRegions,
  useV1MasterSports,
  useV1Teams,
} from '@/hooks/use-v1-api';
import { useV1CreateLeagueMatch } from '@/hooks/admin/use-v1-admin-leagues';
import { useV1LineupSizeOptions } from '@/hooks/admin/use-v1-admin-tournaments';
import { formatEntryFee, formatTournamentDateTimeLong } from '@/lib/date-utils';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { kstDatetimeLocalToIso } from '@/lib/kst-calendar';
import { formatWithComma, onlyDigits } from '@/lib/number-format';
import { LeagueBasicFields, leagueInputClass as inputClass, leagueLabelClass as labelClass } from './league-basic-fields';
import { LEAGUE_TIE_BREAK_ORDER, formatTieBreakRule } from '@/lib/league-tie-break-labels';
import { toDistrictRegionOptions } from '@/lib/v1-regions';
import { TeamFoulPublicSwitch } from '@/components/admin/team-foul-public-switch';
import { LeaguePlannedFixtureField, LeagueRosterLimitField, LeagueTeamCapacityField, LeagueTeamFoulThresholdField, leagueTeamCapacityError, leagueTeamFoulThresholdError, rosterLimitError, type RosterLimitValue } from './league-settings-fields';
import { parseTeamFoulThresholdInput } from '@/lib/team-foul-counter';
import type { V1CreateLeaguePayload } from '@/types/league-match';
import type { V1TournamentGenderCategory } from '@/types/api';

/** 페이지 로컬 팀 선택 상태 — EntityPickerItem에 종목 판정에 필요한 필드만 얹는다. */
type LeagueTeamPick = EntityPickerItem & { sportId: string };

/** 대회 만들기처럼 단계로 나눈다(2026-10-27 사용자 선택). 마지막 확인 단계에서 리그를 만든다. */
const LEAGUE_CREATE_STEPS = [
  { title: '기본 정보', description: '이름·종목·지역·기간·성별' },
  { title: '참가팀·신청', description: '직접 넣을 팀과 신청 조건' },
  { title: '경기 설정', description: '명단 인원·경기 수·시간' },
  { title: '확인', description: '입력한 내용 확인' },
] as const;
const CONFIRM_STEP = LEAGUE_CREATE_STEPS.length - 1;
const MAX_ENTRY_FEE = 100_000_000;

/**
 * 다음 시즌 만들기(독립 리그 → 독립 리그, 2026-11-03 A안)가 넘기는 초기값. 지난 리그의 설정을 채워 두고,
 * 만들면 `previousLeagueId` 로 그 리그의 다음 시즌에 이어진다. 기간·신청 마감·참가팀은 채우지 않는다.
 */
export interface LeagueCreatePrefill {
  previousLeagueId: string;
  previousTitle: string;
  title: string;
  sportId: string;
  regionId: string;
  genderCategory: V1TournamentGenderCategory | '';
  /** 참가비를 정한 적 없으면 null — 비워 둔다(미설정과 0원 무료 확정을 구분한다). */
  entryFee: number | null;
  bankName: string;
  bankAccount: string;
  bankHolder: string;
  rosterLimit: RosterLimitValue;
  maxTeams: string;
  plannedFixtureCount: string;
  /** 지난 리그의 팀 파울 기준(개). 빈 문자열·생략 = 기본값(5개). */
  teamFoulThreshold?: string;
  /** 지난 리그의 관전 화면 팀 파울 표시 여부. 생략 = 꺼짐. */
  showTeamFouls?: boolean;
  /** 지난 리그의 피리어드(분). 있으면 만든 직후 새 리그에 저장한다. */
  periodMinutes: string[] | null;
  /** 지난 리그의 「승부 가리기」 설정. */
  decider?: MatchDecider | null;
}

export function LeagueCreateWizard({
  prefill,
  embedded = false,
}: {
  prefill?: LeagueCreatePrefill;
  embedded?: boolean;
} = {}) {
  const router = useRouter();
  const { hasShellToast, toasts, showToast } = useLeagueToast();
  const [step, setStep] = useState(0);
  const [title, setTitle] = useState(prefill?.title ?? '');
  const [sportId, setSportId] = useState(prefill?.sportId ?? '');
  const [regionId, setRegionId] = useState(prefill?.regionId ?? '');
  const [startsOn, setStartsOn] = useState('');
  const [endsOn, setEndsOn] = useState('');
  // 기본값 없이 고르게 한다 — 대회는 혼성으로 시작하지만 리그는 운영자가 꼭 정하고 넘어가야 한다(2026-11-03 사용자 요청).
  const [genderCategory, setGenderCategory] = useState<V1TournamentGenderCategory | ''>(prefill?.genderCategory ?? '');
  const [selectedTeams, setSelectedTeams] = useState<LeagueTeamPick[]>([]);
  const [pickerValue, setPickerValue] = useState<EntityPickerItem | null>(null);
  const [teamSearch, setTeamSearch] = useState('');
  // 참가 신청 — 비워 둔 칸은 보내지 않는다(마감 없음 · 참가비 미설정).
  const [deadline, setDeadline] = useState('');
  const [entryFee, setEntryFee] = useState(prefill?.entryFee == null ? '' : String(prefill.entryFee));
  const [bankName, setBankName] = useState(prefill?.bankName ?? '');
  const [bankAccount, setBankAccount] = useState(prefill?.bankAccount ?? '');
  const [bankHolder, setBankHolder] = useState(prefill?.bankHolder ?? '');
  // Period minutes start from the sport default and are saved after creation only when the operator edits them.
  // 다음 시즌은 지난 리그의 피리어드로 시작하고, 종목 기본값과 다를 수 있으니 만든 직후 저장한다(dirty).
  const [periodMinutes, setPeriodMinutes] = useState<string[]>(prefill?.periodMinutes ?? []);
  const [periodsDirty, setPeriodsDirty] = useState((prefill?.periodMinutes?.length ?? 0) > 0);
  // 무승부일 때 승부를 가릴지 — 켜면 만든 직후 경기 시간과 함께 저장한다.
  const [decider, setDecider] = useState(() => deciderFormOf(prefill?.decider));
  // 팀 명단 인원 — 리그는 팀 전원이 명단(=경기 출전자)에 오르는 것이 기본이라 '제한 없음'으로 시작한다.
  const [rosterLimit, setRosterLimit] = useState<RosterLimitValue>(prefill?.rosterLimit ?? { unlimited: true, minPlayers: '1', maxPlayers: '20' });
  const [plannedFixtureCount, setPlannedFixtureCount] = useState(prefill?.plannedFixtureCount ?? '');
  const [maxTeams, setMaxTeams] = useState(prefill?.maxTeams ?? '');
  // 비워 두면 기본값(5개)이다 — 비워 두는 것이 정상 상태라 기본값을 채워 두지 않는다.
  const [teamFoulThreshold, setTeamFoulThreshold] = useState(prefill?.teamFoulThreshold ?? '');
  // 관전 화면에 진행 중 팀 파울을 보여줄지 — 기본 꺼짐. 리그를 연 뒤에도 규정 탭에서 바꿀 수 있다.
  const [showTeamFouls, setShowTeamFouls] = useState(prefill?.showTeamFouls ?? false);
  // Covers create + period lookup/save so the button stays locked until the whole flow settles.
  const [submitting, setSubmitting] = useState(false);
  const submitLock = useRef(false);
  // The admin toast lives in this page's state and would vanish on navigation, so a period save
  // failure keeps the operator here; the league already exists, so the button stays locked.
  const [periodSaveFailure, setPeriodSaveFailure] = useState<{ leagueId: string; message: string } | null>(null);
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);

  const { data: sports } = useV1MasterSports();
  const { data: regions } = useV1MasterRegions();
  const regionOptions = toDistrictRegionOptions(regions ?? []);
  // 검색어가 있으면 전체 종목에서 이름으로 찾고(다른 종목도 숨기지 않고 회색으로 이유를 알려준다),
  // 검색어가 없을 때만 기본 후보를 고른 종목으로 좁힌다.
  const trimmedTeamSearch = teamSearch.trim();
  const teamsQuery = useV1Teams(
    trimmedTeamSearch ? { query: trimmedTeamSearch, limit: 20 } : sportId ? { sportId, limit: 20 } : { limit: 20 },
  );
  // 팀을 넣은 뒤에는 종목을 잠근다 — 종목을 바꾸면 이미 넣은 팀이 다른 종목이 된다.
  // 다음 시즌은 지난 시즌과 같은 종목이어야 한다(서버도 막는다) — 처음부터 잠근다.
  const isSportLocked = prefill !== undefined || (selectedTeams.length > 0 && sportId !== '');
  const selectedSport = sports?.find((s) => s.id === sportId);
  const teamItems: EntityPickerItem[] = (teamsQuery.data?.items ?? [])
    .filter((team) => !selectedTeams.some((selected) => selected.id === team.id))
    .map((team) => {
      const teamSportId = team.sport?.sportId ?? '';
      const crossSport = sportId !== '' && teamSportId !== sportId;
      return {
        id: team.id,
        label: team.name,
        description: `${team.sportName} · ${team.regionName}`,
        disabled: crossSport,
        disabledReason: crossSport
          ? selectedSport
            ? `이 리그는 ${selectedSport.name} 종목이라 ${team.sportName} 팀은 선택할 수 없어요`
            : `다른 종목(${team.sportName}) 팀이라 선택할 수 없어요`
          : undefined,
        sportId: teamSportId,
      } satisfies LeagueTeamPick;
    });
  const createLeague = useV1CreateLeagueMatch();
  const savePeriods = useSaveTournamentPeriodSettings();
  const { data: lineupSizeOptions } = useV1LineupSizeOptions(sportId || null);
  const defaultPeriodsKey = lineupSizeOptions?.supported
    ? (lineupSizeOptions.defaultPeriods?.map((period) => period.durationMinutes).join(',') ?? '')
    : '';
  useEffect(() => {
    if (periodsDirty) return;
    setPeriodMinutes(defaultPeriodsKey === '' ? [] : defaultPeriodsKey.split(','));
  }, [defaultPeriodsKey, periodsDirty]);
  const periodNames = periodLabels(periodMinutes.length);
  const periodsInvalid = periodMinutes.some((value) => !/^\d+$/.test(value.trim()) || Number(value) < 1 || Number(value) > 240);
  const rosterLimitInvalid = rosterLimitError(rosterLimit);
  // 종목에 경기 시간 설정이 없으면 승부 설정 칸도 없다.
  const decidesDraws = periodMinutes.length > 0 && decider.decideDraws;
  const deciderIssue = decidesDraws ? deciderError(decider, true) : null;
  const teamCapacityInvalid = leagueTeamCapacityError(maxTeams, selectedTeams.length);
  const plannedFixtureCountInvalid =
    plannedFixtureCount.trim() !== '' && !(/^\d+$/.test(plannedFixtureCount.trim()) && Number(plannedFixtureCount) >= 1 && Number(plannedFixtureCount) <= 500);

  // Same-day leagues are allowed; the server rejects only endsOn < startsOn. YYYY-MM-DD compares lexicographically.
  const endsBeforeStart = startsOn !== '' && endsOn !== '' && endsOn < startsOn;

  const deadlineIso = deadline === '' ? null : kstDatetimeLocalToIso(deadline);
  // 서버와 같은 부등호(`<=`) — 지금과 같은 순간으로 열면 서버가 422 로 막는다.
  const deadlineError = deadline === ''
    ? null
    : deadlineIso === null
      ? '신청 마감 일시를 읽을 수 없어요.'
      : Date.parse(deadlineIso) <= Date.now() ? '신청 마감은 지금 이후여야 해요.' : null;
  const feeValue = entryFee === '' ? null : Number(entryFee);
  const feeError = feeValue !== null && feeValue > MAX_ENTRY_FEE ? '참가비는 0원~1억 원 사이의 정수여야 해요.' : null;
  const paid = feeValue !== null && feeValue > 0;
  const bankError = paid && (!bankName.trim() || !bankAccount.trim() || !bankHolder.trim())
    ? '유료 리그는 은행명, 계좌번호, 예금주를 모두 입력해 주세요.'
    : null;

  /** 그 단계에서 아직 채워지지 않은 것 하나 — 위에서 아래로 채우는 순서대로 하나씩만 짚는다. */
  const stepHint = (target: number): string | null => {
    if (target === 0) {
      if (title.trim().length === 0) return '리그 이름을 입력해 주세요.';
      if (sportId === '') return '종목을 선택해 주세요.';
      if (regionId === '') return '지역을 선택해 주세요.';
      if (startsOn === '' || endsOn === '') return '시작일·종료일을 입력해 주세요.';
      if (endsBeforeStart) return '종료일을 바로잡아 주세요.';
      if (genderCategory === '') return '성별 카테고리를 선택해 주세요.';
      return null;
    }
    if (target === 1) {
      if (teamCapacityInvalid) return teamCapacityInvalid;
      if (deadlineError) return deadlineError;
      if (feeError) return feeError;
      if (bankError) return bankError;
      return null;
    }
    if (target === 2) {
      if (periodsInvalid) return '각 경기 시간은 1~240분 사이의 정수로 입력해 주세요.';
      if (deciderIssue) return deciderIssue.message;
      if (rosterLimitInvalid) return rosterLimitInvalid;
      if (plannedFixtureCountInvalid) return '총 경기 수는 1~500 사이로 입력해 주세요.';
      const teamFoulThresholdInvalid = leagueTeamFoulThresholdError(teamFoulThreshold);
      if (teamFoulThresholdInvalid) return teamFoulThresholdInvalid;
      return null;
    }
    return null;
  };
  /** 앞 단계를 다 채워야 그 단계로 갈 수 있다. */
  const canReach = (target: number) => Array.from({ length: target }, (_, index) => index).every((index) => stepHint(index) === null);
  const currentHint = stepHint(step);

  const goToStep = (target: number) => {
    if (target === step || submitting || periodSaveFailure) return;
    if (target > step && !canReach(target)) return;
    setStep(target);
    // 단계가 바뀌면 제목으로 포커스를 옮겨 스크린리더가 새 단계를 읽게 한다.
    requestAnimationFrame(() => stepHeadingRef.current?.focus());
  };

  const addTeam = (item: EntityPickerItem | null) => {
    if (item === null) return;
    const picked = item as LeagueTeamPick;
    setSelectedTeams((prev) => (prev.some((t) => t.id === picked.id) ? prev : [...prev, picked]));
    setPickerValue(null);
    setTeamSearch('');
  };

  const buildPayload = (): V1CreateLeaguePayload => ({
    title,
    sportId,
    regionId,
    // `type="date"` 값(YYYY-MM-DD)은 브라우저/테스트 타임존과 무관하게 항상 KST(+09:00) 기준으로 변환한다.
    startsOn: new Date(`${startsOn}T00:00:00.000+09:00`).toISOString(),
    endsOn: new Date(`${endsOn}T23:59:59.999+09:00`).toISOString(),
    teamIds: selectedTeams.map((t) => t.id),
    ...(genderCategory !== '' ? { genderCategory } : {}),
    ...(prefill !== undefined ? { previousLeagueId: prefill.previousLeagueId } : {}),
    // 제한 없음이면 최소 인원도 1 로 둔다 — 남겨 두면 신청 화면이 '최소 6명'을 계속 재촉한다.
    minPlayers: rosterLimit.unlimited ? 1 : Number(rosterLimit.minPlayers),
    maxPlayers: rosterLimit.unlimited ? null : Number(rosterLimit.maxPlayers),
    maxTeams: maxTeams.trim() === '' ? null : Number(maxTeams),
    ...(plannedFixtureCount.trim() !== '' ? { plannedFixtureCount: Number(plannedFixtureCount) } : {}),
    // 빈칸은 보내지 않는다(= 기본값 5개). 잘못된 값은 단계 검증이 먼저 막는다.
    ...(typeof parseTeamFoulThresholdInput(teamFoulThreshold) === 'number'
      ? { teamFoulThreshold: parseTeamFoulThresholdInput(teamFoulThreshold) as number }
      : {}),
    showTeamFouls,
    ...(deadlineIso !== null ? { registrationDeadlineAt: deadlineIso } : {}),
    ...(feeValue !== null ? { entryFee: feeValue } : {}),
    ...(paid ? { bankName: bankName.trim(), bankAccount: bankAccount.trim(), bankHolder: bankHolder.trim() } : {}),
  });

  const submit = async () => {
    if (submitLock.current || periodSaveFailure || !canReach(CONFIRM_STEP)) return;
    submitLock.current = true;
    setSubmitting(true);
    try {
      const result = await createLeague.mutateAsync(buildPayload());
      if (periodsDirty || decidesDraws) {
        // The create API takes no periods; the league row only gets a config version afterwards, so read its version first.
        try {
          const current = await v1Get<TournamentPeriodSettingsResponse>(`/admin/tournaments/${result.leagueId}/periods`);
          if (!current.expectedVersion) {
            // displayableMessage=false makes extractOperatorErrorMessage fall back to the Korean toast text.
            throw Object.assign(new Error('missing period settings version'), { displayableMessage: false });
          }
          await savePeriods.mutateAsync({
            tournamentId: result.leagueId,
            expectedVersion: current.expectedVersion,
            periods: periodMinutes.map((value) => ({ durationMinutes: Number(value) })),
            ...(decidesDraws ? { decider: deciderPayloadOf(decider, true) } : {}),
          });
        } catch (periodError) {
          setPeriodSaveFailure({
            leagueId: result.leagueId,
            message: extractOperatorErrorMessage(
              periodError,
              decidesDraws
                ? '리그는 만들었지만 경기 시간과 승부 설정을 저장하지 못했어요. 리그 경기 규칙에서 다시 저장해 주세요.'
                : '리그는 만들었지만 경기 시간을 저장하지 못했어요. 리그 경기 규칙에서 경기 시간을 다시 저장해 주세요.',
            ),
          });
          return;
        }
      }
      showToast('리그를 만들었어요.', 'success');
      router.push(`/admin/league-matches/${result.leagueId}`);
    } catch (error) {
      showToast(extractOperatorErrorMessage(error, '리그를 만들지 못했어요.'), 'error');
    } finally {
      submitLock.current = false;
      setSubmitting(false);
    }
  };

  const locked = submitting || !!periodSaveFailure;

  const parsedMaxTeams = /^\d+$/.test(maxTeams.trim()) ? Number(maxTeams) : 0;
  const simTeamCount = Math.max(selectedTeams.length, parsedMaxTeams);
  const simRoundsOneLeg = simTeamCount >= 2 ? (simTeamCount % 2 === 0 ? simTeamCount - 1 : simTeamCount) : 0;
  const simMatchesOneLeg = simTeamCount >= 2 ? Math.round((simTeamCount * (simTeamCount - 1)) / 2) : 0;
  const selectedRegionLabel = regionOptions.find((region) => region.id === regionId)?.name ?? null;

  return (
    <div className={`tm-content-enter mx-auto w-full max-w-6xl ${embedded ? 'pb-12' : 'pb-28'}`}>
      {prefill !== undefined ? (
        <>
          {!embedded ? (
            <AdminPageHeader
              eyebrow="플랫폼 · 리그"
              title="다음 시즌 만들기"
              description="지난 시즌 설정을 채워 뒀어요. 기간·신청 마감만 정해 주세요."
            />
          ) : null}
          <p role="note" className="mb-5 rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-3 text-[length:var(--font-size-body-sm)] text-[var(--text-body)]">
            {`"${prefill.previousTitle}"의 다음 시즌으로 이어져요. 지난 시즌 팀은 재참가 신청을 하거나, 만든 뒤 참가팀 관리에서 한 번에 넣을 수 있어요.`}
          </p>
        </>
      ) : (
        <>
          <AdminPageHeader eyebrow="플랫폼 · 리그" title="리그 개설" description="만든 뒤 「접수 시작하기」로 신청을 받아요." />

          {/* 이 폼은 항상 단발 리그만 만든다 — 승격·강등이 있는 리그 체계는 리그 체계 경로로만 생긴다. */}
          <div className="mb-5 rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-body-sm)]">
            <Link
              href="/admin/league-series/new"
              className="flex min-h-[44px] items-center font-medium text-[var(--blue700)] underline underline-offset-2"
            >
              승격·강등이 있는 리그는 「리그 체계 만들기」로 가요<span aria-hidden="true"> ›</span>
            </Link>
          </div>
        </>
      )}

      <WizardStepper
        steps={LEAGUE_CREATE_STEPS}
        currentStep={step}
        onSelect={goToStep}
        ariaLabel="리그 생성 단계"
        isLocked={(index) => index > step && !canReach(index)}
      />

      <div className="mt-5 grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)]">
          <div className="border-b border-[var(--list-row-border)] px-5 py-5">
            <p className="text-[length:var(--font-size-caption)] font-bold text-[var(--blue700)]">STEP {step + 1} / {LEAGUE_CREATE_STEPS.length}</p>
            <h2 ref={stepHeadingRef} tabIndex={-1} className="mt-1 text-[length:var(--font-size-subhead)] font-bold text-[var(--text-strong)] focus:outline-none">
              {LEAGUE_CREATE_STEPS[step].title}
            </h2>
            <p className="mt-1 text-[length:var(--font-size-body-sm)] text-[var(--text-caption)]">{LEAGUE_CREATE_STEPS[step].description}</p>
          </div>

          <div className="space-y-5 px-5 py-6">
          {step === 0 && (
            <LeagueBasicFields
              value={{ title, sportId, regionId, startsOn, endsOn }}
              onChange={(field, value) => {
                if (field === 'title') setTitle(value);
                if (field === 'sportId') { setSportId(value); setPeriodsDirty(false); }
                if (field === 'regionId') setRegionId(value);
                if (field === 'startsOn') setStartsOn(value);
                if (field === 'endsOn') setEndsOn(value);
              }}
              sports={sports ?? []}
              regions={regionOptions}
              sportLocked={isSportLocked}
              sportHint={prefill !== undefined
                ? '다음 시즌은 지난 시즌과 같은 종목이에요'
                : isSportLocked ? '팀을 넣어서 잠겼어요 · 바꾸려면 다음 단계에서 넣은 팀을 모두 지우세요' : undefined}
              disabled={locked}
            />
          )}
          {step === 0 && (
            <GenderCategoryField
              value={genderCategory}
              onChange={setGenderCategory}
              hint="남성부·여성부는 그 성별 선수만 참가 명단에 올릴 수 있어요."
              disabled={locked}
            />
          )}

          {step === 1 && (
            <>
              <div>
                <label htmlFor="league-team-picker" className={labelClass}>참가 팀 직접 추가 (선택)</label>
                <EntityPicker
                  id="league-team-picker"
                  value={pickerValue}
                  onChange={addTeam}
                  items={teamItems}
                  onSearch={setTeamSearch}
                  showResultsWithoutQuery
                  loading={teamsQuery.isFetching}
                  placeholder="팀 이름으로 검색"
                  emptyText="검색 결과가 없어요"
                />
                <p className="mt-1 tm-text-caption text-[var(--text-muted)]">
                  팀을 넣지 않고 참가 신청으로만 모아도 돼요. 대진은 2팀 이상일 때 만들 수 있어요.
                </p>
                <ul className="mt-2 flex flex-wrap gap-2">
                  {selectedTeams.map((team) => (
                    <li key={team.id} className="flex min-h-[44px] items-center gap-2 rounded-full border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-body-sm)] text-[var(--text-strong)]">
                      {team.label}
                      <button
                        type="button"
                        aria-label={`${team.label} 제거`}
                        onClick={() => setSelectedTeams((prev) => prev.filter((t) => t.id !== team.id))}
                        className="flex min-h-[44px] min-w-[44px] items-center justify-center"
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              </div>

              <LeagueTeamCapacityField value={maxTeams} onChange={setMaxTeams} minimumTeams={selectedTeams.length} disabled={locked} />

              <fieldset className="space-y-4 rounded-xl border border-[var(--border)] p-4">
                <legend className="px-1 text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">참가 신청</legend>
                <p className="tm-text-caption text-[var(--text-muted)]">
                  리그를 만든 뒤 리그 위의 &lsquo;접수 시작하기&rsquo;를 누르면 팀장이 신청할 수 있어요.
                </p>
                <div>
                  <label htmlFor="league-registration-deadline" className={labelClass}>신청 마감 (선택, 한국 시간)</label>
                  <input
                    id="league-registration-deadline"
                    type="datetime-local"
                    max="9999-12-31T23:59"
                    value={deadline}
                    onChange={(event) => setDeadline(event.target.value)}
                    aria-invalid={deadlineError ? true : undefined}
                    aria-describedby="league-registration-deadline-help"
                    className={inputClass}
                  />
                  <p id="league-registration-deadline-help" className="mt-1 tm-text-caption text-[var(--text-muted)]">
                    비우면 &lsquo;접수 마감하기&rsquo;를 누를 때까지 받아요.
                  </p>
                </div>
                <div>
                  <label htmlFor="league-entry-fee" className={labelClass}>팀당 참가비 (선택)</label>
                  <div className="flex items-center gap-2">
                    <input
                      id="league-entry-fee"
                      inputMode="numeric"
                      value={formatWithComma(entryFee)}
                      onChange={(event) => setEntryFee(onlyDigits(event.target.value))}
                      aria-invalid={feeError ? true : undefined}
                      aria-describedby="league-entry-fee-help"
                      className={inputClass}
                    />
                    <span className="shrink-0 text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">원</span>
                  </div>
                  <p id="league-entry-fee-help" className="mt-1 tm-text-caption text-[var(--text-muted)]">
                    0원이면 무료예요. 비우면 나중에 신청 관리에서 정해요.
                  </p>
                </div>
                {paid && (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label htmlFor="league-bank-name" className={labelClass}>은행명</label>
                      <input id="league-bank-name" value={bankName} onChange={(event) => setBankName(event.target.value)} maxLength={60} className={inputClass} />
                    </div>
                    <div>
                      <label htmlFor="league-bank-account" className={labelClass}>계좌번호</label>
                      <input id="league-bank-account" value={bankAccount} onChange={(event) => setBankAccount(event.target.value)} maxLength={60} className={inputClass} />
                    </div>
                    <div>
                      <label htmlFor="league-bank-holder" className={labelClass}>예금주</label>
                      <input id="league-bank-holder" value={bankHolder} onChange={(event) => setBankHolder(event.target.value)} maxLength={60} className={inputClass} />
                    </div>
                  </div>
                )}
              </fieldset>
            </>
          )}

          {step === 2 && (
            <>
              <LeagueRosterLimitField
                value={rosterLimit}
                onChange={(next) => setRosterLimit((current) => ({ ...current, ...next }))}
                disabled={locked}
              />

              <LeaguePlannedFixtureField
                value={plannedFixtureCount}
                teamCount={selectedTeams.length}
                onChange={setPlannedFixtureCount}
                disabled={locked}
              />

              {periodMinutes.length > 0 && (
                <fieldset className="space-y-2">
                  <legend className="mb-1 block tm-text-body-sm font-medium text-[var(--text-strong)]">경기 시간</legend>
                  <div className="flex gap-2">
                    {([2, 1] as const).map((count) => (
                      <button
                        key={count}
                        type="button"
                        aria-pressed={periodMinutes.length === count}
                        onClick={() => {
                          if (periodMinutes.length === count) return;
                          setPeriodMinutes(switchPeriodCount(periodMinutes, count));
                          setPeriodsDirty(true);
                        }}
                        className="min-h-[44px] rounded-xl border border-[var(--border-strong)] px-4 tm-text-body-sm font-medium text-[var(--text-strong)] aria-pressed:border-blue-500 aria-pressed:bg-[var(--tint-blue)] aria-pressed:text-[var(--blue700)]"
                      >
                        {count === 2 ? '전·후반' : '단판'}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    {periodMinutes.map((value, index) => (
                      <div key={periodNames[index]}>
                        <label htmlFor={`league-period-${index}`} className="mb-1 block tm-text-caption text-[var(--text-muted)]">{periodNames[index]} (분)</label>
                        <input
                          id={`league-period-${index}`}
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={240}
                          value={value}
                          onChange={(e) => {
                            setPeriodMinutes(periodMinutes.map((v, i) => (i === index ? e.target.value : v)));
                            setPeriodsDirty(true);
                          }}
                          className={inputClass}
                        />
                      </div>
                    ))}
                  </div>
                  <p className="tm-text-caption text-[var(--text-muted)]">종목 기본값을 채워 두었어요. 대진을 만들 때 이 시간이 기본으로 쓰여요.</p>
                </fieldset>
              )}

              {periodMinutes.length > 0 && (
                <MatchDeciderFields
                  value={decider}
                  onChange={setDecider}
                  isLeague
                  disabled={locked}
                  invalidFieldId={deciderIssue ? deciderFieldId(deciderIssue.field) : undefined}
                />
              )}

              <LeagueTeamFoulThresholdField
                value={teamFoulThreshold}
                onChange={setTeamFoulThreshold}
                disabled={locked}
              />
              <TeamFoulPublicSwitch checked={showTeamFouls} onChange={setShowTeamFouls} disabled={locked} />

              <div className="rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-3 text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
                순위 규칙: {formatTieBreakRule(LEAGUE_TIE_BREAK_ORDER)} (고정값 — 리그별 변경 미지원)
              </div>
            </>
          )}

          {step === CONFIRM_STEP && (
            <dl className="divide-y divide-[var(--border)] text-[length:var(--font-size-body-sm)]">
              {[
                ['리그 이름', title.trim()],
                ['종목', selectedSport?.name ?? '-'],
                ['지역', regionOptions.find((region) => region.id === regionId)?.name ?? '-'],
                ...(prefill !== undefined ? [['이전 시즌', prefill.previousTitle]] : []),
                ['기간', `${startsOn} ~ ${endsOn}`],
                ['성별', genderCategory === '' ? '-' : genderCategoryLabel(genderCategory)],
                ['직접 넣는 팀', selectedTeams.length === 0 ? '없음 — 참가 신청으로 모아요' : `${selectedTeams.length}팀 · ${selectedTeams.map((team) => team.label).join(', ')}`],
                ['참가팀 정원', maxTeams.trim() === '' ? '제한 없음' : `${maxTeams}팀`],
                ['신청 마감', deadlineIso === null ? '마감 없음 — 접수 마감하기로 닫아요' : formatTournamentDateTimeLong(deadlineIso)],
                ['참가비', feeValue === null ? '나중에 정해요' : formatEntryFee(feeValue)],
                ...(paid ? [['입금 계좌', `${bankName.trim()} ${bankAccount.trim()} (${bankHolder.trim()})`]] : []),
                ['팀 명단 인원', rosterLimit.unlimited ? '제한 없음' : `${rosterLimit.minPlayers}~${rosterLimit.maxPlayers}명`],
                ['총 경기 수', plannedFixtureCount.trim() === '' ? '정하지 않음' : `${plannedFixtureCount}경기`],
                ['경기 시간', periodMinutes.length === 0 ? '종목 기본값' : periodMinutes.map((value, index) => `${periodNames[index]} ${value}분`).join(' · ')],
                ...(periodMinutes.length > 0 ? [['무승부일 때', deciderSummaryText(deciderPayloadOf(decider, true), true)]] : []),
                ['팀 파울 기준', teamFoulThreshold.trim() === '' ? '기본 5개' : `${teamFoulThreshold.trim()}개`],
                ['관전 화면 팀 파울', showTeamFouls ? '보여줌' : '보여주지 않음'],
              ].map(([label, value]) => (
                <div key={label} className="flex flex-col gap-1 py-3 sm:flex-row sm:gap-4">
                  <dt className="shrink-0 text-[var(--text-muted)] sm:w-28">{label}</dt>
                  <dd className="min-w-0 break-words font-medium text-[var(--text-strong)]">{value}</dd>
                </div>
              ))}
            </dl>
          )}

          {periodSaveFailure && (
            <div role="alert" className="rounded-xl bg-[var(--red50)] px-3 py-2 text-[length:var(--font-size-caption)] text-[var(--red700)]">
              {periodSaveFailure.message}
              <Link
                href={`/admin/league-matches/${periodSaveFailure.leagueId}/rules`}
                className="ml-2 inline-flex min-h-[44px] items-center font-semibold underline focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
              >
                경기 규칙으로 이동
              </Link>
            </div>
          )}
          </div>
        </div>

        <aside
          aria-label="실시간 리그 미리보기 및 일정 시뮬레이터"
          className="space-y-4 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-5 lg:sticky lg:top-6"
        >
          <div className="border-b border-[var(--list-row-border)] pb-3">
            <p className="text-[length:var(--font-size-caption)] font-semibold text-[var(--blue700)]">
              실시간 리그 미리보기
            </p>
            <h3 className="mt-0.5 break-words text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">
              {title.trim() || '새 정규 리그 초안'}
            </h3>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <span className="inline-flex rounded-md border border-[var(--list-row-border)] bg-[var(--card-surface)] px-2 py-0.5 text-[length:var(--font-size-micro)] font-semibold text-[var(--text-body)]">
                {selectedSport?.name ?? '종목 미선택'}
              </span>
              <span className="inline-flex rounded-md border border-[var(--list-row-border)] bg-[var(--card-surface)] px-2 py-0.5 text-[length:var(--font-size-micro)] font-semibold text-[var(--text-body)]">
                {selectedRegionLabel ?? '지역 미선택'}
              </span>
              {genderCategory !== '' ? (
                <span className="inline-flex rounded-md bg-[var(--green50)] px-2 py-0.5 text-[length:var(--font-size-micro)] font-semibold text-[var(--green700)]">
                  {genderCategoryLabel(genderCategory)}
                </span>
              ) : null}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-3 space-y-2">
            <p className="text-[length:var(--font-size-caption)] font-bold text-[var(--text-strong)]">
              예상 일정 시뮬레이터
            </p>
            <div className="flex items-center justify-between text-[length:var(--font-size-caption)]">
              <span className="text-[var(--text-muted)]">기준 팀 수</span>
              <span className="font-bold tabular-nums text-[var(--text-strong)]">
                {simTeamCount > 0 ? `${simTeamCount}팀 규모` : '모집 정원 미입력'}
              </span>
            </div>
            <div className="flex items-center justify-between text-[length:var(--font-size-caption)]">
              <span className="text-[var(--text-muted)]">1회전 풀리그</span>
              <span className="font-semibold tabular-nums text-[var(--text-strong)]">
                {simTeamCount >= 2 ? `총 ${simMatchesOneLeg}경기 · ${simRoundsOneLeg}라운드` : '2팀 이상부터 산출'}
              </span>
            </div>
            <div className="flex items-center justify-between text-[length:var(--font-size-caption)]">
              <span className="text-[var(--text-muted)]">2회전 홈·어웨이</span>
              <span className="font-semibold tabular-nums text-[var(--text-strong)]">
                {simTeamCount >= 2 ? `총 ${simMatchesOneLeg * 2}경기 · ${simRoundsOneLeg * 2}라운드` : '2팀 이상부터 산출'}
              </span>
            </div>
            {plannedFixtureCount.trim() !== '' ? (
              <p className="border-t border-[var(--border)] pt-1.5 text-[length:var(--font-size-micro)] font-medium text-[var(--blue700)]">
                종료 기준 지정: {plannedFixtureCount.trim()}경기 완료 시 종료
              </p>
            ) : null}
          </div>

          <div className="space-y-2 text-[length:var(--font-size-caption)]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">운영 기간</span>
              <span className="font-medium tabular-nums text-[var(--text-body)]">
                {startsOn && endsOn ? `${startsOn} ~ ${endsOn}` : '미입력'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">사전 등록팀</span>
              <span className="font-medium tabular-nums text-[var(--text-body)]">
                {selectedTeams.length > 0 ? `직접 추가 ${selectedTeams.length}팀` : '모집으로만 진행'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">팀별 파울·시간</span>
              <span className="font-medium tabular-nums text-[var(--text-body)]">
                {`${teamFoulThreshold.trim() || '5'}개 기준 · ${periodMinutes.length > 0 ? periodMinutes.map((v, i) => `${periodNames[i]} ${v}분`).join(' / ') : '종목 기본'}`}
              </span>
            </div>
          </div>

          <div className="border-t border-[var(--border)] pt-3">
            <p className="mb-2 text-[length:var(--font-size-micro)] font-semibold text-[var(--text-muted)]">개설 준비 점검</p>
            <ul className="space-y-1.5 text-[length:var(--font-size-caption)]" role="list">
              {LEAGUE_CREATE_STEPS.map((item, idx) => {
                const ready = idx < CONFIRM_STEP ? stepHint(idx) === null : canReach(CONFIRM_STEP);
                const current = step === idx;
                return (
                  <li key={item.title} className="flex items-center justify-between gap-2">
                    <span className={current ? 'font-bold text-[var(--blue700)]' : 'text-[var(--text-body)]'}>
                      {idx + 1}. {item.title}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[length:var(--font-size-micro)] font-semibold ${
                        ready
                          ? 'bg-[var(--green50)] text-[var(--green700)]'
                          : current
                            ? 'bg-[var(--tint-blue)] text-[var(--blue700)]'
                            : 'border border-[var(--list-row-border)] bg-[var(--card-surface)] text-[var(--text-muted)]'
                      }`}
                    >
                      {ready ? '준비됨' : current ? '작성 중' : '대기'}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        </aside>
      </div>

      <div
        className={
          embedded
            ? 'mt-6 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-5 py-4'
            : 'fixed inset-x-0 bottom-0 z-30 border-t border-[var(--list-row-border)] bg-[var(--card-surface)]/95 px-4 py-3 backdrop-blur lg:pl-[var(--admin-sidebar-width,0px)]'
        }
      >
        <div className="mx-auto flex max-w-6xl flex-col gap-2">
          {currentHint && (
            <p id="league-step-hint" className="text-center text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{currentHint}</p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            {step === 0 ? (
              <AdminLinkButton href="/admin/league-matches" variant="secondary">취소</AdminLinkButton>
            ) : (
              <AdminButton type="button" variant="secondary" onClick={() => goToStep(step - 1)} disabled={locked}>
                <ArrowLeft size={16} aria-hidden="true" />
                이전
              </AdminButton>
            )}
            {step < CONFIRM_STEP ? (
              <AdminButton
                key="league-wizard-next"
                type="button"
                variant="primary"
                onClick={() => goToStep(step + 1)}
                disabled={locked || currentHint !== null}
                aria-describedby={currentHint ? 'league-step-hint' : undefined}
              >
                다음
                <ArrowRight size={16} aria-hidden="true" />
              </AdminButton>
            ) : (
              <AdminButton
                key="league-wizard-submit"
                type="button"
                variant="primary"
                onClick={submit}
                disabled={locked || createLeague.isPending || !canReach(CONFIRM_STEP)}
              >
                <Check size={16} aria-hidden="true" />
                {submitting ? '만드는 중…' : '리그 만들기'}
              </AdminButton>
            )}
          </div>
        </div>
      </div>

      {!hasShellToast && <AdminToasts toasts={toasts} />}
    </div>
  );
}
