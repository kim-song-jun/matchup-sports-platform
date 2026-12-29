'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import type {
  GameResultGoalEventInput,
  GameResultParticipantInput,
  GameResultParticipantRecord,
  GameResultScore,
  GameResultScoreInput,
  TournamentGameSide,
} from '@/hooks/use-tournament-result-review';
import type { GameLineup, GameEventRecord } from '@/types/game-operations';
import { cardsForParticipant, deriveEditableCardEvents, type EditableCardEvent } from '@/lib/result-card-events';
import { openSendOffs, reconcileSendOffs, sendOffProblems, writtenCardKeys } from '@/lib/result-send-off';
import { formatGameResultScoreWithPenalties, readGameResultScore } from '@/lib/game-result-score';
import { describeGoalTimelineMismatch, isScoreOnlyResult } from './goal-timeline-consistency';
import { needsPeriodChoice, periodLabel } from '@/shared/game-operations';
import { participantIdentityName } from '@/shared/game-operations';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useOverlayHistory } from '@/components/v1-ui/use-overlay-history';
import { useTopmostEscape } from '@/components/v1-ui/use-topmost-escape';
import { lockBodyScroll } from '@/lib/body-scroll-lock';
import { randomUuid } from '@/lib/uuid';
import { CardTimelineEditor } from './card-timeline-editor';

/**
 * `score` 는 서버가 돌려주는 스냅샷(`GameResultScore`, 두 형태의 union -- `base.score`가
 * 이 형태다)이 **아니라** 항상 `GameResultScoreInput`(평평한 `{home, away, penalties?}`)
 * 이어야 한다. `CreateGameResultCorrectionDto`/`SupersedeAndSubmitGameResultRevisionDto`의
 * `GameScoreDto`가 `whitelist: true, forbidNonWhitelisted: true` 아래서 `home`/`away`/
 * `penalties?` 만 받기 때문 -- `base.score`를 그대로(또는 spread해서) 보내면
 * `goals`/`penalty`/`incomplete`/`provenance`/`regulation` 같은 여분 필드가 섞여
 * `400 VALIDATION_ERROR`가 난다(알파 실측). 반대로 `penalties`는 여분 필드가 아니라
 * **허용 필드**이므로 서버가 받아 주는 상태에서는 반드시 실어 보낸다(아래
 * `penaltiesAllowed`/`readSubmittablePenalties` 참고). `base.score`가 union
 * 타입인 채로 이 타입을 좁혀 두면, `onConfirm` 구현부가 실수로 스냅샷을 그대로(또는
 * spread해서) 넘기는 순간 컴파일이 깨진다 -- union의 중첩 분기(`regulation` 형태)는
 * `home`/`away`가 아예 없어서 `GameResultScoreInput`에 대입할 수 없기 때문이다.
 * 이전에는 `GameResultScore`가(잘못) 항상 평평한 형태로만 선언돼 있어서 두 방향이
 * 사실상 같은 타입을 공유했고, 그래서 틀린 채로 컴파일을 통과했다.
 */
export type ResultEditSubmitInput = {
  score: GameResultScoreInput;
  /** 득점 기록 없이 점수만 있는 결과는 생략한다 — 서버가 기존 상태를 유지한다. */
  goalEvents?: GameResultGoalEventInput[];
  actualParticipants: GameResultParticipantInput[];
  mvpParticipantId?: string;
  reason: string;
};

export type ResultEditModalProps = {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  /** 제출 버튼 바로 위에 두는 한 줄 안내. */
  submitHint?: string;
  reasonLabel?: string;
  base: {
    score: GameResultScore;
    goalEvents?: readonly GameResultGoalEventInput[];
    participants: readonly GameResultParticipantRecord[];
    mvpParticipantId: string | null;
  };
  sides: readonly TournamentGameSide[];
  /** Pinned period rows from GET /games/:gameId. New goals may only use these numbers. */
  periods: readonly { number: number }[];
  /** 정규 경기 시간 구간 수(전·후반이면 2). 1이면 단판이고, 연장 구간 행도 없으면 골의 구간 칸을 숨긴다(새 골은 첫 구간으로 들어간다). */
  periodCount?: number | null;
  singleExtra?: boolean;
  /** `GET /games/:gameId/lineups`(`GamesService.listLineups()`)의 라인업 스냅샷 --
   * 실명 표시에 쓴다. 아직 로딩 중이거나 없으면 빈 배열을 넘기면 된다(폴백은
   * `participantLabel`이 알아서 처리한다). */
  lineups: readonly GameLineup[];
  events?: readonly GameEventRecord[];
  /**
   * 이 경기가 결선(knockout) 픽스처인지 -- `GET /games/:gameId` 응답의
   * `isKnockoutFixture`(`TournamentGameDetail`)를 그대로 내려준다.
   *
   * **기본값을 두지 않는다(필수 prop).** 이 값은 경고 문구만 고르는 게 아니라
   * `penalties`를 제출에 실을지 말지를 가르는 판정에 들어간다(아래 `penaltiesAllowed`
   * 참고) -- `false`로 기본값을 주면 이 prop을 빠뜨린 호출부가 결선 경기의 승부차기
   * 결과를 **조용히 떨어뜨린다**. 빠뜨림이 컴파일 에러로 드러나야 한다.
   */
  isKnockoutFixture: boolean;
  submitting?: boolean;
  errorMessage?: string | null;
  onConfirm: (input: ResultEditSubmitInput) => void;
  onCancel: () => void;
  presentation?: 'modal' | 'inline';
};

type EditableParticipant = GameResultParticipantInput;

const MODAL_FIELD_CONTROL =
  'w-full min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)] outline-none transition-colors focus:border-[var(--blue500)] focus:ring-2 focus:ring-[var(--blue50)] disabled:cursor-not-allowed disabled:bg-[var(--surface-soft)] disabled:text-[var(--text-muted)]';
const MODAL_SELECT_CONTROL = `${MODAL_FIELD_CONTROL} tm-input-select`;

function sideLabel(sides: readonly TournamentGameSide[], sideId: string): string {
  const side = sides.find((candidate) => candidate.id === sideId);
  if (!side) return sideId.slice(-6);
  return side.sideKey === 'HOME' ? '홈' : '원정';
}

/**
 * 참가자 id -> "#등번호 이름" 표시 문자열 맵.
 *
 * `GET /games/:gameId/lineups`(라우트는 `apps/v1_api/src/games/games.controller.ts`의
 * `lineups()` -- Task 14가 찾던 별도 `games/lineups` 디렉터리가 아니라
 * `games.controller.ts` 안에 이미 있다)가 돌려주는 각 라인업의 `participants[].id`는
 * 결과 기록 쪽 `GameResultParticipantRecord.participantId`와 같은 값을 가리킨다 --
 * `GamesService`가 결과 참가자 행을 만들 때 `participantId: participant.id`로
 * `V1GameParticipant.id`를 그대로 복사해서 저장하기 때문(`games.service.ts`의
 * `submitResult`류 메서드 참고). 운영 콘솔의 `recorded-event-list.tsx`가 같은
 * 라인업 응답으로 `playerName` 맵을 만드는 것과 동일한 관례를 따른다.
 */
function buildParticipantNameMap(lineups: readonly GameLineup[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const lineup of lineups) {
    for (const participant of lineup.participants) {
      const jersey = participant.jerseyNumber !== null ? `#${participant.jerseyNumber} ` : '';
      map.set(participant.id, `${jersey}${participantIdentityName(participant)}`);
    }
  }
  return map;
}

/** 라인업에 없는 참가자(팀 이탈 등으로 로스터에서 빠졌거나, 아직 라인업 응답이
 * 로딩 중인 경우)는 이름을 지어내지 않고 기존 폴백(사이드 + id 뒷자리)을 쓰되,
 * 폴백임이 드러나도록 안내 문구를 덧붙인다 -- 조용히 빈칸으로 두지 않는다. */
function participantLabel(
  sides: readonly TournamentGameSide[],
  nameMap: ReadonlyMap<string, string>,
  participantId: string,
  sideId: string,
): string {
  const name = nameMap.get(participantId);
  if (name) return `${sideLabel(sides, sideId)} · ${name}`;
  return `${sideLabel(sides, sideId)} · 참가자 ${participantId.slice(-6)} (라인업에 없음)`;
}

/** 같은 사람을 가르는 키. 라인업 리비전마다 참가자 행이 새로 생기므로 id 가 아니라 사이드 + 계정으로 묶는다. */
function personKeyMap(lineups: readonly GameLineup[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const lineup of lineups) {
    for (const participant of lineup.participants) map.set(participant.id, `${participant.sideId}:${participant.userId ?? participant.id}`);
  }
  return map;
}

/**
 * 출전 기록에 더할 수 있는 사람 — 이 경기 라인업에 오른 적 있는(운영보드에서 뺀 사람 포함) 참가자를 사람마다 최신 리비전
 * 행 하나로. 팀이 바뀌어 무효가 된 라인업은 빼앗긴 팀의 행이라 서버가 거부하므로 후보에서 뺀다.
 */
function rosterCandidates(lineups: readonly GameLineup[]): Array<{ participantId: string; sideId: string; key: string }> {
  const latestByKey = new Map<string, { participantId: string; sideId: string; key: string; revision: number }>();
  for (const lineup of lineups) {
    if (lineup.invalidatedAt !== null) continue;
    for (const participant of lineup.participants) {
      const key = `${participant.sideId}:${participant.userId ?? participant.id}`;
      const current = latestByKey.get(key);
      if (current === undefined || current.revision < lineup.revision) {
        latestByKey.set(key, { participantId: participant.id, sideId: participant.sideId, key, revision: lineup.revision });
      }
    }
  }
  return [...latestByKey.values()];
}

/**
 * 이미 남아 있는 기록을 **한 필드도 빠뜨리지 않고** 편집 상태로 옮긴다.
 *
 * 정정/재제출은 참가자 기록 전체를 다시 실어 보내는 계약이고, 서버
 * (`tournament-result-review.service.ts`)는 미전달 필드를 `assists ?? 0`/`fouls ?? 0`
 * 으로 채운다 -- 즉 여기서 필드를 빠뜨리면 점수만 고치는 정정 한 번에 선수 개개인의
 * 어시스트·파울이 0으로 초기화된다(실제 사용자 보고 결함). `EditableParticipant`가
 * 공용 계약(`V1GameResultParticipantInput`)의 alias 이므로, 계약에 필드가 늘면 이
 * 함수가 컴파일 에러로 먼저 걸린다.
 */
function toEditable(record: GameResultParticipantRecord): EditableParticipant {
  return {
    participantId: record.participantId,
    sideId: record.sideId,
    // Task 163: 명단에 선발 구분이 없다(정본 §3). 화면에서 이 값을 바꿀 방법을 없앴고,
    // 서버가 준 값을 그대로 되돌려 보낸다 — DTO 필수 필드라 빼면 저장이 400 이고, 여기서
    // 임의로 true 를 박으면 화면이 서버 데이터를 덮어쓰게 된다.
    started: record.started,
    minutesPlayed: record.minutesPlayed ?? undefined,
    goals: record.goals,
    assists: record.assists,
    fouls: record.fouls,
    cards: { ...record.cards },
    goalkeeper: record.goalkeeper,
  };
}

function participantFitsGoal(
  goal: GameResultGoalEventInput,
  participant: EditableParticipant,
): boolean {
  return goal.ownGoal
    ? participant.sideId !== goal.sideId
    : participant.sideId === goal.sideId;
}

/**
 * base 스냅샷의 승부차기 점수를 **제출해도 되는 형태로 다시 만든다** -- 못 쓰는 값이면
 * `null`(= 싣지 않는다).
 *
 * 왜 런타임 검사가 필요한가: `V1GameResultRevision.score` 는 느슨한 JSON 컬럼이고,
 * `readGameResultScore`(`lib/game-result-score.ts`)는 그 안의 `penalty`/`penalties` 를
 * **타입 주장만 하고 검증하지 않는다**(레거시 백필이 쓴 값이 그대로 나온다). 서버도
 * 이 값을 검증하지 못한다 -- `GameScoreDto.penalties` 는 `@IsObject()` 하나뿐이고
 * (`apps/v1_api/src/games/dto/game-result.dto.ts`) 전역 `whitelist` 는 중첩 객체 안까지
 * 파고들지 않는다. 즉 여기서 걸러 내지 않으면 레거시 쓰레기 값(동점 승부차기, 정수 아닌
 * 값, 여분 키)이 **새 권위 리비전에 그대로 박제**된다.
 *
 * 판정 기준은 서버 `extractEndPenalties`(`games.service.ts`)와 같다 -- 0 이상 정수 +
 * 승자가 갈릴 것. 통과한 값도 **다시 만들어서** 돌려준다(원본 객체를 그대로 넘기지
 * 않는다): 느슨한 JSON 에 딸려 온 여분 키를 여기서 떨어뜨리는 게 이 함수의 두 번째 일이다.
 *
 * 그래서 **허용 키 목록을 여기서 빠뜨리면 그 값은 조용히 사라진다.** 선축
 * (`firstKickSideKey`)이 정확히 그 자리다 -- 서버 `PenaltyScoreDto` 가 받아 주는 허용
 * 키이므로 재조립에 포함해야 한다. 빠뜨리면 승부차기로 승자가 갈린 결선 경기를 한 번만
 * 정정해도 "누가 먼저 찼는지"가 사라진다. 초기값과 편집값 모두 이 허용 키를 유지한다.
 * 값이 'HOME'/'AWAY' 가 아니면 선축만 떨어뜨리고 점수는 살린다 -- 서버
 * `readStoredPenalties` 와 같은 관용 기준이다(여기서 점수까지 버리면 결선 정정이 통째로
 * 막힌다).
 */
function readSubmittablePenalties(raw: unknown): GameResultScoreInput['penalties'] | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const { home, away, firstKickSideKey, takenHome, takenAway, operatorOverride } = raw as {
    home?: unknown;
    away?: unknown;
    firstKickSideKey?: unknown;
    takenHome?: unknown;
    takenAway?: unknown;
    operatorOverride?: unknown;
  };
  if (typeof home !== 'number' || !Number.isInteger(home) || home < 0) return null;
  if (typeof away !== 'number' || !Number.isInteger(away) || away < 0) return null;
  // 동점 승부차기는 승자를 못 가리므로 서버가 422 `TOURNAMENT_PENALTY_INVALID` 로 막는다.
  if (home === away) return null;
  const side: { firstKickSideKey?: 'HOME' | 'AWAY' } =
    firstKickSideKey === 'HOME' || firstKickSideKey === 'AWAY' ? { firstKickSideKey } : {};
  // 기존 킥 수와 운영자 예외도 읽어 둔다. 무수정 저장에서 감사 기록을 잃지 않는다.
  // 킥 수는 둘 다 유효할 때만 옮긴다 — 한쪽만 옮기면 어느 팀이 몇 번 찼는지 모르는 채로
  // 서버 판정이 돌아간다.
  const countsValid =
    typeof takenHome === 'number' &&
    Number.isInteger(takenHome) &&
    takenHome >= home &&
    typeof takenAway === 'number' &&
    Number.isInteger(takenAway) &&
    takenAway >= away;
  const counts = countsValid ? { takenHome, takenAway } : {};
  const override = operatorOverride === true ? { operatorOverride: true } : {};
  return { home, away, ...side, ...counts, ...override };
}

/** 숫자 입력 정규화 -- 서버 `GameScoreDto`/`GameResultParticipantDto` 의 숫자 필드는
 * 전부 `@IsInt() @Min(0)` 이라 소수를 그대로 보내면 `400 VALIDATION_ERROR` 가 나고, 그
 * 코드는 `KNOWN_ERROR_MESSAGES` 에 없어서 검증 원문이 그대로 모달에 뜬다.
 * `<input type="number">` 는 `1.5` 를 그대로 넘겨주므로 여기서 정수로 자른다. */
function toStatValue(rawValue: string): number {
  return Math.max(0, Math.trunc(Number(rawValue) || 0));
}

/**
 * 참가자별 기록 숫자 입력 한 칸. 다섯 칸(득점·어시스트·파울·경고·퇴장)이 같은 마크업을
 * 쓰도록 한 곳에 모았다 -- 새 칸을 붙일 때 라벨 연결이나 터치 타겟을 빠뜨릴 여지를
 * 없앤다. 라벨은 칸 위에 둬서 라벨 길이가 칸 위치를 밀지 않게 한다(선수 카드는 3열 격자). `<label htmlFor>` + `<input id>` 명시 연결(프로젝트 폼 규칙)이고, 터치 타겟은
 * 44px 다(기존에 이 칸들이 40px 로 규칙에 미달해 있었다 -- 같은 마크업을 건드리는
 * 이번 변경에서 함께 맞춘다).
 */
function StatNumberField({
  id,
  label,
  value,
  onValueChange,
}: {
  id: string;
  label: string;
  value: number | null | undefined;
  onValueChange: (next: number) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="tm-text-caption text-[var(--text-muted)]">
        {label}
      </label>
      <input
        id={id}
        type="number"
        min={0}
        inputMode="numeric"
        className="w-full min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-2 text-center font-semibold tabular-nums text-[var(--text-strong)] outline-none transition-colors focus:border-[var(--blue500)] focus:ring-2 focus:ring-[var(--blue50)]"
        style={{ fontSize: 'var(--font-size-input)' }}
        value={value ?? ''}
        onChange={(event) => onValueChange(toStatValue(event.target.value))}
      />
    </div>
  );
}

/** 카드 순서와 화면용 표시를 빼고 내용만 비교한다. */
function cardFingerprint(cards: readonly EditableCardEvent[]): string {
  return JSON.stringify(
    cards
      .map(({ id, card, participantId, minute, period }) => [id, card, participantId, minute ?? null, period ?? null])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  );
}

/**
 * ResultEditModal -- shared score + per-participant stat + MVP + reason form
 * for both `POST /games/:gameId/corrections` (correction) and
 * `POST .../supersede-and-submit` (resubmission after reject/
 * supplement_requested). Pre-populated from the base revision being
 * corrected/resubmitted so the operator edits an existing, known-good
 * participant set rather than assembling one from scratch -- adding/removing
 * roster members is out of scope for this pass (it needs a full roster
 * listing endpoint this lane does not own; see the implementation report).
 *
 * Always shows a before -> after diff summary for the score and any changed
 * participant stat before the confirm button is enabled, satisfying "every
 * correction always captures reason and diff".
 */
export function ResultEditModal({
  open,
  title,
  message,
  confirmLabel,
  submitHint,
  reasonLabel = '사유',
  base,
  sides,
  periods,
  periodCount,
  singleExtra,
  lineups,
  events = [],
  isKnockoutFixture = false,
  submitting = false,
  errorMessage,
  onConfirm,
  onCancel,
  presentation = 'modal',
}: ResultEditModalProps) {
  const idPrefix = useId();
  const timelineMismatchId = `${idPrefix}-timeline-mismatch`;
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<Element | null>(null);
  const firstFieldRef = useRef<HTMLInputElement>(null);

  // Lazy initial state seeded from `base` exactly once at mount. This modal
  // is always conditionally rendered by its callers (`{correctionFormOpen &&
  // currentOfficial ? <ResultEditModal .../> : null}` /
  // `{resubmitTarget ? <ResultEditModal .../> : null}`), so a fresh instance
  // -- and therefore a fresh `useState` seed -- is created every time it
  // opens. Resetting these fields from an effect keyed on the `base` PROP
  // (rather than only at mount) would be actively wrong here: `base` is a new
  // object literal on every parent re-render (e.g. while a mutation's
  // `isPending` flips true/false during submit), so such an effect would
  // silently discard in-progress edits on any unrelated parent re-render
  // while this modal stays mounted.
  // `base.score`는 두 형태의 union이다(백필된 경기는 중첩 `{regulation:{…}}` 형태) --
  // `.home`/`.away`를 직접 읽으면 그 경로에서 `undefined`가 되어 폼이 빈 채로 뜬다
  // (알파 실측 사고). `readGameResultScore`로 정규화하고, 기록된 점수가 없으면(레거시
  // `regulation: null`) 폼의 편집 시작값으로 0을 쓴다 -- 이건 "기록 없음"을 사실인 척
  // 보여주는 게 아니라(그런 표시는 아래 diff 문구가 쓰는
  // `formatGameResultScoreWithPenalties`의 "기록 없음" 폴백이 담당한다) 값을 입력받아야
  // 하는 숫자 입력란의 편집 시작값일 뿐이다.
  const [home, setHome] = useState(readGameResultScore(base.score)?.home ?? 0);
  const [away, setAway] = useState(readGameResultScore(base.score)?.away ?? 0);
  const initialPenalties = readSubmittablePenalties(readGameResultScore(base.score)?.penalties);
  const [penaltyHome, setPenaltyHome] = useState(initialPenalties?.home ?? 0);
  const [penaltyAway, setPenaltyAway] = useState(initialPenalties?.away ?? 0);
  const [takenHome, setTakenHome] = useState<number | null>(initialPenalties?.takenHome ?? null);
  const [takenAway, setTakenAway] = useState<number | null>(initialPenalties?.takenAway ?? null);
  const [firstKickSideKey, setFirstKickSideKey] = useState<'' | 'HOME' | 'AWAY'>(
    initialPenalties?.firstKickSideKey ?? '',
  );
  const [goalEvents, setGoalEvents] = useState<GameResultGoalEventInput[]>(() =>
    (base.goalEvents ?? []).map((event) => ({
      ...event,
      ...(event.participantId ? {} : { anonymous: true }),
    })),
  );
  // 홈팀부터 보여 준다 — 서버 순서를 그대로 쓰면 원정이 먼저 나왔다(2026-10-13 alpha). 같은 팀 안 순서는 그대로다.
  const [cardEvents, setCardEvents] = useState(() => openSendOffs(deriveEditableCardEvents(base.participants, events)));
  const [openedCardKeys] = useState(() => writtenCardKeys(cardEvents));
  const [participants, setParticipants] = useState<EditableParticipant[]>(() => {
    const isHome = (sideId: string) => sides.find((side) => side.id === sideId)?.sideKey === 'HOME';
    // 퇴장이 빠진 채 저장된 옐로 2장은 열 때 채운 카드 수로 보여 준다.
    const withSendOff = (participant: EditableParticipant): EditableParticipant =>
      participant.cards.yellow >= 2 && participant.cards.red === 0
        ? { ...participant, cards: cardsForParticipant(cardEvents, participant.participantId) }
        : participant;
    return base.participants.map(toEditable).map(withSendOff).sort((a, b) => Number(isHome(b.sideId)) - Number(isHome(a.sideId)));
  });
  const [mvpParticipantId, setMvpParticipantId] = useState<string>(base.mvpParticipantId ?? '');
  const [reason, setReason] = useState('');
  const [participantsExpanded, setParticipantsExpanded] = useState(true);
  const [participantSideFilter, setParticipantSideFilter] = useState<'ALL' | 'HOME' | 'AWAY'>('ALL');
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const discardConfirmOpenRef = useRef(false);
  const { confirm, ConfirmModal: DiscardConfirmModal } = useConfirm();

  useEffect(() => {
    if (presentation === 'modal') previousFocusRef.current = document.activeElement;
    const id = setTimeout(() => {
      // Guard against clobbering focus the user (or the focus trap) has
      // already moved into the dialog by the time this fires -- e.g. typing
      // straight into the reason textarea right after the dialog opens.
      // Without this check, this unconditional `.focus()` steals focus back
      // to the home-score input mid-keystroke, silently dropping the tail of
      // whatever the user was typing elsewhere in the form.
      if (dialogRef.current?.contains(document.activeElement)) return;
      firstFieldRef.current?.focus();
    }, 60);
    return () => {
      clearTimeout(id);
      if (presentation === 'inline') return;
      // Restore focus on unmount (WCAG 2.4.3) -- this component is always
      // conditionally rendered by its caller (see the state-initialization
      // comment above), so unmount IS the "closed" transition; there is no
      // separate `open:true->false` prop toggle to key this off of.
      const el = previousFocusRef.current;
      if (el && typeof (el as HTMLElement).focus === 'function') (el as HTMLElement).focus();
    };
    // Mount-only: see the state-initialization comment above for why this
    // must not re-run when `base` changes identity on an unrelated re-render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const requestDismissRef = useRef<() => void>(() => {});
  useOverlayHistory({ open, onClose: () => requestDismissRef.current(), enabled: presentation !== 'inline', locked: submitting });
  useTopmostEscape({ open: open && presentation !== 'inline', onEscape: () => requestDismissRef.current(), disabled: submitting });

  useEffect(() => {
    if (!open || presentation === 'inline' || discardConfirmOpen) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const FOCUSABLE =
      'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])';
    const trap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey) {
        if (document.activeElement === first) {
          event.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', trap);
    return () => document.removeEventListener('keydown', trap);
  }, [open, presentation, discardConfirmOpen]);

  useEffect(() => {
    if (presentation === 'inline' || !open) return;
    return lockBodyScroll();
  }, [open, presentation]);

  const participantNameMap = useMemo(() => buildParticipantNameMap(lineups), [lineups]);

  const trimmedReason = reason.trim();
  const baseScore = readGameResultScore(base.score);
  // 점수와 실제 시도 횟수를 함께 편집한다. 과거에 없던 횟수를 성공 수로 추정하지 않는다.
  const rawPenalties: unknown = baseScore?.penalties;
  const penaltyScoreChanged = penaltyHome !== (initialPenalties?.home ?? 0) || penaltyAway !== (initialPenalties?.away ?? 0);
  const penaltyCountsChanged = takenHome !== (initialPenalties?.takenHome ?? null) || takenAway !== (initialPenalties?.takenAway ?? null);
  const penaltyInputsChanged = penaltyScoreChanged || penaltyCountsChanged || firstKickSideKey !== (initialPenalties?.firstKickSideKey ?? '');
  const hasKickCounts = takenHome !== null && takenAway !== null;
  const penaltyCountsWarning = (penaltyScoreChanged || takenHome !== null || takenAway !== null) && !hasKickCounts
    ? '승부차기 결과를 변경하려면 양 팀의 실제 시도 횟수를 입력해 주세요.'
    : hasKickCounts && (takenHome < penaltyHome || takenAway < penaltyAway)
      ? '승부차기 시도 횟수는 성공 횟수보다 적을 수 없어요.'
      : null;
  const submittablePenalties =
    penaltyHome !== penaltyAway
      ? {
          home: penaltyHome,
          away: penaltyAway,
          ...(firstKickSideKey ? { firstKickSideKey } : {}),
          ...(hasKickCounts ? { takenHome, takenAway } : {}),
          // 같은 성공 수라면 서버도 base 예외를 보완한다. 편집 시 false를 명시해 예외 재승계를 막는다.
          ...(initialPenalties?.operatorOverride === true ? { operatorOverride: !penaltyInputsChanged } : {}),
        }
      : null;
  /**
   * 서버가 `penalties` 를 **받아 주는 상태인가**. 판정을 서버 `applyPenalties`
   * (`games.service.ts`)와 1:1로 맞춘다 -- 그쪽은 두 방향 모두 하드 거부한다:
   *
   *  - 결선 픽스처가 아니면        -> 409 `TOURNAMENT_PENALTY_NOT_ALLOWED`
   *  - 정규시간이 무승부가 아니면  -> 409 `TOURNAMENT_PENALTY_NOT_ALLOWED`
   *
   * 그래서 그 두 경우에는 base 에 승부차기 값이 있어도 **싣지 않는다**. 무조건 통과시키면
   * (a) 서버 가드가 배포된 뒤에는 결선 경기의 정규시간 점수 정정이 아예 불가능해지고
   * (b) 그 전에는
   * `{home:1, away:2, penalties:{4,3}}` 처럼 **서로 모순된 공식 스코어**가 저장된다 --
   * 브래킷 진출자는 정규시간 우선으로 AWAY 를 올리는데
   * (`game-result-bracket-projection.service.ts` 의 `resolveWinnerSide`) 공개 화면은
   * `hasPenalty` 우선이라 HOME 을 승자·우승팀으로 그린다
   * (`tournaments/[id]/results/results-page-client.tsx`, `tournament-detail-client.tsx`,
   * `awards/awards-page-client.tsx` 의 `getWinnerSide`). 결승이면 공개 우승팀이 실제
   * 진출팀과 달라진다.
   */
  const penaltiesAllowed = isKnockoutFixture && home === away;
  /**
   * 제출용 스코어. **직접 리터럴로만 조립한다 -- 절대 스냅샷을 spread 하지 않는다.**
   * `GameResultScoreInput` 로 타입을 박아 뒀지만 그 초과 프로퍼티 검사(excess property
   * check)는 *직접 리터럴에만* 걸린다 -- `{ ...base.score, home, away }` 형태는 여분 키가
   * 섞여도 `tsc` 가 통과시킨다(이 worktree 에서 실측 확인). 알파에서 `goals`/`penalty`/
   * `regulation`/`incomplete`/`provenance` 가 딸려가 `400 VALIDATION_ERROR` 가 났던 사고가
   * 정확히 그 경로다. 허용 키는 서버 `GameScoreDto` 의 `home`/`away`/`penalties?` 3키뿐이고,
   * 그 목록의 단일 소스는 `V1GameResultScoreInput`(`types/api.ts`)이다.
   */
  const draftScore: GameResultScoreInput =
    penaltiesAllowed && submittablePenalties
      ? { home, away, penalties: submittablePenalties }
      : { home, away };
  const penaltiesDropped = rawPenalties !== undefined && draftScore.penalties === undefined;
  const scoreChanged =
    home !== (baseScore?.home ?? 0) ||
    away !== (baseScore?.away ?? 0) ||
    // 승부차기가 떨어져 나가는 것도 "점수 변경"이다 -- 정규시간 점수를 안 건드린 정정에서
    // 승부차기만 사라지는 경우(결선이 아닌 픽스처의 레거시 승부차기 등)에 diff 가 침묵하면
    // 운영자가 무엇을 잃는지 확정 직전에 확인할 수 없다.
    penaltiesDropped || (penaltiesAllowed && penaltyInputsChanged);
  /**
   * 승부차기 정합성을 저장 **전에** 알려준다. 서버 가드에 걸려 저장이 튕기거나, 기존
   * 승부차기 기록이 함께 지워지는 상황을 저장 버튼을 누르기 전에 드러낸다.
   *
   * 네 경우는 서로 배타적이라 경고 영역에는 항상 최대 한 문구만 들어간다.
   *
   * 안내 문구에 "무효화 후 재입력"을 해결책으로 적지 않는다 -- 무효화는 다음 라운드
   * 픽스처가 이미 `scheduled` 를 벗어났으면 409 `NEXT_FIXTURE_CONFLICT` 로 막히므로
   * (`tournament-result-review.service.ts`) 그 경우 안내대로 해도 두 번 실패한다.
   */
  const penaltyWarning = penaltiesAllowed
    ? submittablePenalties
      ? penaltyCountsWarning
      : rawPenalties !== undefined
        ? '기존 승부차기 기록을 그대로 이어서 저장할 수 없어요(양 팀 점수가 0 이상의 정수이고 승자가 갈려야 해요). 결선 경기는 정규시간 무승부로 확정할 수 없으니 승부차기 결과를 다시 기록해야 해요.'
        : '결선 경기는 정규시간 무승부로 확정할 수 없어요. 승부차기 결과가 필요하니 점수를 다시 확인해 주세요.'
    : penaltiesDropped
      ? isKnockoutFixture
        ? '정규시간 승패가 갈렸으니 기존 승부차기 결과는 함께 지워져요. 승부차기 결과가 남아야 한다면 정규시간 점수를 다시 확인해 주세요.'
        : '이 경기는 결선이 아니라 승부차기를 기록할 수 없어요. 저장하면 기존 승부차기 결과는 함께 지워져요.'
      : null;
  const warningId = `${idPrefix}-knockout-penalty`;
  const participantDiffs = useMemo(
    () =>
      participants.filter((participant) => {
        // 추가한 사람은 아래 출전 추가로 따로 센다.
        const original = base.participants.find((candidate) => candidate.participantId === participant.participantId);
        if (!original) return false;
        return (
          participant.goals !== original.goals ||
          // 어시스트·파울도 diff 대상이다 -- 폼에서 고칠 수 있는 값이 diff 에서 빠지면
          // 운영자가 확정 직전에 자기가 무엇을 바꾸는지 확인할 수 없다.
          participant.assists !== original.assists ||
          participant.fouls !== original.fouls ||
          participant.cards.yellow !== original.cards.yellow ||
          participant.cards.red !== original.cards.red ||
          participant.goalkeeper !== original.goalkeeper ||
          (participant.minutesPlayed ?? null) !== (original.minutesPlayed ?? null)
        );
      }),
    [participants, base.participants],
  );
  const addedCount = participants.filter((participant) => !base.participants.some((original) => original.participantId === participant.participantId)).length;
  const removedCount = base.participants.filter((original) => !participants.some((participant) => participant.participantId === original.participantId)).length;
  // 출전자 추가 후보 — 이미 출전 기록에 있는 사람(같은 사이드·같은 계정)은 뺀다.
  const keyByParticipantId = useMemo(() => personKeyMap(lineups), [lineups]);
  const addableCandidates = useMemo(() => {
    const present = new Set(participants.map((participant) => keyByParticipantId.get(participant.participantId) ?? participant.participantId));
    return rosterCandidates(lineups).filter((candidate) => !present.has(candidate.key));
  }, [lineups, participants, keyByParticipantId]);
  const [candidateToAdd, setCandidateToAdd] = useState('');
  const homeSide = sides.find((side) => side.sideKey === 'HOME');
  const awaySide = sides.find((side) => side.sideKey === 'AWAY');
  const homeSideId = homeSide?.id;
  const awaySideId = awaySide?.id;
  const baseGoalEventsSnapshot = useMemo(
    () =>
      (base.goalEvents ?? []).map((event) => ({
        ...event,
        ...(event.participantId ? {} : { anonymous: true }),
      })),
    [base.goalEvents],
  );
  const baseCardEventsSnapshot = useMemo(
    () => deriveEditableCardEvents(base.participants, events),
    [base.participants, events],
  );
  const cardEventsChanged = cardFingerprint(cardEvents) !== cardFingerprint(baseCardEventsSnapshot);
  const goalEventsChanged = JSON.stringify(goalEvents) !== JSON.stringify(baseGoalEventsSnapshot);
  const mvpChanged = mvpParticipantId !== (base.mvpParticipantId ?? '');
  const modifiedParticipantCount = participantDiffs.length + addedCount + removedCount;
  const isDirty =
    scoreChanged ||
    modifiedParticipantCount > 0 ||
    goalEventsChanged ||
    cardEventsChanged ||
    mvpChanged ||
    trimmedReason.length > 0;

  const requestDismiss = useCallback(async () => {
    if (submitting) return;
    if (!isDirty) {
      onCancel();
      return;
    }
    if (discardConfirmOpenRef.current) return;
    discardConfirmOpenRef.current = true;
    setDiscardConfirmOpen(true);
    try {
      const ok = await confirm({
        title: '수정을 그만둘까요?',
        message: '입력하거나 바꾼 내용이 저장되지 않고 사라져요.',
        confirmLabel: '그만두기',
        cancelLabel: '계속 수정',
        tone: 'danger',
      });
      if (ok) onCancel();
    } finally {
      discardConfirmOpenRef.current = false;
      setDiscardConfirmOpen(false);
    }
  }, [confirm, isDirty, onCancel, submitting]);

  requestDismissRef.current = () => {
    void requestDismiss();
  };

  const filteredParticipants = useMemo(() => {
    if (participantSideFilter === 'HOME') return participants.filter((p) => p.sideId === homeSideId);
    if (participantSideFilter === 'AWAY') return participants.filter((p) => p.sideId === awaySideId);
    return participants;
  }, [awaySideId, homeSideId, participantSideFilter, participants]);
  const baseRecorded = readGameResultScore(base.score);
  const baseScoreOnly =
    (base.goalEvents?.length ?? 0) === 0 && baseRecorded !== null && baseRecorded.home + baseRecorded.away > 0;
  const scoreOnly = isScoreOnlyResult({ baseScoreOnly, goalEvents, participants });
  const timelineMismatch = describeGoalTimelineMismatch({
    baseScoreOnly,
    score: { home, away },
    homeSideId,
    awaySideId,
    goalEvents,
    participants,
  });
  const cardProblems = sendOffProblems(cardEvents, openedCardKeys);
  const cardNotice = cardEvents.some((event) => event.participantId === '')
    ? '선수를 고르지 않은 카드가 있어요. 선수를 고르거나 카드를 지워 주세요.'
    : cardProblems.size > 0
      ? '이미 퇴장한 선수에게 적은 카드가 있어요. 카드 기록을 확인해 주세요.'
      : null;
  const submitBlockedReason = timelineMismatch ?? cardNotice;
  const canSubmit =
    trimmedReason.length > 0 &&
    (!penaltiesAllowed || submittablePenalties !== null) &&
    (!penaltiesAllowed || penaltyCountsWarning === null) &&
    submitBlockedReason === null &&
    !submitting;

  function updateParticipant(participantId: string, patch: Partial<EditableParticipant>) {
    if (patch.cards) {
      const participant = participants.find((candidate) => candidate.participantId === participantId);
      if (!participant) return;
      // Aggregate edits remain compatible, but new rows have no invented occurrence time.
      const own = cardEvents.filter((event) => event.participantId === participant.participantId);
      const next = (['YELLOW', 'RED'] as const).flatMap((card) => {
        const count = patch.cards![card === 'YELLOW' ? 'yellow' : 'red'];
        const existing = own.filter((event) => event.card === card);
        return Array.from({ length: count }, (_, i) => existing[i] ?? {
          id: randomUuid(), card, participantId: participant.participantId, sideId: participant.sideId,
        });
      });
      replaceCardEvents([...cardEvents.filter((event) => event.participantId !== participant.participantId), ...next]);
      return;
    }
    setParticipants((current) =>
      current.map((participant) =>
        participant.participantId === participantId ? { ...participant, ...patch } : participant,
      ),
    );
  }

  function replaceCardEvents(edited: EditableCardEvent[]) {
    const next = reconcileSendOffs(cardEvents, edited);
    setCardEvents(next);
    setParticipants((current) => current.map((participant) => ({
      ...participant, cards: cardsForParticipant(next, participant.participantId),
    })));
  }

  /** 기록(득점·도움·카드)이 있거나 득점·MVP 로 걸린 사람은 빼지 않는다 — 빼면 그 기록이 함께 사라진다. */
  function removalBlockedReason(participant: EditableParticipant): string | null {
    const hasStats = participant.goals > 0 || (participant.assists ?? 0) > 0 || participant.cards.yellow > 0 || participant.cards.red > 0;
    if (hasStats || goalEvents.some((event) => event.participantId === participant.participantId)) return '기록이 있는 선수는 기록을 먼저 지운 뒤 뺄 수 있어요.';
    if (mvpParticipantId === participant.participantId) return 'MVP로 선정된 선수는 MVP를 바꾼 뒤 뺄 수 있어요.';
    return null;
  }

  function removeParticipant(participantId: string) {
    setParticipants((current) => current.filter((participant) => participant.participantId !== participantId));
  }

  function addParticipant(participantId: string) {
    const candidate = addableCandidates.find((row) => row.participantId === participantId);
    if (!candidate) return;
    setParticipants((current) => [
      ...current,
      { participantId: candidate.participantId, sideId: candidate.sideId, started: true, goals: 0, assists: 0, fouls: 0, cards: { yellow: 0, red: 0 }, goalkeeper: false },
    ]);
    setCandidateToAdd('');
  }

  function replaceGoalEvents(next: GameResultGoalEventInput[]) {
    setGoalEvents(next);
    setHome(next.filter((event) => event.sideId === homeSideId).length);
    setAway(next.filter((event) => event.sideId === awaySideId).length);
    setParticipants((current) =>
      current.map((participant) => ({
        ...participant,
        goals: next.filter(
          (event) => !event.ownGoal && event.participantId === participant.participantId,
        ).length,
      })),
    );
  }

  if (!open) return null;

  const inline = presentation === 'inline';
  return (
    <>
    <div
      className={inline ? 'w-full' : 'tm-modal-scrim fixed inset-0 z-50 flex items-end justify-center bg-[var(--scrim-dark-32)] p-4 sm:items-center'}
      style={inline ? undefined : { paddingBottom: 'calc(16px + var(--v1-shell-safe-bottom, 0px))' }}
      onClick={inline ? undefined : (event) => {
        if (event.target === event.currentTarget) void requestDismiss();
      }}
    >
      <div
        ref={dialogRef}
        role={inline ? 'region' : 'dialog'}
        aria-modal={inline ? undefined : true}
        aria-labelledby={`${idPrefix}-title`}
        aria-describedby={`${idPrefix}-message`}
        className={
          inline
            ? 'flex w-full flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card-surface)]'
            : 'tm-modal-panel flex max-h-[90vh] w-full max-w-[640px] flex-col overflow-hidden rounded-2xl bg-[var(--card-surface)] shadow-[var(--shadow-modal)]'
        }
        onClick={inline ? undefined : (event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border)] px-6 py-4">
          <div className="min-w-0">
            <p id={`${idPrefix}-title`} className="mb-1 text-[length:var(--font-size-subhead)] font-bold text-[var(--text-strong)]">
              {title}
            </p>
            <p id={`${idPrefix}-message`} className="tm-text-caption leading-relaxed text-[var(--text-muted)]">
              {message}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void requestDismiss()}
            disabled={submitting}
            aria-label="닫기"
            className="-mr-2 -mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-soft)] hover:text-[var(--text-body)] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-soft)]/50 p-4">
            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-3">
              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex items-baseline justify-between gap-2">
                  <label htmlFor={`${idPrefix}-home`} className="tm-text-label shrink-0 whitespace-nowrap font-semibold text-[var(--text-strong)]">
                    홈 점수
                  </label>
                  {homeSide?.displayNameSnapshot ? (
                    <span className="min-w-0 truncate text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                      {homeSide.displayNameSnapshot}
                    </span>
                  ) : null}
                </div>
                <input
                  ref={firstFieldRef}
                  id={`${idPrefix}-home`}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  className={`${MODAL_FIELD_CONTROL} text-center text-[length:var(--font-size-subhead)] font-bold tabular-nums`}
                  aria-describedby={penaltyWarning ? warningId : undefined}
                  value={home}
                  onChange={(event) => setHome(toStatValue(event.target.value))}
                />
              </div>
              <span aria-hidden="true" className="pb-2 text-[length:var(--font-size-heading)] font-bold text-[var(--text-muted)]">
                :
              </span>
              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex items-baseline justify-between gap-2">
                  <label htmlFor={`${idPrefix}-away`} className="tm-text-label shrink-0 whitespace-nowrap font-semibold text-[var(--text-strong)]">
                    원정 점수
                  </label>
                  {awaySide?.displayNameSnapshot ? (
                    <span className="min-w-0 truncate text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                      {awaySide.displayNameSnapshot}
                    </span>
                  ) : null}
                </div>
                <input
                  id={`${idPrefix}-away`}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  className={`${MODAL_FIELD_CONTROL} text-center text-[length:var(--font-size-subhead)] font-bold tabular-nums`}
                  aria-describedby={penaltyWarning ? warningId : undefined}
                  value={away}
                  onChange={(event) => setAway(toStatValue(event.target.value))}
                />
              </div>
            </div>
          </div>

          {/* 경고일 뿐 차단이 아니다 -- 무효화된 결과의 재입력(VOID 재진입)은 정정과
              다른 계약이라 프론트가 무승부를 이유로 제출 자체를 막아서는 안 된다.
              그래서 이 블록은 `canSubmit` 에 관여하지 않는다.

              라이브 영역은 **문구와 함께 마운트되지 않고 항상 DOM 에 있어야** 한다 --
              다수의 스크린리더는 이미 존재하던 `role="status"` 영역의 *내용 변경*만
              읽어 주고, 내용과 함께 새로 삽입된 노드는 읽지 않는다. 조건부 마운트로
              두면 점수를 무승부로 바꾸는 순간의 경고를 시각장애 운영자가 듣지 못하고
              서버 409 로만 알게 된다(= 이 기능이 없애려던 바로 그 UX). 그래서 빈 문구일
              때도 노드를 남기고 텍스트만 토글한다. */}
          <p
            id={warningId}
            role="status"
            aria-live="polite"
            className="tm-text-caption text-[var(--orange700)]"
            style={{ margin: 0 }}
          >
            {penaltyWarning ?? ''}
          </p>

          {scoreChanged ? (
            <p className="tm-text-caption rounded-xl bg-[var(--tint-blue)] px-3 py-2 font-medium text-[var(--blue700)]">
              {/* 승부차기까지 넣어 읽어준다 -- 결선 무승부는 승부차기로만 승자가 갈리므로
                  정규시간 점수만 보여주면 diff 에서 정작 승자를 가른 값이 빠진다
                  (`lib/game-result-score.ts` 의 "보여주는 자리" 규약). */}
              점수 변경: {formatGameResultScoreWithPenalties(base.score)} →{' '}
              {formatGameResultScoreWithPenalties(draftScore)}
            </p>
          ) : null}

          {penaltiesAllowed ? (
            <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface-soft)]/40 p-4 space-y-3">
              <p className="tm-text-label font-semibold text-[var(--text-strong)]">
                승부차기 결과
              </p>
              <div className="grid grid-cols-2 gap-3">
                <StatNumberField id={`${idPrefix}-penalty-home`} label="홈 성공" value={penaltyHome} onValueChange={setPenaltyHome} />
                <StatNumberField id={`${idPrefix}-penalty-away`} label="원정 성공" value={penaltyAway} onValueChange={setPenaltyAway} />
                <StatNumberField id={`${idPrefix}-taken-home`} label="홈 시도" value={takenHome} onValueChange={setTakenHome} />
                <StatNumberField id={`${idPrefix}-taken-away`} label="원정 시도" value={takenAway} onValueChange={setTakenAway} />
              </div>
              <p className="tm-text-caption text-[var(--text-muted)]">시도 횟수에는 성공과 실패를 모두 포함해요. 기존 기록이 없으면 실제 횟수를 확인해 입력해 주세요.</p>
              {penaltyCountsChanged ? <p className="tm-text-caption font-medium text-[var(--blue700)]">
                승부차기 시도 횟수 변경: 홈 {initialPenalties?.takenHome ?? '기록 없음'} · 원정 {initialPenalties?.takenAway ?? '기록 없음'} → 홈 {takenHome ?? '미입력'}회 · 원정 {takenAway ?? '미입력'}회
              </p> : null}
              <fieldset className="pt-1">
                <legend className="tm-text-caption mb-2 text-[var(--text-muted)]">먼저 차는 팀</legend>
                <div className="flex gap-4">
                  {(['HOME', 'AWAY'] as const).map((sideKey) => (
                    <label key={sideKey} className="tm-text-caption flex min-h-11 items-center gap-2">
                      <input type="radio" name={`${idPrefix}-first-kick`} checked={firstKickSideKey === sideKey} onChange={() => setFirstKickSideKey(sideKey)} />
                      {sideKey === 'HOME' ? '홈' : '원정'}
                    </label>
                  ))}
                </div>
              </fieldset>
            </section>
          ) : null}

          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <p className="tm-text-label font-semibold text-[var(--text-strong)]">
                  득점 기록과 순서
                </p>
                <span className="rounded-full bg-[var(--surface-soft)] px-2 py-0.5 text-[length:var(--font-size-micro)] font-bold tabular-nums text-[var(--text-muted)]">
                  {goalEvents.length}골
                </span>
              </div>
              <button
                type="button"
                className="tm-tap-44 inline-flex min-h-9 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-strong)] transition-colors hover:bg-[var(--surface-soft)]"
                onClick={() => {
                  const scoringSide = sides.find((side) => side.sideKey === 'HOME') ?? sides[0];
                  if (!scoringSide) return;
                  replaceGoalEvents([
                    ...goalEvents,
                    {
                      id: randomUuid(),
                      sideId: scoringSide.id,
                      anonymous: true,
                      minute: 0,
                      ...(periods[0] ? { period: periods[0].number } : {}),
                      ownGoal: false,
                    },
                  ]);
                }}
              >
                득점 추가
              </button>
            </div>
            <div className="flex flex-col gap-3">
              {goalEvents.map((goal, index) => {
                const showPeriod = needsPeriodChoice(periodCount, periods.length);
                return (
                <div key={goal.id} className="rounded-2xl border border-[var(--border)] bg-[var(--surface-soft)]/40 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--border)]/70 pb-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex h-6 items-center rounded-md bg-[var(--surface-soft)] px-2 text-[length:var(--font-size-micro)] font-bold tabular-nums text-[var(--text-strong)]">
                        #{index + 1}
                      </span>
                      <span className="tm-text-caption font-semibold text-[var(--text-body)]">
                        {sideLabel(sides, goal.sideId)}
                      </span>
                      {goal.ownGoal ? (
                        <span className="rounded-md bg-[var(--tint-red)] px-2 py-0.5 text-[length:var(--font-size-micro)] font-semibold text-[var(--red700)]">
                          자책골
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        className="tm-tap-44 inline-flex h-8 items-center rounded-lg px-2 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)] transition-colors hover:bg-[var(--surface-soft)] disabled:cursor-not-allowed disabled:opacity-40"
                        disabled={index === 0}
                        onClick={() => {
                          const next = [...goalEvents];
                          [next[index - 1], next[index]] = [next[index], next[index - 1]];
                          replaceGoalEvents(next);
                        }}
                      >
                        위로
                      </button>
                      <button
                        type="button"
                        className="tm-tap-44 inline-flex h-8 items-center rounded-lg px-2 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)] transition-colors hover:bg-[var(--surface-soft)] disabled:cursor-not-allowed disabled:opacity-40"
                        disabled={index === goalEvents.length - 1}
                        onClick={() => {
                          const next = [...goalEvents];
                          [next[index], next[index + 1]] = [next[index + 1], next[index]];
                          replaceGoalEvents(next);
                        }}
                      >
                        아래로
                      </button>
                      <button
                        type="button"
                        className="tm-tap-44 inline-flex h-8 items-center rounded-lg border border-[var(--border)] bg-[var(--card-surface)] px-2 text-[length:var(--font-size-caption)] font-semibold text-[var(--red700)] transition-colors hover:bg-[var(--tint-red)]"
                        onClick={() => replaceGoalEvents(goalEvents.filter((_, itemIndex) => itemIndex !== index))}
                      >
                        삭제
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                    <div className="flex min-w-0 flex-col gap-1 sm:col-span-3">
                      <label className="tm-text-caption text-[var(--text-muted)]" htmlFor={`${idPrefix}-goal-${index}-side`}>득점 팀</label>
                      <select
                        id={`${idPrefix}-goal-${index}-side`}
                        aria-label={`${index + 1}번째 득점 팀`}
                        className={MODAL_SELECT_CONTROL}
                        value={goal.sideId}
                        onChange={(event) =>
                          replaceGoalEvents(goalEvents.map((item, itemIndex) =>
                            itemIndex === index
                              ? {
                                  ...item,
                                  sideId: event.target.value,
                                  participantId: undefined,
                                  anonymous: true,
                                }
                              : item,
                          ))
                        }
                      >
                        {sides.map((side) => <option key={side.id} value={side.id}>{sideLabel(sides, side.id)}</option>)}
                      </select>
                    </div>
                    <div className="flex min-w-0 flex-col gap-1 sm:col-span-9">
                      <label className="tm-text-caption text-[var(--text-muted)]" htmlFor={`${idPrefix}-goal-${index}-participant`}>득점 선수</label>
                      <select
                        id={`${idPrefix}-goal-${index}-participant`}
                        aria-label={`${index + 1}번째 득점 선수`}
                        className={MODAL_SELECT_CONTROL}
                        value={goal.participantId ?? ''}
                        onChange={(event) =>
                          replaceGoalEvents(goalEvents.map((item, itemIndex) =>
                            itemIndex === index
                              ? {
                                  ...item,
                                  participantId: event.target.value || undefined,
                                  anonymous: event.target.value ? undefined : true,
                                }
                              : item,
                          ))
                        }
                      >
                        <option value="">익명</option>
                        {participants.filter((participant) => participantFitsGoal(goal, participant)).map((participant) => (
                          <option key={participant.participantId} value={participant.participantId}>
                            {participantLabel(sides, participantNameMap, participant.participantId, participant.sideId)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className={`flex min-w-0 flex-col gap-1 ${showPeriod ? 'sm:col-span-4' : 'sm:col-span-6'}`}>
                      <label className="tm-text-caption text-[var(--text-muted)]" htmlFor={`${idPrefix}-goal-${index}-type`}>득점 유형</label>
                      <select
                        id={`${idPrefix}-goal-${index}-type`}
                        aria-label={`${index + 1}번째 득점 유형`}
                        className={MODAL_SELECT_CONTROL}
                        value={goal.ownGoal ? 'OWN_GOAL' : 'GOAL'}
                        onChange={(event) =>
                          replaceGoalEvents(goalEvents.map((item, itemIndex) =>
                            itemIndex === index
                              ? {
                                  ...item,
                                  ownGoal: event.target.value === 'OWN_GOAL',
                                  participantId: undefined,
                                  anonymous: true,
                                }
                              : item,
                          ))
                        }
                      >
                        <option value="GOAL">골</option>
                        <option value="OWN_GOAL">자책골</option>
                      </select>
                    </div>
                    <div className={`flex min-w-0 flex-col gap-1 ${showPeriod ? 'sm:col-span-4' : 'sm:col-span-6'}`}>
                      <label className="tm-text-caption text-[var(--text-muted)]" htmlFor={`${idPrefix}-goal-${index}-minute`}>득점 시간(분)</label>
                      <input
                        id={`${idPrefix}-goal-${index}-minute`}
                        aria-label={`${index + 1}번째 득점 시간(분)`}
                        type="number"
                        min={0}
                        className={`${MODAL_FIELD_CONTROL} tabular-nums`}
                        value={goal.minute ?? 0}
                        onChange={(event) =>
                          replaceGoalEvents(goalEvents.map((item, itemIndex) =>
                            itemIndex === index ? { ...item, minute: toStatValue(event.target.value) } : item,
                          ))
                        }
                      />
                    </div>
                    {!showPeriod ? null : (
                      <div className="flex min-w-0 flex-col gap-1 sm:col-span-4">
                        <label className="tm-text-caption text-[var(--text-muted)]" htmlFor={`${idPrefix}-goal-${index}-period`}>전·후반</label>
                        <select
                          id={`${idPrefix}-goal-${index}-period`}
                          aria-label={`${index + 1}번째 득점 전·후반`}
                          className={MODAL_SELECT_CONTROL}
                          value={goal.period ?? ''}
                          onChange={(event) =>
                            replaceGoalEvents(goalEvents.map((item, itemIndex) =>
                              itemIndex === index
                                ? {
                                    ...item,
                                    ...(event.target.value
                                      ? { period: Number(event.target.value) }
                                      : { period: undefined }),
                                  }
                                : item,
                            ))
                          }
                        >
                          <option value="">선택 안 함</option>
                          {periods.map((period) => (
                            <option key={period.number} value={period.number}>
                              {periodLabel(period.number, periodCount, singleExtra)}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                </div>
                );
              })}
              {goalEvents.length === 0 ? (
                <p className="tm-text-caption rounded-xl bg-[var(--surface-soft)]/50 px-3 py-3 text-[var(--text-muted)]">
                  {(base.goalEvents ?? []).length === 0
                    ? '득점 기록 없이 점수만 확정된 경기예요. 점수만 고쳐도 되고, 득점자를 알면 득점을 추가해 주세요.'
                    : '등록된 득점이 없어요.'}
                </p>
              ) : null}
            </div>
          </section>

          <CardTimelineEditor
            events={cardEvents}
            participants={participants.map((participant) => ({
              participantId: participant.participantId, sideId: participant.sideId,
              label: participantLabel(sides, participantNameMap, participant.participantId, participant.sideId),
            }))}
            periods={periods}
            periodCount={periodCount}
            singleExtra={singleExtra}
            problems={cardProblems}
            onChange={replaceCardEvents}
          />
          {cardEventsChanged ? (
            <p className="tm-text-caption mb-3 text-[var(--blue700)]">카드 기록 변경: {cardEvents.length}건으로 저장해요.</p>
          ) : null}

          <section className="mb-5">
            <div className="mb-1 flex items-center justify-between gap-2">
              <button
                type="button"
                aria-expanded={participantsExpanded}
                onClick={() => setParticipantsExpanded((open) => !open)}
                className="-ml-1 flex min-h-[44px] items-center gap-2 rounded-lg px-1 text-[var(--text-strong)] hover:bg-[var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
              >
                <span className="text-[length:var(--font-size-label)] font-semibold">
                  참가자별 기록 ({participants.length}명)
                </span>
                {modifiedParticipantCount > 0 ? (
                  <span className="tm-on-tint rounded-full bg-[var(--tint-blue)] px-2 py-0.5 text-[length:var(--font-size-caption)] font-semibold text-[var(--blue700)]">
                    변경 {modifiedParticipantCount}명
                  </span>
                ) : null}
                <ChevronDown
                  size={16}
                  aria-hidden="true"
                  className={`text-[var(--text-muted)] transition-transform ${participantsExpanded ? 'rotate-180' : ''}`}
                />
              </button>
            </div>
            <p className="tm-text-caption mb-2 text-[var(--text-muted)]">
              여기 있는 선수가 이 경기에 출전한 것으로 기록돼요. 안 뛴 선수는 빼고, 빠진 선수는 아래에서 추가해 주세요.
            </p>
            {participantsExpanded ? (
              <>
                {homeSideId && awaySideId ? (
                  <div role="tablist" aria-label="참가자 팀 필터" className="mb-3 flex gap-1 rounded-xl bg-[var(--surface-soft)] p-1">
                    {([
                      ['ALL', '전체'],
                      ['HOME', '홈'],
                      ['AWAY', '원정'],
                    ] as const).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={participantSideFilter === key}
                        onClick={() => setParticipantSideFilter(key)}
                        className={`flex min-h-[44px] flex-1 items-center justify-center rounded-lg px-2 transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 ${
                          participantSideFilter === key
                            ? 'bg-[var(--card-surface)] text-[var(--text-strong)] shadow-[var(--shadow-card)]'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-body)]'
                        }`}
                      >
                        <span className="text-[length:var(--font-size-caption)] font-semibold">{label}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
                <div className="mb-3 flex flex-col gap-3">
                  {filteredParticipants.map((participant) => {
                    const label = participantLabel(sides, participantNameMap, participant.participantId, participant.sideId);
                    const blockedReason = removalBlockedReason(participant);
                    const pid = participant.participantId;
                    return (
                    <fieldset key={pid} className="m-0 min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] p-3">
                      <legend className="tm-text-caption px-1 font-semibold">
                        {label}
                      </legend>
                      <div className="mb-1 flex items-center justify-end gap-2">
                        {blockedReason ? (
                          <span className="tm-text-caption text-[var(--text-muted)]">{blockedReason}</span>
                        ) : null}
                        <button
                          type="button"
                          className="tm-btn tm-btn-sm tm-btn-neutral min-h-[44px]"
                          aria-label={`${label} 출전 기록에서 빼기`}
                          disabled={blockedReason !== null}
                          onClick={() => removeParticipant(pid)}
                        >
                          빼기
                        </button>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <StatNumberField
                          id={`${idPrefix}-p-${pid}-goals`}
                          label="득점"
                          value={participant.goals}
                          onValueChange={(goals) => updateParticipant(pid, { goals })}
                        />
                        {/* 어시스트·파울은 서버 `GameResultParticipantDto` 가 이미 받는 필드인데
                            이 폼에 입력란이 없어서, 확정 후 값을 고칠 유일한 통로(정정)가
                            오히려 값을 0으로 지우고 있었다. */}
                        <StatNumberField
                          id={`${idPrefix}-p-${pid}-assists`}
                          label="어시스트"
                          value={participant.assists}
                          onValueChange={(assists) => updateParticipant(pid, { assists })}
                        />
                        <StatNumberField
                          id={`${idPrefix}-p-${pid}-fouls`}
                          label="파울"
                          value={participant.fouls}
                          onValueChange={(fouls) => updateParticipant(pid, { fouls })}
                        />
                        <StatNumberField
                          id={`${idPrefix}-p-${pid}-minutes`}
                          label="출전(분)"
                          value={participant.minutesPlayed}
                          onValueChange={(minutesPlayed) => updateParticipant(pid, { minutesPlayed })}
                        />
                        <StatNumberField
                          id={`${idPrefix}-p-${pid}-yellow`}
                          label="경고"
                          value={participant.cards.yellow}
                          onValueChange={(yellow) =>
                            updateParticipant(pid, { cards: { ...participant.cards, yellow } })
                          }
                        />
                        <StatNumberField
                          id={`${idPrefix}-p-${pid}-red`}
                          label="퇴장"
                          value={participant.cards.red}
                          onValueChange={(red) => updateParticipant(pid, { cards: { ...participant.cards, red } })}
                        />
                      </div>
                      {cardEvents.some((event) => event.accumulated && event.participantId === pid) ? (
                        <p className="tm-text-caption break-keep text-[var(--text-body)]">옐로 2장이라 퇴장이 함께 들어가요.</p>
                      ) : null}
                      <label className="tm-text-caption flex min-h-[44px] items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={participant.goalkeeper}
                          onChange={(event) => updateParticipant(pid, { goalkeeper: event.target.checked })}
                        />
                        골키퍼
                      </label>
                    </fieldset>
                    );
                  })}
                </div>
              </>
            ) : null}
          </section>

          {addableCandidates.length > 0 ? (
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1 space-y-2">
                <label htmlFor={`${idPrefix}-add-participant`} className="tm-text-label block font-semibold text-[var(--text-strong)]">
                  출전 선수 추가
                </label>
                <select
                  id={`${idPrefix}-add-participant`}
                  className={MODAL_SELECT_CONTROL}
                  value={candidateToAdd}
                  onChange={(event) => setCandidateToAdd(event.target.value)}
                >
                  <option value="">선수 선택</option>
                  {addableCandidates.map((candidate) => (
                    <option key={candidate.participantId} value={candidate.participantId}>
                      {participantLabel(sides, participantNameMap, candidate.participantId, candidate.sideId)}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                className="tm-btn tm-btn-md tm-btn-neutral min-h-11 rounded-xl"
                disabled={candidateToAdd === ''}
                onClick={() => addParticipant(candidateToAdd)}
              >
                추가
              </button>
            </div>
          ) : null}

          {participantDiffs.length > 0 || addedCount > 0 || removedCount > 0 ? (
            <p className="tm-text-caption font-medium text-[var(--blue700)]">
              {[
                participantDiffs.length > 0 ? `참가자 기록 변경: ${participantDiffs.length}명` : null,
                addedCount > 0 ? `출전 추가: ${addedCount}명` : null,
                removedCount > 0 ? `출전 제외: ${removedCount}명` : null,
              ].filter(Boolean).join(' · ')}
            </p>
          ) : null}

          <div className="space-y-2">
            <label htmlFor={`${idPrefix}-mvp`} className="tm-text-label block font-semibold text-[var(--text-strong)]">
              MVP (선택)
            </label>
            <select
              id={`${idPrefix}-mvp`}
              className={MODAL_SELECT_CONTROL}
              value={mvpParticipantId}
              onChange={(event) => setMvpParticipantId(event.target.value)}
            >
              <option value="">선정 안 함</option>
              {participants.map((participant) => (
                <option key={participant.participantId} value={participant.participantId}>
                  {participantLabel(sides, participantNameMap, participant.participantId, participant.sideId)}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <label htmlFor={`${idPrefix}-reason`} className="tm-text-label block font-semibold text-[var(--text-strong)]">
              {reasonLabel}
            </label>
            <textarea
              id={`${idPrefix}-reason`}
              rows={3}
              className={`${MODAL_FIELD_CONTROL} min-h-[76px] resize-y py-3`}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="사유를 입력해 주세요"
            />
          </div>

          {errorMessage ? (
            <p role="alert" className="tm-text-caption font-medium text-[var(--red700)]">
              {errorMessage}
            </p>
          ) : null}
        </div>

        {submitBlockedReason ? (
          <p
            id={timelineMismatchId}
            role="alert"
            className="shrink-0 break-keep border-t border-[var(--border)] bg-[var(--tint-red)] px-6 py-3 text-[length:var(--font-size-caption)] font-medium text-[var(--red700)]"
          >
            {submitBlockedReason}
          </p>
        ) : null}

        {submitHint ? (
          <p className="tm-text-caption shrink-0 border-t border-[var(--border)] bg-[var(--surface-soft)]/50 px-6 py-2 text-[var(--text-muted)]">
            {submitHint}
          </p>
        ) : null}

        <div className="flex shrink-0 gap-3 border-t border-[var(--border)] bg-[var(--card-surface)] px-6 py-4">
          <button
            type="button"
            className="tm-btn tm-btn-md tm-btn-neutral min-h-11 flex-1 rounded-xl"
            onClick={onCancel}
            disabled={submitting}
          >
            취소
          </button>
          <button
            type="button"
            className="tm-btn tm-btn-md tm-btn-primary min-h-11 flex-1 rounded-xl"
            disabled={!canSubmit}
            aria-describedby={submitBlockedReason ? timelineMismatchId : undefined}
            aria-busy={submitting ? 'true' : undefined}
            onClick={() => {
              if (!canSubmit) return;
              onConfirm({
                // `draftScore`는 허용 키(`home`/`away`/`penalties?`)만 담은 직접 리터럴이다
                // (조립부 주석 참고). `base.score`(서버 스냅샷)를 그대로 넘기거나 spread하면
                // `goals`/`penalty`/`incomplete`/`provenance`/`regulation` 같은 여분 필드가
                // 함께 딸려가 서버 `GameScoreDto`의 `forbidNonWhitelisted`에 걸려
                // `400 VALIDATION_ERROR`가 난다(알파 실측). 단 `penalties`는 여분 필드가
                // 아니라 **허용 필드**다 -- 결선 무승부는 승부차기로만 승자가 갈리므로,
                // 서버가 받아 주는 상태(`penaltiesAllowed`)에서는 반드시 실어 보낸다.
                score: draftScore,
                ...(scoreOnly ? {} : { goalEvents }),
                actualParticipants: participants.map((participant) => ({
                  ...participant, cards: cardsForParticipant(cardEvents, participant.participantId),
                })),
                ...(mvpParticipantId ? { mvpParticipantId } : {}),
                reason: trimmedReason,
              });
            }}
          >
            {submitting ? '처리 중…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
    {DiscardConfirmModal}
    </>
  );
}
