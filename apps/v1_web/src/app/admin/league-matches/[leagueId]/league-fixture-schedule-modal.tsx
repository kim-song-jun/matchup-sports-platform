'use client';
import { RegisteredFixtureTimePicker } from '@/components/admin/bracket-canvas/fixture-time-picker';
import { CompetitionFieldPicker } from '@/components/admin/competition-field-picker';
import { PeriodOverrideField, useMatchPeriodOverride } from '@/components/admin/period-override-field';

import { ArrowLeftRight } from 'lucide-react';
import { useId, useState } from 'react';
import { AdminButton } from '@/components/admin';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useModalA11y } from '@/components/v1-ui/use-modal-a11y';
import {
  useV1SwapLeagueFixtureSides,
  type V1UpdateLeagueFixtureExtendedPayload,
} from '@/hooks/use-league-fixture-mutations';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import type { V1LeagueFixture } from '@/types/league-match';
import type { V1PlaceView } from '@/types/api';
import { isoToKstDatetimeLocal, kstDatetimeLocalToIso } from '@/lib/kst-calendar';
import { isUnsetPlace, placeFromView, placeToView, toLeaguePlacePayload, PLACE_NAME_MAX_LENGTH } from '@/lib/place';
import { isSamePlace } from '@/lib/same-place';
import {
  isLeaguePlaceChoiceIncomplete,
  LeagueFixturePlaceField,
  type LeaguePlaceChoice,
} from './league-fixture-place-field';

/** 서버 PATCH 본문 — 바뀐 필드만 담는다. */
export type LeagueFixtureSchedulePatch = V1UpdateLeagueFixtureExtendedPayload;

function fixtureCurrentPlace(fixture: V1LeagueFixture): V1PlaceView {
  return (
    fixture.place ?? {
      name: fixture.placeName,
      address: fixture.placeAddress ?? null,
      latitude: null,
      longitude: null,
      provider: null,
      providerPlaceId: null,
    }
  );
}

function placeChoiceKey(choice: LeaguePlaceChoice): string {
  return choice.mode === 'default' ? 'default' : JSON.stringify(toLeaguePlacePayload(choice.place));
}

const fieldClass =
  'h-[44px] w-full rounded-xl border border-[var(--border-strong)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] focus:border-[var(--blue500)] focus:outline-none focus:ring-2 focus:ring-blue-500/20';

/**
 * 한 경기 수정 — 홈·원정 팀, 경기 이름, 일시, 장소. 대진 표는 읽기만 하고, 고치는 일은 행의 ⋯ 에서
 * 이 모달로 한다 — 표 안 입력칸이 열 폭을 먹고 탭만 지나가도 저장이 나가던 자리를 한 번의 명시적
 * 저장으로 바꾼 것이다. 값이 그대로면 저장 버튼이 눌리지 않아 불필요한 쓰기가 나가지 않는다.
 * 팀은 시작 전·결과 없는 경기만 바꿀 수 있고, 자리 방식 경기는 일정 보드의 자리에서 바꾼다(`teamLockedReason`).
 * 경기 방식(단판·전후반)은 이 경기에만 저장한다 — 리그 기본 설정은 규칙 화면에서만 바뀐다.
 */
export function LeagueFixtureScheduleModal({
  leagueId,
  scheduleFixtures = [],
  fixture,
  defaultPlace,
  recentVenues,
  matchupLabel,
  teams,
  teamLockedReason,
  isSubmitting,
  onSubmit,
  onSwapped,
  onPeriodsSaved,
  onClose,
}: {
  leagueId: string;
  scheduleFixtures?: readonly V1LeagueFixture[];
  fixture: V1LeagueFixture;
  defaultPlace: V1PlaceView | null;
  recentVenues?: ReadonlyArray<V1PlaceView>;
  matchupLabel: string;
  /** 리그 참가 확정 팀 — 홈·원정 선택지. */
  teams: ReadonlyArray<{ teamId: string; name: string }>;
  /** 팀을 못 바꾸는 이유. null 이면 바꿀 수 있다. */
  teamLockedReason: string | null;
  isSubmitting: boolean;
  onSubmit: (patch: LeagueFixtureSchedulePatch) => Promise<unknown>;
  /** 홈·원정 맞바꾸기 성공 시 알린다. */
  onSwapped?: () => void;
  /** 경기 방식만 저장했을 때 알린다 — 경기 정보도 저장했으면 onSubmit 쪽 알림 하나로 끝낸다. */
  onPeriodsSaved: () => void;
  onClose: () => void;
}) {
  const { confirm, ConfirmModal } = useConfirm();
  const startsAtId = useId();
  const titleId = useId();
  const homeId = useId();
  const awayId = useId();
  const initialStartsAt = isoToKstDatetimeLocal(fixture.startAt);
  const currentPlace = fixtureCurrentPlace(fixture);
  // 리그 기본 장소와 다른 경기는 "다른 장소" 로 열어 지금 장소를 그대로 보여 준다. 기본 장소가 없을 때 서버가 넣은
  // '장소 미정'은 기본 장소를 따른 결과라 "기본 장소 사용"으로 연다 — 아니면 저장할 때마다 '장소 미정'이 직접 고른 장소로 굳는다.
  const initialChoice: LeaguePlaceChoice =
    (defaultPlace !== null && isSamePlace(currentPlace, defaultPlace)) || (defaultPlace === null && isUnsetPlace(currentPlace))
      ? { mode: 'default', place: null }
      : { mode: 'custom', place: placeFromView(currentPlace) };
  const [startsAtLocal, setStartsAtLocal] = useState(initialStartsAt);
  const [placeChoice, setPlaceChoice] = useState<LeaguePlaceChoice>(initialChoice);
  const [fieldId, setFieldId] = useState(fixture.fieldId ?? '');
  const [title, setTitle] = useState(fixture.title);
  const [baselineHome, setBaselineHome] = useState(fixture.homeTeamId ?? '');
  const [baselineAway, setBaselineAway] = useState(fixture.awayTeamId ?? '');
  const [homeTeamId, setHomeTeamId] = useState(fixture.homeTeamId ?? '');
  const [awayTeamId, setAwayTeamId] = useState(fixture.awayTeamId ?? '');
  const [swapStatus, setSwapStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const periods = useMatchPeriodOverride(leagueId, fixture.teamMatchId, '리그 기본값');
  const swapSides = useV1SwapLeagueFixtureSides(leagueId);
  const saving = isSubmitting || periods.pending || swapSides.isPending;
  const startedOrHasResult =
    (fixture.gameState !== null && fixture.gameState !== undefined && fixture.gameState !== 'SCHEDULED') ||
    fixture.resultStage === 'official' ||
    fixture.resultStage === 'voided' ||
    fixture.game?.latestRevision != null;
  const canSwapSides = fixture.status !== 'cancelled' && !startedOrHasResult;
  // 제출 중 ESC·배경 클릭으로 닫히면 요청은 날아가는데 화면은 사라져 저장 여부를 알 수 없다.
  const { dialogRef, onBackdropClick } = useModalA11y<HTMLElement, HTMLDivElement>({
    open: true,
    onClose,
    pending: saving,
  });

  const changed = {
    field: fieldId !== (fixture.fieldId ?? ''),
    startAt: startsAtLocal !== initialStartsAt,
    place: placeChoiceKey(placeChoice) !== placeChoiceKey(initialChoice),
    title: title.trim() !== fixture.title,
    home: homeTeamId !== baselineHome,
    away: awayTeamId !== baselineAway,
  };
  const fixtureDirty = Object.values(changed).some(Boolean);
  const dirty = fixtureDirty || periods.payload !== null;

  const handleSwapSides = async () => {
    if (saving || !canSwapSides) return;
    setError(null);
    setSwapStatus(null);
    try {
      await swapSides.mutateAsync({ teamMatchId: fixture.teamMatchId });
      const nextHome = awayTeamId;
      const nextAway = homeTeamId;
      const nextBaselineHome = baselineAway;
      const nextBaselineAway = baselineHome;
      setHomeTeamId(nextHome);
      setAwayTeamId(nextAway);
      setBaselineHome(nextBaselineHome);
      setBaselineAway(nextBaselineAway);
      onSwapped?.();
      setSwapStatus('홈과 원정을 바꿨어요.');
    } catch (err) {
      setError(extractOperatorErrorMessage(err, '홈과 원정을 바꾸지 못했어요.'));
    }
  };

  const submit = async () => {
    if (saving || !dirty) return;
    setError(null);
    if (periods.payload && periods.error) {
      setError(periods.error);
      return;
    }
    const patch: LeagueFixtureSchedulePatch = {};
    if (changed.title) {
      if (title.trim() === '') {
        setError('경기 이름을 입력해 주세요.');
        return;
      }
      patch.title = title.trim();
    }
    if (changed.home || changed.away) {
      if (homeTeamId !== '' && homeTeamId === awayTeamId) {
        setError('같은 팀끼리 경기를 만들 수 없어요.');
        return;
      }
      if (changed.home) patch.homeTeamId = homeTeamId === '' ? null : homeTeamId;
      if (changed.away) patch.awayTeamId = awayTeamId === '' ? null : awayTeamId;
    }
    if (changed.startAt) {
      const startsAt = kstDatetimeLocalToIso(startsAtLocal);
      if (startsAt === null) {
        setError('경기 시작 일시를 입력해 주세요.');
        return;
      }
      patch.startsAt = startsAt;
    }
    if (changed.field) patch.fieldId = fieldId || null;
    if (changed.place && !fieldId) {
      if (isLeaguePlaceChoiceIncomplete(placeChoice)) {
        setError('다른 장소를 골라 주세요.');
        return;
      }
      // 수정에서 placeName 이 없으면 "변경 없음" 이다. 기본 장소로 되돌리려면 빈 문자열을 보내야 서버가 리셋한다.
      Object.assign(patch, placeChoice.mode === 'custom' ? toLeaguePlacePayload(placeChoice.place) : { placeName: '' });
    }
    if (changed.field || changed.place || changed.startAt) {
      const place = placeChoice.mode === 'default' ? defaultPlace : placeChoice.place && placeToView(placeChoice.place);
      const nextStartRaw = patch.startsAt === undefined ? fixture.startAt : patch.startsAt;
      const time = nextStartRaw ? Date.parse(nextStartRaw) : NaN;
      const conflict = Number.isNaN(time) ? undefined : scheduleFixtures.find(other => other.teamMatchId !== fixture.teamMatchId && other.status !== 'cancelled' &&
        Boolean(other.startAt) && Date.parse(other.startAt) === time && (fieldId ? other.fieldId === fieldId :
          !other.fieldId && place && !isUnsetPlace(place) && isSamePlace(place, fixtureCurrentPlace(other))));
      if (conflict && !await confirm({ title: '시간·구장이 겹쳐요', confirmLabel: '그대로 저장',
        message: `${conflict.title} 경기와 시간·구장이 겹쳐요. 그대로 저장할까요?` })) return;
    }
    try {
      if (fixtureDirty) await onSubmit(patch);
    } catch (err) {
      setError(extractOperatorErrorMessage(err, '경기를 저장하지 못했어요.'));
      return;
    }
    try {
      if (await periods.save() && !fixtureDirty) onPeriodsSaved();
      onClose();
    } catch (err) {
      const message = extractOperatorErrorMessage(err, '경기 방식을 저장하지 못했어요.');
      setError(fixtureDirty ? `경기 정보는 저장됐어요. 경기 방식은 저장하지 못했어요: ${message}` : message);
    }
  };

  return (
    <>
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--scrim-dark-32)] sm:items-center sm:p-4"
      onClick={onBackdropClick}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="경기 수정"
        className="flex max-h-[90vh] w-full max-w-[440px] flex-col gap-4 overflow-y-auto rounded-t-2xl bg-[var(--card-surface)] p-5 pb-[calc(1.25rem+var(--v1-shell-safe-bottom,0px))] sm:rounded-2xl"
      >
        <div>
          <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">경기 수정</h2>
          <p className="mt-0.5 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
            {matchupLabel} · {fixture.title}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {([
            { id: homeId, label: '홈 팀', value: homeTeamId, set: setHomeTeamId },
            { id: awayId, label: '원정 팀', value: awayTeamId, set: setAwayTeamId },
          ] as const).map((field) => (
            <div key={field.id}>
              <label htmlFor={field.id} className="mb-1 block text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">
                {field.label}
              </label>
              <select
                id={field.id}
                value={field.value}
                disabled={teamLockedReason !== null || saving}
                onChange={(e) => field.set(e.target.value)}
                className={`${fieldClass} disabled:opacity-60`}
              >
                {teamLockedReason === null || field.value === '' ? <option value="">팀 미정</option> : null}
                {teams.map((team) => (
                  <option key={team.teamId} value={team.teamId}>{team.name}</option>
                ))}
              </select>
            </div>
          ))}
          {canSwapSides ? (
            <div className="col-span-2 flex flex-wrap items-center justify-between gap-2">
              <AdminButton
                type="button"
                variant="secondary"
                size="sm"
                disabled={saving}
                onClick={() => void handleSwapSides()}
              >
                <ArrowLeftRight size={14} aria-hidden="true" />
                홈 ↔ 원정 바꾸기
              </AdminButton>
              {swapStatus ? (
                <p role="status" className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                  {swapStatus}
                </p>
              ) : null}
            </div>
          ) : null}
          {teamLockedReason ? (
            <p className="col-span-2 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{teamLockedReason}</p>
          ) : null}
        </div>
        <div>
          <label htmlFor={titleId} className="mb-1 block text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">
            경기 이름
          </label>
          <input id={titleId} value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} className={fieldClass} />
        </div>
        <RegisteredFixtureTimePicker tournamentId={leagueId} surface="league-matches" allowUnset={false}
          fixtures={scheduleFixtures.map(item => ({ scheduledAt: item.startAt }))} value={startsAtLocal}
          onChange={setStartsAtLocal} disabled={saving} />
        <div>
          <label htmlFor={startsAtId} className="mb-1 block text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">
            일시
          </label>
          <input
            id={startsAtId}
            type="datetime-local"
            value={startsAtLocal}
            onChange={(e) => setStartsAtLocal(e.target.value)}
            className={fieldClass}
          />
        </div>
        <div className="grid">
          <CompetitionFieldPicker tournamentId={leagueId} value={fieldId} onChange={setFieldId} disabled={isSubmitting} />
          {!fieldId ? (
          <LeagueFixturePlaceField
            maxLength={PLACE_NAME_MAX_LENGTH.leagueFixture}
            defaultPlace={defaultPlace}
            recentVenues={recentVenues}
            choice={placeChoice}
            onChange={setPlaceChoice}
            disabled={isSubmitting}
          />
          ) : null}
        </div>
        <PeriodOverrideField
          inheritLabel="리그 기본값 따르기"
          inheritedSummary={periods.inheritedSummary}
          customLabel="이 경기만 따로"
          customHint="이 경기만 바뀌어요. 리그 기본값은 그대로예요."
          status={periods.status}
          choice={periods.choice}
          onChange={periods.setChoice}
          disabled={saving}
          lockedReason={periods.lockedReason}
        />
        {error ? (
          <p role="alert" className="text-[length:var(--font-size-label)] font-medium text-[var(--red700)]">
            {error}
          </p>
        ) : null}
        <div className="flex gap-2">
          <AdminButton variant="secondary" size="md" className="flex-1" onClick={onClose} disabled={saving}>
            취소
          </AdminButton>
          <AdminButton variant="primary" size="md" className="flex-1" onClick={() => void submit()} disabled={!dirty || saving}>
            {saving ? '저장 중…' : '저장'}
          </AdminButton>
        </div>
      </div>
    </div>
    {ConfirmModal}
    </>
  );
}
