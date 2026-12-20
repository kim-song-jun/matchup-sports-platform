'use client';

import { useState } from 'react';
import type { V1PlaceView } from '@/types/api';
import { AdminButton, AdminDialog } from '@/components/admin';
import {
  type LeagueTemplateLegs,
  type V1ApplyLeagueTemplateExtendedPayload,
  type V1PreviewLeagueTemplateExtendedPayload,
} from '@/hooks/use-league-fixture-mutations';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { toKstDateString } from '@/lib/kst-calendar';
import { describeDateSelection } from '@/lib/league-fixture-calendar';
import { expandWeeklyFixtureDates, WEEKDAY_OPTIONS } from '@/lib/league-fixture-dates';
import { plannedGameCount } from '@/lib/league-round-robin-plan';
import { LeagueFixtureDatePicker } from './league-fixture-date-picker';
import { LeagueTemplatePreview } from './league-template-preview';
import {
  DEFAULT_LEAGUE_PLACE_CHOICE,
  isLeaguePlaceChoiceIncomplete,
  LeagueFixturePlaceField,
  leaguePlacePayload,
  type LeaguePlaceChoice,
} from './league-fixture-place-field';
import { PLACE_NAME_MAX_LENGTH } from '@/lib/place';
import { CompetitionTemplateCard } from '@/shared/ui/competition-template-card';

const TEAM_COUNT_MIN = 2;
const TEAM_COUNT_MAX = 20;
const GAMES_PER_DAY_MAX = 50;

const calcRoundRobinRounds = (teamCount: number, legs: LeagueTemplateLegs): number =>
  teamCount < 2 ? 0 : ((teamCount % 2 === 0 ? teamCount : teamCount + 1) - 1) * legs;

const LEG_OPTIONS: ReadonlyArray<{
  legs: LeagueTemplateLegs;
  graphic: 'league-single' | 'league-double' | 'league';
  title: string;
  description: string;
}> = [
  { legs: 1, graphic: 'league-single', title: '단일 리그', description: '모든 팀이 서로 한 번씩 경기해요.' },
  { legs: 2, graphic: 'league-double', title: '홈·원정 리그', description: '모든 팀이 서로 홈과 원정으로 두 번 경기해요.' },
  { legs: 3, graphic: 'league', title: '3회전 리그', description: '모든 팀이 서로 세 번씩 경기해요.' },
  { legs: 4, graphic: 'league', title: '4회전 리그', description: '모든 팀이 서로 네 번씩 경기해요.' },
];

/** 빈 칸 = null, 숫자가 아니면 NaN — 범위 검사는 부르는 쪽이 한다. */
const parseOptionalCount = (text: string): number | null => (text.trim() === '' ? null : /^\d{1,3}$/.test(text.trim()) ? Number(text.trim()) : Number.NaN);
const inRange = (value: number | null, min: number, max: number) => value === null || (value >= min && value <= max);

const inputClass =
  'h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] focus:border-[var(--blue500)] focus:outline-none focus:ring-2 focus:ring-blue-500/20';

export interface LeagueTemplateDialogProps {
  leagueId: string;
  /** 리그 시작일(ISO) — 요일로 채울 때 기준일. */
  leagueStartsOn: string;
  initialTeamCount: number;
  /** 리그 기본 장소. 비워 두면 새 경기가 이 장소를 이어받는다. */
  defaultPlace: V1PlaceView | null;
  /** 참가팀이 과거에 쓴 장소(추천 칩). 없으면 빈 배열. */
  recentVenues: readonly V1PlaceView[];
  /** 리그 피리어드 설정의 경기 시간(분) — 하루 경기 수를 넣었을 때 경기 시간 칸을 미리 채운다. */
  defaultGameMinutes?: number | null;
  /** 리그 설정의 목표 경기 수 — 생성 경기 수 칸을 미리 채운다. */
  plannedFixtureCount?: number | null;
  /** 자리에 미리 배정할 수 있는 확정 팀 목록. */
  availableTeams?: ReadonlyArray<{ registrationId: string; name: string }>;
  /** 경기가 이미 있는 리그를 새 템플릿으로 바꾸는 중인가. */
  replaceExisting: boolean;
  isSubmitting: boolean;
  onSubmit: (payload: V1ApplyLeagueTemplateExtendedPayload) => Promise<unknown>;
  onClose: () => void;
}

export function LeagueTemplateDialog({
  leagueId,
  leagueStartsOn,
  initialTeamCount,
  defaultPlace,
  recentVenues,
  defaultGameMinutes = null,
  plannedFixtureCount = null,
  availableTeams = [],
  replaceExisting,
  isSubmitting,
  onSubmit,
  onClose,
}: LeagueTemplateDialogProps) {
  const [confirmation, setConfirmation] = useState('');
  const replacementReady = !replaceExisting || confirmation.trim() === '재생성';
  const [teamCountText, setTeamCountText] = useState(String(initialTeamCount));
  const [legsText, setLegsText] = useState('1');
  const legs = Number(legsText);
  const legsValid = /^\d+$/.test(legsText) && legs >= 1 && legs <= 300;
  const [fixtureCountInput, setFixtureCountInput] = useState<string | null>(null);
  const [scheduleOptional, setScheduleOptional] = useState(false);
  const [seatAssignments, setSeatAssignments] = useState<string[]>([]);
  const [dayOfWeek, setDayOfWeek] = useState<number | ''>('');
  const [time, setTime] = useState('19:00');
  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [gamesPerDayText, setGamesPerDayText] = useState('');
  // null = 아직 안 건드림 — 리그 설정 시간을 보여 준다.
  const [durationInput, setDurationInput] = useState<string | null>(null);
  const [breakText, setBreakText] = useState('');
  const [placeChoice, setPlaceChoice] = useState<LeaguePlaceChoice>(DEFAULT_LEAGUE_PLACE_CHOICE);
  const [error, setError] = useState<string | null>(null);

  const trimmedTeamCount = teamCountText.trim();
  const teamCount = /^\d{1,2}$/.test(trimmedTeamCount) ? Number(trimmedTeamCount) : null;
  const teamCountInRange = teamCount !== null && teamCount >= TEAM_COUNT_MIN && teamCount <= TEAM_COUNT_MAX;
  const rounds = teamCountInRange && legsValid ? calcRoundRobinRounds(teamCount, legs) : 0;
  const totalGames = teamCountInRange ? plannedGameCount(teamCount, rounds) : 0;
  const defaultFixtureCountText = plannedFixtureCount != null && plannedFixtureCount > 0 ? String(plannedFixtureCount) : '';
  const fixtureCountText = fixtureCountInput ?? defaultFixtureCountText;
  const fixtureCount = parseOptionalCount(fixtureCountText);
  const fixtureCountValid =
    fixtureCount === null ||
    (Number.isInteger(fixtureCount) && fixtureCount >= 1 && (!teamCountInRange || fixtureCount <= totalGames));
  const effectiveTotalGames = fixtureCount !== null && fixtureCountValid ? fixtureCount : totalGames;
  const gamesPerDay = parseOptionalCount(gamesPerDayText);
  const gamesPerDayValid = gamesPerDay !== null && Number.isInteger(gamesPerDay) && gamesPerDay >= 1 && gamesPerDay <= GAMES_PER_DAY_MAX;
  const durationText = durationInput ?? (defaultGameMinutes === null ? '' : String(defaultGameMinutes));
  const gamesPerRound = teamCountInRange ? Math.max(1, Math.floor(teamCount / 2)) : 1;
  // 하루 경기 수가 없으면 하루에 한 라운드 — 필요한 날짜 수가 곧 라운드 수(생성 경기 수 지정 시 올림)다.
  const requiredDays = gamesPerDayValid
    ? Math.ceil(effectiveTotalGames / gamesPerDay)
    : Math.ceil(effectiveTotalGames / gamesPerRound);
  const durationMinutes = parseOptionalCount(durationText);
  const breakMinutes = parseOptionalCount(breakText);
  const timingInRange = inRange(durationMinutes, 5, 240) && inRange(breakMinutes, 0, 120);
  const previewTime = scheduleOptional ? (time.trim() || '19:00') : time.trim();
  // The timetable only exists once a daily game count is given; until then a round is one start time.
  const previewRequest: V1PreviewLeagueTemplateExtendedPayload | null =
    teamCountInRange && legsValid && fixtureCountValid && effectiveTotalGames <= 300 && gamesPerDayValid && timingInRange && previewTime !== ''
      ? {
          teamCount,
          legs,
          time: previewTime,
          gamesPerDay,
          ...(durationMinutes === null ? {} : { gameDurationMinutes: durationMinutes }),
          ...(breakMinutes === null ? {} : { breakMinutes }),
          ...(fixtureCount !== null && fixtureCountValid ? { fixtureCount } : {}),
        }
      : null;
  const hasStartsOn = !Number.isNaN(new Date(leagueStartsOn).getTime());
  const activeSeats = Array.from(
    { length: teamCountInRange ? teamCount : 0 },
    (_, index) => seatAssignments[index] ?? '',
  );

  const fillByWeekday =
    hasStartsOn && dayOfWeek !== '' && time.trim() !== '' && rounds > 0 && effectiveTotalGames <= 300
      ? () =>
          setSelectedDates(
            expandWeeklyFixtureDates({ startsOn: leagueStartsOn, dayOfWeek, time, weeksCount: requiredDays, now: new Date() }),
          )
      : null;

  const submit = async () => {
    if (isSubmitting || !replacementReady) return;
    setError(null);
    if (teamCount === null || !teamCountInRange) {
      setError(`팀 수는 ${TEAM_COUNT_MIN}팀에서 ${TEAM_COUNT_MAX}팀 사이로 입력해 주세요.`);
      return;
    }
    if (!legsValid) {
      setError('회전 수는 1~300 사이의 정수로 입력해 주세요.');
      return;
    }
    if (effectiveTotalGames > 300) {
      setError('한 번에 최대 300경기를 만들 수 있어요. 회전 수를 줄이거나 생성 경기 수를 지정해 주세요.');
      return;
    }
    if (fixtureCountText.trim() !== '' && !fixtureCountValid) {
      setError(`생성 경기 수는 1~${totalGames} 사이로 입력해 주세요.`);
      return;
    }
    if (!scheduleOptional && time.trim() === '') {
      setError('시작 시각을 입력해 주세요.');
      return;
    }
    if (gamesPerDayText.trim() !== '' && !gamesPerDayValid) {
      setError(`하루 경기 수는 1~${GAMES_PER_DAY_MAX} 사이로 입력해 주세요.`);
      return;
    }
    if (gamesPerDayValid && !timingInRange) {
      setError('경기 시간은 5~240분, 휴식은 0~120분 사이로 입력해 주세요.');
      return;
    }
    if (!scheduleOptional && describeDateSelection(selectedDates.length, requiredDays).state === 'short') {
      setError(`경기 날짜가 ${requiredDays}일 필요해요. ${selectedDates.length}일 골랐어요.`);
      return;
    }
    if (isLeaguePlaceChoiceIncomplete(placeChoice)) {
      setError('다른 장소를 골라 주세요.');
      return;
    }
    const hasAnySeatAssigned = activeSeats.some((id) => id !== '');
    try {
      await onSubmit({
        teamCount,
        legs,
        ...(scheduleOptional ? {} : { schedule: { dates: selectedDates, time: time.trim() } }),
        ...(fixtureCount !== null ? { fixtureCount } : {}),
        ...(hasAnySeatAssigned
          ? { registrationIds: activeSeats.map((id) => (id === '' ? null : id)) }
          : {}),
        ...(gamesPerDayValid
          ? {
              gamesPerDay,
              ...(durationMinutes === null ? {} : { gameDurationMinutes: durationMinutes }),
              ...(breakMinutes === null ? {} : { breakMinutes }),
            }
          : {}),
        ...leaguePlacePayload(placeChoice),
        ...(replaceExisting ? { replaceExisting: true } : {}),
      });
      onClose();
    } catch (err) {
      setError(extractOperatorErrorMessage(err, '빈 경기를 만들지 못했어요.'));
    }
  };

  return (
    <AdminDialog
      open
      title={replaceExisting ? '템플릿으로 다시 만들기' : '템플릿으로 빈 경기 만들기'}
      size="xl"
      className="sm:max-w-6xl"
      pending={isSubmitting}
      closeLabel="닫기"
      onClose={onClose}
      footer={
        <>
          <AdminButton type="button" variant="secondary" size="sm" onClick={onClose} disabled={isSubmitting}>
            취소
          </AdminButton>
          <AdminButton
            type="button"
            variant="primary"
            size="sm"
            onClick={() => void submit()}
            disabled={isSubmitting || !replacementReady}
          >
            {replaceExisting ? '다시 만들기' : '빈 경기 만들기'}
          </AdminButton>
        </>
      }
    >
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_420px] lg:items-start lg:gap-6">
        <div className="min-w-0">
        <p className="mb-4 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
          팀 없이 경기 틀과 일정을 먼저 만들어요. 팀은 일정에서 넣어요.
          자리에 팀을 모두 넣기 전에는 공개 화면에 경기가 나오지 않아요.
        </p>
        {replaceExisting ? (
          <div className="mb-4">
            <p className="tm-on-tint mb-4 rounded-xl bg-[var(--tint-orange)] px-3 py-2 text-[length:var(--font-size-caption)] text-[var(--orange700)]">
              기존 경기는 목록에서 빠지고 새 일정으로 바뀌어요. 이미 시작했거나 결과가 있는 경기가 있으면 만들 수 없어요.
            </p>
            <label className="tm-text-label flex flex-col gap-2">
              계속하려면 ‘재생성’을 입력해 주세요.
              <input className="tm-input" autoComplete="off" disabled={isSubmitting}
                value={confirmation} onChange={event => setConfirmation(event.target.value)} />
            </label>
          </div>
        ) : null}

        <div className="mb-4 grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="league-template-team-count" className="mb-1 block text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">팀 수</label>
            <input
              id="league-template-team-count"
              type="text"
              inputMode="numeric"
              maxLength={2}
              value={teamCountText}
              onChange={(event) => setTeamCountText(event.target.value)}
              className={`${inputClass} w-full`}
            />
          </div>
          <div>
            <label htmlFor="league-template-fixture-count" className="mb-1 block text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">생성 경기 수 (선택)</label>
            <input
              id="league-template-fixture-count"
              type="text"
              inputMode="numeric"
              maxLength={3}
              value={fixtureCountText}
              onChange={(event) => setFixtureCountInput(event.target.value)}
              placeholder={teamCountInRange ? `비우면 전체 ${totalGames}경기` : '비우면 전체 경기'}
              className={`${inputClass} w-full`}
            />
          </div>
        </div>
        <fieldset className="mb-4 min-w-0">
          <legend className="mb-2 text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">경기 방식</legend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {LEG_OPTIONS.map((option) => {
              const optionRounds = teamCountInRange ? calcRoundRobinRounds(teamCount, option.legs) : 0;
              return (
                <CompetitionTemplateCard
                  key={option.legs}
                  mode="radio"
                  name="league-template-legs"
                  value={String(option.legs)}
                  checked={legs === option.legs}
                  onChange={() => setLegsText(String(option.legs))}
                  graphic={option.graphic}
                  title={option.title}
                  description={option.description}
                  meta={teamCountInRange ? `${optionRounds}라운드 · ${plannedGameCount(teamCount, optionRounds)}경기` : '팀 수 2~20팀'}
                />
              );
            })}
          </div>
          <label htmlFor="league-template-legs-input" className="mt-3 block tm-text-body-sm">회전 수 직접 입력 (1~300)</label>
          <input id="league-template-legs-input" type="text" inputMode="numeric" maxLength={3}
            value={legsText} onChange={(event) => setLegsText(event.target.value)} className={inputClass} />
        </fieldset>
        {teamCountInRange && legsValid ? (
          <p className="mb-4 text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">
            {`${rounds}라운드 · ${effectiveTotalGames}경기를 만들어요`}
            {gamesPerDayValid ? ` · 하루 ${gamesPerDay}경기씩 ${requiredDays}일` : ''}
          </p>
        ) : null}

        {teamCountInRange && availableTeams.length > 0 ? (
          <section aria-label="팀 사전 배정" className="mb-4 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-4">
            <p className="mb-1 text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">자리별 팀 사전 배정 (선택)</p>
            <p className="mb-3 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
              이미 참가가 확정된 팀은 자리에 먼저 넣거나, 빈 자리로 두고 나중에 배정할 수 있어요.
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {activeSeats.map((selectedRegistrationId, index) => (
                <div key={index} className="flex items-center gap-2">
                  <label
                    htmlFor={`league-template-seat-${index + 1}`}
                    className="w-16 shrink-0 text-[length:var(--font-size-caption)] font-medium text-[var(--text-muted)]"
                  >
                    {`${index + 1}번 자리`}
                  </label>
                  <select
                    id={`league-template-seat-${index + 1}`}
                    aria-label={`${index + 1}번 자리 팀`}
                    value={selectedRegistrationId}
                    onChange={(event) => {
                      const nextValue = event.target.value;
                      setSeatAssignments((current) => {
                        const next = Array.from({ length: teamCount }, (_, seatIdx) => current[seatIdx] ?? '');
                        next[index] = nextValue;
                        return next;
                      });
                    }}
                    className={`${inputClass} min-w-0 flex-1`}
                  >
                    <option value="">빈 자리로 두기</option>
                    {availableTeams.map((team) => {
                      const takenElsewhere = activeSeats.some(
                        (otherId, otherIdx) => otherIdx !== index && otherId === team.registrationId,
                      );
                      return (
                        <option key={team.registrationId} value={team.registrationId} disabled={takenElsewhere}>
                          {team.name}
                        </option>
                      );
                    })}
                  </select>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <div className="mb-4 grid grid-cols-1 items-start gap-3">
          <div>
            <label htmlFor="league-template-games-per-day" className="mb-1 block text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">하루 경기 수</label>
            <input
              id="league-template-games-per-day"
              type="text"
              inputMode="numeric"
              maxLength={2}
              value={gamesPerDayText}
              onChange={(event) => setGamesPerDayText(event.target.value)}
              placeholder={teamCountInRange ? `비우면 하루 한 라운드(${plannedGameCount(teamCount, 1)}경기)` : '비우면 하루 한 라운드'}
              aria-describedby="league-template-games-per-day-hint"
              className={`${inputClass} w-full`}
            />
            <p id="league-template-games-per-day-hint" className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
              {gamesPerDayValid
                ? '그날 경기는 시작 시각부터 한 구장에서 경기 시간 + 휴식 간격으로 이어져요. 한 팀이 하루에 두 경기 이상 할 수 있어요.'
                : '비우면 하루에 한 라운드를 같은 시각에 시작해요.'}
            </p>
          </div>
          {gamesPerDayValid ? (
            <div className="grid grid-cols-2 items-start gap-3">
              <div>
                <label htmlFor="league-template-duration" className="mb-1 block text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">경기 시간(분)</label>
                <input
                  id="league-template-duration"
                  type="text"
                  inputMode="numeric"
                  maxLength={3}
                  value={durationText}
                  onChange={(event) => setDurationInput(event.target.value)}
                  placeholder="리그 설정 시간"
                  className={`${inputClass} w-full`}
                />
              </div>
              <div>
                <label htmlFor="league-template-break" className="mb-1 block text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">휴식(분)</label>
                <input
                  id="league-template-break"
                  type="text"
                  inputMode="numeric"
                  maxLength={3}
                  value={breakText}
                  onChange={(event) => setBreakText(event.target.value)}
                  placeholder="0"
                  className={`${inputClass} w-full`}
                />
              </div>
            </div>
          ) : null}
        </div>

        <div className="mb-4 grid">
          <LeagueFixturePlaceField
            maxLength={PLACE_NAME_MAX_LENGTH.leagueFixture}
            legend="장소"
            customLabel="다른 장소 사용"
            defaultPlace={defaultPlace}
            recentVenues={recentVenues}
            choice={placeChoice}
            onChange={setPlaceChoice}
            disabled={isSubmitting}
          />
        </div>

        <section aria-label="경기 날짜" className="rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">경기 날짜</p>
            <label className="flex min-h-[36px] cursor-pointer items-center gap-2 text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">
              <input
                type="checkbox"
                checked={scheduleOptional}
                onChange={(event) => setScheduleOptional(event.target.checked)}
              />
              날짜·시간 미정으로 먼저 만들기
            </label>
          </div>
          {scheduleOptional ? (
            <p className="rounded-xl bg-[var(--tint-blue)] px-3 py-2 text-[length:var(--font-size-caption)] text-[var(--blue700)]">
              날짜·시간 미정 대진을 먼저 만들고 나중에 시간표에서 한 번에 배정해요
            </p>
          ) : (
            <>
              <div className="mb-4 grid grid-cols-2 items-start gap-3">
                <div>
                  <label htmlFor="league-template-weekday" className="mb-1 block text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">요일</label>
                  <select
                    id="league-template-weekday"
                    value={dayOfWeek}
                    onChange={(event) => setDayOfWeek(event.target.value === '' ? '' : Number(event.target.value))}
                    className={`${inputClass} w-full`}
                  >
                    <option value="">요일 고르기</option>
                    {WEEKDAY_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="league-template-time" className="mb-1 block text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">시작 시각</label>
                  <input
                    id="league-template-time"
                    type="time"
                    value={time}
                    onChange={(event) => setTime(event.target.value)}
                    className={`${inputClass} w-full`}
                  />
                </div>
              </div>
              <LeagueFixtureDatePicker
                selectedDates={selectedDates}
                onChange={setSelectedDates}
                requiredCount={requiredDays}
                today={toKstDateString(new Date())}
                onFillByWeekday={fillByWeekday}
                fillDisabledReason={hasStartsOn ? '팀 수·요일·시각을 고르면 한 번에 채울 수 있어요.' : '리그 시작일이 없어 요일로 채울 수 없어요.'}
              />
            </>
          )}
        </section>

        {error !== null ? (
          <p role="alert" className="mt-4 text-[length:var(--font-size-body-sm)] text-[var(--red700)]">{error}</p>
        ) : null}
        </div>

        <aside className="mt-4 lg:sticky lg:top-0 lg:mt-0">
          <LeagueTemplatePreview
            leagueId={leagueId}
            request={previewRequest}
            selectedDates={scheduleOptional ? undefined : selectedDates}
            scheduleOptional={scheduleOptional}
          />
          {previewRequest === null ? (
            <div className="hidden rounded-2xl border border-dashed border-[var(--border)] bg-[var(--card-surface)] p-5 lg:block">
              <p className="text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">
                {scheduleOptional ? '날짜·시간 미정 안내' : '시간표 확인 안내'}
              </p>
              <p className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                {scheduleOptional
                  ? '날짜·시간 미정 대진을 먼저 만들고 나중에 시간표에서 한 번에 배정해요'
                  : '하루 경기 수와 시작 시각을 입력하면 날짜별 시간표와 연속 출전 여부를 오른쪽에 바로 보여 드려요.'}
              </p>
            </div>
          ) : null}
        </aside>
      </div>
    </AdminDialog>
  );
}
