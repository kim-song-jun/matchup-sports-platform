'use client';

import { isSoccerSportCode } from '@/lib/sport-code';
import { useImperativeHandle, useMemo } from 'react';
import { SixTeamModeField } from '@/components/admin/bracket-canvas/six-team-mode-field';
import { TeamFoulPublicSwitch } from '@/components/admin/team-foul-public-switch';
import {
  PeriodSettingsFields,
  periodSummaryText,
  usePeriodSettingsDraft,
} from '@/components/admin/tournament-period-settings-editor';
import { deciderSummaryText } from '@/lib/match-decider';
import { SixTeamOrderEditor } from '@/components/admin/tournaments/six-team-order-editor';
import { StageTieBreakSettings } from '@/components/admin/tournaments/stage-tie-break-settings';
import { TieBreakPresetPicker } from '@/components/admin/tournaments/tie-break-preset-picker';
import type { TournamentPeriodPhase } from '@/hooks/use-tournament-period-settings';
import { useV1AdminBracket, useV1AdminTournament, useV1LineupSizeOptions } from '@/hooks/admin/use-v1-admin-tournaments';
import { josa } from '@/lib/korean';
import { saveStep } from '@/lib/sequential-save';
import { DEFAULT_TEAM_FOUL_THRESHOLD, parseTeamFoulThresholdInput, resolveTeamFoulThreshold, TEAM_FOUL_THRESHOLD_ERROR, TEAM_FOUL_THRESHOLD_HINT } from '@/lib/team-foul-counter';
import { TOURNAMENT_PERIOD_PHASES, tournamentPeriodPhaseShortLabel } from '@/lib/tournament-period-phases';
import {
  DEFAULT_SIX_TEAM_DIRECT_FINAL_ORDER,
  DEFAULT_TOURNAMENT_TIE_BREAK_ORDER,
  formatTournamentTieBreakRule,
  sameSixTeamOrder,
  sameTieBreakOrder,
  tieBreakOrderName,
  tieBreakOrderOf,
} from '@/lib/tournament-tie-break';
import type { V1SixTeamCriterion, V1SubstitutionMode, V1SubstitutionRule, V1SubstitutionStage, V1Tournament, V1TournamentTieBreakOrder, V1UpdateTournamentPayload } from '@/types/api';
import { useTournamentAdmin } from '../tournament-admin-context';
import { substitutionPolicyLabel } from '../tournament-detail-shared';
import { ChoiceButtons, DEFAULT_BADGE, FormGroup, SPORT_DEFAULT_BADGE, TextField, infoFieldId, useSectionDraft } from './form-kit';
import {
  SUBSTITUTION_STAGE_LABEL,
  SubstitutionRuleFields,
  parseRuleDraft,
  sameRule,
  substitutionRuleFieldIds,
  toRuleDraft,
  type SubstitutionRuleDraft,
} from './substitution-rule-fields';
import type { InfoSectionDefinition, InfoSectionFormProps, InfoSummaryRow } from './types';

const SUSPENSION_ERROR = '출전정지 기준은 1~20 사이의 정수로 적어 주세요.';
const SUBSTITUTION_LABEL: Record<V1SubstitutionMode, string> = { limited: '횟수 제한', rolling: '자유 교체' };
const SIX_TEAM_MODE_NAME = { on: '6강 · 승리팀 중 1팀 결승 직행', off: '일반 토너먼트' };

const isStarted = (tournament: V1Tournament) => tournament.status === 'in_progress' || tournament.status === 'completed';
const isSixTeamEligible = (tournament: V1Tournament) => tournament.format === 'knockout' && tournament.teamCount === 6;
const numberText = (value: number | null | undefined) => (value === null || value === undefined ? '' : String(value));

/** 비우면 null(적용 안 함). 숫자가 아니거나 범위 밖이면 저장을 막는다 — 오타가 조용히 「끔」 으로 가지 않게. */
function parseSuspension(raw: string): number | null | 'invalid' {
  if (!raw.trim()) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 20 ? parsed : 'invalid';
}

interface RulesDraft {
  lineupMaxPlayers: number | null;
  substitutionMode: V1SubstitutionMode | null;
  maxSubstitutions: string;
  maxSubstitutionWindows: string;
  halftimeSubstitutionFree: boolean;
  /** 단계마다 따로 정한 규칙. `null` 이면 위 공통 값을 따른다. */
  groupSubstitution: SubstitutionRuleDraft | null;
  knockoutSubstitution: SubstitutionRuleDraft | null;
  tieBreakOrder: V1TournamentTieBreakOrder;
  sixTeamMode: boolean;
  sixTeamOrder: V1SixTeamCriterion[];
  yellowLimit: string;
  redSuspension: string;
  teamFoulThreshold: string;
  /** 진행 중인 경기의 팀 파울을 관전 화면에 보여줄지 — 기본값은 꺼짐(false). */
  showTeamFouls: boolean;
}

const toDraft = (tournament: V1Tournament): RulesDraft => ({
  lineupMaxPlayers: tournament.lineupMaxPlayers,
  substitutionMode: tournament.substitutionMode,
  maxSubstitutions: numberText(tournament.maxSubstitutions),
  maxSubstitutionWindows: numberText(tournament.maxSubstitutionWindows),
  halftimeSubstitutionFree: tournament.halftimeSubstitutionFree ?? false,
  groupSubstitution: tournament.substitutionStageRules?.group ? toRuleDraft(tournament.substitutionStageRules.group) : null,
  knockoutSubstitution: tournament.substitutionStageRules?.knockout ? toRuleDraft(tournament.substitutionStageRules.knockout) : null,
  tieBreakOrder: tieBreakOrderOf(tournament),
  sixTeamMode: tournament.sixTeamMode ?? false,
  sixTeamOrder: [...(tournament.sixTeamDirectFinalOrder ?? DEFAULT_SIX_TEAM_DIRECT_FINAL_ORDER)],
  yellowLimit: numberText(tournament.yellowAccumulationLimit),
  redSuspension: numberText(tournament.redCardSuspensionMatches),
  teamFoulThreshold: numberText(tournament.teamFoulThreshold),
  showTeamFouls: tournament.showTeamFouls ?? false,
});

const noteCls = 'text-[length:var(--font-size-caption)] text-[var(--text-muted)]';

function RulesForm({ base, disabled, ref, onDirtyChange, leaveLinkClick }: InfoSectionFormProps) {
  const { showToast, basePath } = useTournamentAdmin();
  const { data: bracket } = useV1AdminBracket(base.id);
  const stagePhases = useMemo(() => {
    const inBracket = new Set(bracket?.groups.map((group) => group.phase));
    return TOURNAMENT_PERIOD_PHASES.map((option) => option.value).filter((phase): phase is TournamentPeriodPhase => inBracket.has(phase));
  }, [bracket]);
  const periods = usePeriodSettingsDraft({ tournamentId: base.id, stagePhases });
  const { draft, set, fail, errorFor } = useSectionDraft(base, toDraft, onDirtyChange, periods.dirty);
  const options = useV1LineupSizeOptions(base.sportId);
  // 단계마다 다른 순서는 고르는 즉시 저장되고 저장마다 단계 구성 revision 이 오른다 — 이 칸만 살아 있는 대회를 본다.
  const { data: live } = useV1AdminTournament(base.id);
  const stageTieBreak = live?.stageTieBreak ?? base.stageTieBreak;
  const stagePlanRevision = live?.stagePlanRevision ?? base.stagePlanRevision ?? 0;

  const started = isStarted(base);
  const sixTeamEligible = isSixTeamEligible(base);
  const showTieBreak = base.format !== 'knockout';
  // 저장된 방식이 횟수 제한이면 교체 규칙은 따로 저장한다(대회가 시작된 뒤에도 바꿀 수 있다).
  const savedLimited = base.substitutionMode === 'limited';
  const editRules = savedLimited && draft.substitutionMode === 'limited';
  const stages: V1SubstitutionStage[] = [
    ...(base.format === 'knockout' ? [] : ['group' as const]),
    ...(base.format === 'league' ? [] : ['knockout' as const]),
  ];
  const defaultRuleDraft: SubstitutionRuleDraft = {
    maxSubstitutions: draft.maxSubstitutions,
    maxSubstitutionWindows: draft.maxSubstitutionWindows,
    halftimeSubstitutionFree: draft.halftimeSubstitutionFree,
  };
  const setDefaultRule = (next: SubstitutionRuleDraft) => {
    if (next.maxSubstitutions !== draft.maxSubstitutions) set('maxSubstitutions', next.maxSubstitutions);
    if (next.maxSubstitutionWindows !== draft.maxSubstitutionWindows) set('maxSubstitutionWindows', next.maxSubstitutionWindows);
    if (next.halftimeSubstitutionFree !== draft.halftimeSubstitutionFree) set('halftimeSubstitutionFree', next.halftimeSubstitutionFree);
  };
  const ids = {
    yellowLimit: infoFieldId('yellowAccumulationLimit'),
    redSuspension: infoFieldId('redCardSuspensionMatches'),
    teamFoulThreshold: infoFieldId('teamFoulThreshold'),
  };

  useImperativeHandle(ref, () => ({
    buildSteps(ctx) {
      if (periods.invalid) return fail(periods.invalid.fieldId, periods.invalid.message);

      const changes: Omit<V1UpdateTournamentPayload, 'expectedVersion'> = {};
      if (!started) {
        if (draft.lineupMaxPlayers !== null && draft.lineupMaxPlayers !== base.lineupMaxPlayers) {
          changes.lineupMaxPlayers = draft.lineupMaxPlayers;
        }
        if (draft.substitutionMode !== null && draft.substitutionMode !== base.substitutionMode) {
          changes.substitutionMode = draft.substitutionMode;
        }
        // 자유 교체에서 횟수 제한으로 바꿀 때만 방식과 함께 보낸다. 자유 교체에는 횟수가 없다 — 보내면 서버가 거절한다.
        if (!savedLimited && draft.substitutionMode === 'limited') {
          const parsed = parseRuleDraft(defaultRuleDraft, substitutionRuleFieldIds('default'));
          if (!parsed.ok) return fail(parsed.fieldId, parsed.message);
          const { rule } = parsed;
          if (rule.maxSubstitutions !== base.maxSubstitutions) changes.maxSubstitutions = rule.maxSubstitutions ?? undefined;
          if (rule.maxSubstitutionWindows !== (base.maxSubstitutionWindows ?? null)) changes.maxSubstitutionWindows = rule.maxSubstitutionWindows;
          if (rule.halftimeSubstitutionFree !== (base.halftimeSubstitutionFree ?? false)) changes.halftimeSubstitutionFree = rule.halftimeSubstitutionFree;
        }
      }

      const ruleSaves: Array<{ scope: 'default' | V1SubstitutionStage; rule?: V1SubstitutionRule }> = [];
      if (editRules) {
        const parsedDefault = parseRuleDraft(defaultRuleDraft, substitutionRuleFieldIds('default'));
        if (!parsedDefault.ok) return fail(parsedDefault.fieldId, parsedDefault.message);
        const savedDefault: V1SubstitutionRule = {
          maxSubstitutions: base.maxSubstitutions,
          maxSubstitutionWindows: base.maxSubstitutionWindows ?? null,
          halftimeSubstitutionFree: base.halftimeSubstitutionFree ?? false,
        };
        if (!sameRule(parsedDefault.rule, savedDefault)) ruleSaves.push({ scope: 'default', rule: parsedDefault.rule });
        for (const stage of stages) {
          const saved = base.substitutionStageRules?.[stage] ?? null;
          const edited = draft[`${stage}Substitution`];
          if (edited === null) {
            if (saved) ruleSaves.push({ scope: stage });
            continue;
          }
          const parsed = parseRuleDraft(edited, substitutionRuleFieldIds(stage));
          if (!parsed.ok) return fail(parsed.fieldId, parsed.message);
          if (!saved || !sameRule(parsed.rule, saved)) ruleSaves.push({ scope: stage, rule: parsed.rule });
        }
      }

      // 바뀐 때만 보낸다 — 결과가 확정돼 순서가 잠긴 대회에서 다른 칸만 고칠 때 걸리지 않게. 기본 순서는 null(되돌리기)이다.
      if (showTieBreak && !sameTieBreakOrder(draft.tieBreakOrder, tieBreakOrderOf(base))) {
        changes.tieBreakOrder = sameTieBreakOrder(draft.tieBreakOrder, DEFAULT_TOURNAMENT_TIE_BREAK_ORDER) ? null : draft.tieBreakOrder;
      }
      if (sixTeamEligible) {
        if (draft.sixTeamMode !== (base.sixTeamMode ?? false)) changes.sixTeamMode = draft.sixTeamMode;
        const savedOrder = base.sixTeamDirectFinalOrder ?? DEFAULT_SIX_TEAM_DIRECT_FINAL_ORDER;
        if (draft.sixTeamMode && !sameSixTeamOrder(draft.sixTeamOrder, savedOrder)) {
          changes.sixTeamDirectFinalOrder = sameSixTeamOrder(draft.sixTeamOrder, DEFAULT_SIX_TEAM_DIRECT_FINAL_ORDER) ? null : draft.sixTeamOrder;
        }
      }

      const yellowLimit = parseSuspension(draft.yellowLimit);
      if (yellowLimit === 'invalid') return fail(ids.yellowLimit, SUSPENSION_ERROR);
      const redSuspension = parseSuspension(draft.redSuspension);
      if (redSuspension === 'invalid') return fail(ids.redSuspension, SUSPENSION_ERROR);
      const teamFoulThreshold = parseTeamFoulThresholdInput(draft.teamFoulThreshold);
      if (teamFoulThreshold === 'invalid') return fail(ids.teamFoulThreshold, TEAM_FOUL_THRESHOLD_ERROR);
      // 비운 칸은 null 을 명시적으로 보낸다 — 안 보내면 서버가 「안 건드림」 으로 읽어 한 번 켠 기준을 끌 수 없다.
      if (yellowLimit !== (base.yellowAccumulationLimit ?? null)) changes.yellowAccumulationLimit = yellowLimit;
      if (redSuspension !== (base.redCardSuspensionMatches ?? null)) changes.redCardSuspensionMatches = redSuspension;
      if (teamFoulThreshold !== (base.teamFoulThreshold ?? null)) changes.teamFoulThreshold = teamFoulThreshold;
      // 관전 화면 팀 파울 표시 — 바뀐 때만 보낸다. 팀 파울 기준처럼 대회가 시작된 뒤에도 바꿀 수 있다.
      if (draft.showTeamFouls !== (base.showTeamFouls ?? false)) changes.showTeamFouls = draft.showTeamFouls;

      const steps = periods.buildSteps(ctx.patchPeriods);
      for (const change of ruleSaves) {
        const label = change.scope === 'default' ? '교체' : `${SUBSTITUTION_STAGE_LABEL[change.scope]} 교체`;
        steps.push(saveStep(`substitution-${change.scope}`, label, change, () => ctx.patchSubstitutionRules(change)));
      }
      if (Object.keys(changes).length > 0) {
        steps.push(saveStep('rules', '경기 규칙', changes, () => ctx.patchTournament(changes)));
      }
      return { ok: true, steps };
    },
  }));

  /** 선택지를 못 쓰는 이유 — 쓸 수 있으면 null. */
  const optionsNote = (subject: '출전 인원' | '교체', current: string | null): { text: string; tone: 'muted' | 'warning' | 'error' } | null => {
    const now = current ? ` 지금 ${current}.` : '';
    if (started) {
      const what = subject === '출전 인원' ? '출전 인원을' : '교체 방식을';
      return { text: `대회가 시작된 뒤에는 ${what} 바꿀 수 없어요.${now}`, tone: 'warning' };
    }
    if (options.isPending) return { text: '선택지를 불러오는 중이에요…', tone: 'muted' };
    if (options.isError || !options.data) {
      return { text: `${subject} 선택지를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.${now}`, tone: 'error' };
    }
    if (!options.data.supported) {
      return { text: `이 종목은 아직 ${subject === '출전 인원' ? '출전 인원을' : '교체 방식을'} 고를 수 없어요.`, tone: 'muted' };
    }
    return null;
  };
  const noteToneCls = { muted: 'text-[var(--text-muted)]', warning: 'text-[var(--orange700)]', error: 'text-[var(--red700)]' };
  const lineupNote = optionsNote('출전 인원', base.lineupMaxPlayers !== null ? `${base.lineupMaxPlayers}명이에요` : null);
  const substitutionNote = optionsNote(
    '교체',
    base.substitutionMode !== null
      ? josa(substitutionPolicyLabel(base.substitutionMode, base.maxSubstitutions, base.maxSubstitutionWindows, base.halftimeSubstitutionFree), ['이에요', '예요'])
      : null,
  );
  const lineupIsDefault = options.data?.defaultMaxPlayers != null && draft.lineupMaxPlayers === options.data.defaultMaxPlayers;

  return (
    <div>
      <FormGroup title="출전 인원" badge={lineupIsDefault ? SPORT_DEFAULT_BADGE : undefined} hint="한 경기에 동시에 뛰는 인원이에요(골키퍼 포함).">
        {lineupNote ? (
          <p className={`text-[length:var(--font-size-caption)] ${noteToneCls[lineupNote.tone]}`}>{lineupNote.text}</p>
        ) : (
          <ChoiceButtons
            label="출전 인원"
            options={(options.data?.options ?? []).map((value) => ({ value, label: `${value}명` }))}
            value={draft.lineupMaxPlayers}
            onChange={(value) => set('lineupMaxPlayers', value)}
            disabled={disabled}
          />
        )}
      </FormGroup>

      <FormGroup title="경기 시간">
        <PeriodSettingsFields
          draft={periods}
          disabled={disabled}
          stagePlan={base.stagePlan}
          compositionLink={basePath ? { href: `${basePath}/bracket`, onClick: leaveLinkClick(`${basePath}/bracket`) } : undefined}
        />
      </FormGroup>

      <FormGroup title="교체" hint="자유 교체는 나간 선수도 다시 들어갈 수 있어요.">
        <div className="flex flex-col gap-3">
          {substitutionNote ? (
            <p className={`text-[length:var(--font-size-caption)] ${noteToneCls[substitutionNote.tone]}`}>{substitutionNote.text}</p>
          ) : (
            <ChoiceButtons
              label="교체"
              options={(options.data?.substitutionModes ?? []).map((mode) => ({ value: mode, label: SUBSTITUTION_LABEL[mode] }))}
              value={draft.substitutionMode}
              onChange={(mode) => {
                set('substitutionMode', mode);
                if (mode === 'limited' && draft.maxSubstitutions === '') {
                  set('maxSubstitutions', numberText(options.data?.defaultMaxSubstitutions));
                }
              }}
              disabled={disabled}
            />
          )}
          {editRules || (!substitutionNote && draft.substitutionMode === 'limited') ? (
            <SubstitutionRuleFields scope="default" value={defaultRuleDraft} onChange={setDefaultRule} disabled={disabled} errorFor={errorFor} />
          ) : null}
          {editRules ? (
            <div className="flex flex-col">
              {stages.map((stage) => {
                const edited = draft[`${stage}Substitution`];
                const name = SUBSTITUTION_STAGE_LABEL[stage];
                return (
                  <div key={stage} role="group" aria-label={`${name} 교체`} className="flex flex-col gap-3 border-t border-[var(--border)] py-2">
                    <div className="flex min-h-[44px] items-center justify-between gap-2">
                      <div>
                        <p className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)]">{name}</p>
                        <p className={noteCls}>{edited === null ? '위 값 그대로' : '따로 정함'}</p>
                      </div>
                      <button
                        type="button"
                        className="min-h-[44px] rounded-lg px-3 text-[length:var(--font-size-label)] font-semibold text-[var(--blue700)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue500)] disabled:cursor-not-allowed"
                        aria-label={edited === null ? `${name} 교체 바꾸기` : `${name} 교체 위 값 따르기`}
                        onClick={() => set(`${stage}Substitution`, edited === null ? { ...defaultRuleDraft } : null)}
                        disabled={disabled}
                      >
                        {edited === null ? '바꾸기' : '위 값 따르기'}
                      </button>
                    </div>
                    {edited !== null ? (
                      <SubstitutionRuleFields
                        scope={stage}
                        value={edited}
                        onChange={(next) => set(`${stage}Substitution`, next)}
                        disabled={disabled}
                        errorFor={errorFor}
                      />
                    ) : null}
                  </div>
                );
              })}
              {started ? <p className={noteCls}>바꾼 값은 아직 시작하지 않은 경기부터 적용돼요.</p> : null}
            </div>
          ) : null}
        </div>
      </FormGroup>

      {showTieBreak ? (
        <FormGroup>
          <TieBreakPresetPicker
            order={draft.tieBreakOrder}
            onChange={(order) => set('tieBreakOrder', order)}
            disabled={disabled}
            lockedReason={base.tieBreakOrderBlockedReason ?? null}
          />
          {stageTieBreak ? (
            <div className="mt-4">
              <StageTieBreakSettings
                tournamentId={base.id}
                stageTieBreak={stageTieBreak}
                stagePlanRevision={stagePlanRevision}
                canWrite={!disabled}
                showToast={showToast}
              />
            </div>
          ) : null}
        </FormGroup>
      ) : null}

      {sixTeamEligible ? (
        <FormGroup>
          <div className="flex flex-col gap-4">
            <SixTeamModeField
              eligible
              value={draft.sixTeamMode}
              onChange={(value) => set('sixTeamMode', value)}
              disabled={disabled || Boolean(base.sixTeamBracket)}
            />
            {draft.sixTeamMode ? (
              <SixTeamOrderEditor
                order={draft.sixTeamOrder}
                onChange={(order) => set('sixTeamOrder', order)}
                disabled={disabled}
                lockedReason={base.sixTeamDirectFinalOrderBlockedReason ?? null}
              />
            ) : null}
          </div>
        </FormGroup>
      ) : null}

      <FormGroup title="징계">
        <div className="flex flex-col gap-4">
          <TextField
            id={ids.yellowLimit}
            label="경고 누적 출전정지"
            unit="장"
            inputMode="numeric"
            value={draft.yellowLimit}
            onChange={(value) => set('yellowLimit', value)}
            disabled={disabled}
            placeholder="없음"
            hint="이만큼 쌓이면 다음 1경기를 쉬어요. 비우면 적용하지 않아요."
            error={errorFor(ids.yellowLimit)}
          />
          <TextField
            id={ids.redSuspension}
            label="퇴장 출전정지"
            unit="경기"
            inputMode="numeric"
            value={draft.redSuspension}
            onChange={(value) => set('redSuspension', value)}
            disabled={disabled}
            placeholder="없음"
            hint="퇴장 1번에 쉬는 경기 수예요. 비우면 적용하지 않아요."
            error={errorFor(ids.redSuspension)}
          />
          {isSoccerSportCode(base.sportCode) ? null : (
            <>
              <TextField
                id={ids.teamFoulThreshold}
                label="팀 파울 기준"
                unit="개"
                inputMode="numeric"
                value={draft.teamFoulThreshold}
                onChange={(value) => set('teamFoulThreshold', value)}
                disabled={disabled}
                placeholder={String(DEFAULT_TEAM_FOUL_THRESHOLD)}
                hint={`${TEAM_FOUL_THRESHOLD_HINT} 비우면 ${DEFAULT_TEAM_FOUL_THRESHOLD}개예요.`}
                error={errorFor(ids.teamFoulThreshold)}
              />
              <TeamFoulPublicSwitch checked={draft.showTeamFouls} onChange={(checked) => set('showTeamFouls', checked)} disabled={disabled} />
            </>
          )}
        </div>
      </FormGroup>
      {started ? null : <p className={`pt-2 ${noteCls}`}>첫 경기가 시작되면 출전 인원과 교체 방식은 바꿀 수 없어요. 교체 횟수는 시작한 뒤에도 바꿀 수 있어요.</p>}
    </div>
  );
}

function samePeriodMinutes(
  periods: ReadonlyArray<{ durationMinutes: number }> | null | undefined,
  defaults: ReadonlyArray<{ durationMinutes: number }> | undefined,
): boolean {
  return Boolean(
    periods?.length && defaults?.length === periods.length && periods.every((period, index) => period.durationMinutes === defaults[index].durationMinutes),
  );
}

/** 단계마다 따로 정한 교체가 있으면 요약 줄 아래에 적는다. */
function stageSubstitutionNote(tournament: V1Tournament): { note?: string } {
  if (tournament.substitutionMode !== 'limited') return {};
  const parts = (['group', 'knockout'] as const).flatMap((stage) => {
    const rule = tournament.substitutionStageRules?.[stage];
    if (!rule) return [];
    const label = substitutionPolicyLabel('limited', rule.maxSubstitutions, rule.maxSubstitutionWindows, rule.halftimeSubstitutionFree);
    return [`${SUBSTITUTION_STAGE_LABEL[stage]}: ${label}`];
  });
  return parts.length > 0 ? { note: parts.join(' / ') } : {};
}

export const rulesSection: InfoSectionDefinition = {
  key: 'rules',
  rows({ tournament, lineupOptions, periods }) {
    const rows: InfoSummaryRow[] = [];
    rows.push({
      key: 'lineup',
      label: '출전 인원',
      value: tournament.lineupMaxPlayers === null ? '정하지 않음' : `${tournament.lineupMaxPlayers}명`,
      ...(tournament.lineupMaxPlayers !== null && tournament.lineupMaxPlayers === lineupOptions?.defaultMaxPlayers ? { badge: SPORT_DEFAULT_BADGE } : {}),
    });

    if (periods) {
      const differing = periods.stageOverrides.map((override) => tournamentPeriodPhaseShortLabel(override.phase));
      rows.push({
        key: 'periods',
        label: '경기 시간',
        value: periods.requiresDurationInput ? '각 길이를 입력해 주세요' : periodSummaryText(periods.periods),
        ...(samePeriodMinutes(periods.periods, lineupOptions?.defaultPeriods) ? { badge: SPORT_DEFAULT_BADGE } : {}),
        note: differing.length > 0 ? `${differing.join('·')}만 다른 시간이에요.` : '모든 단계가 같은 시간이에요.',
      });
      if (periods.decider) {
        rows.push({ key: 'decider', label: '동점일 때', value: deciderSummaryText(periods.decider, false) });
      }
    } else {
      rows.push({ key: 'periods', label: '경기 시간', value: '불러오는 중이에요' });
    }

    const substitutionIsDefault =
      tournament.substitutionMode !== null &&
      tournament.substitutionMode === lineupOptions?.defaultSubstitutionMode &&
      (tournament.substitutionMode === 'rolling' || (tournament.maxSubstitutions === lineupOptions.defaultMaxSubstitutions && tournament.maxSubstitutionWindows == null));
    rows.push({
      key: 'substitution',
      label: '교체',
      value: substitutionPolicyLabel(tournament.substitutionMode, tournament.maxSubstitutions, tournament.maxSubstitutionWindows, tournament.halftimeSubstitutionFree),
      ...(substitutionIsDefault ? { badge: SPORT_DEFAULT_BADGE } : {}),
      ...stageSubstitutionNote(tournament),
    });

    if (tournament.format !== 'knockout') {
      const order = tieBreakOrderOf(tournament);
      rows.push({
        key: 'tieBreak',
        label: '순위 정하는 순서',
        value: tieBreakOrderName(order),
        note: formatTournamentTieBreakRule(order),
        ...(sameTieBreakOrder(order, DEFAULT_TOURNAMENT_TIE_BREAK_ORDER) ? { badge: DEFAULT_BADGE } : {}),
      });
    }
    if (isSixTeamEligible(tournament)) {
      rows.push({ key: 'sixTeam', label: '6강 방식', value: tournament.sixTeamMode ? SIX_TEAM_MODE_NAME.on : SIX_TEAM_MODE_NAME.off });
    }

    const yellow = tournament.yellowAccumulationLimit;
    const red = tournament.redCardSuspensionMatches;
    const suspension = [yellow != null ? `경고 누적 ${yellow}장` : null, red != null ? `퇴장 ${red}경기` : null].filter(Boolean);
    if (isSoccerSportCode(tournament.sportCode)) {
      rows.push({
        key: 'discipline',
        label: '징계',
        value: suspension.length > 0 ? `${suspension.join(' · ')} 출전정지` : '출전정지 정하지 않음',
      });
      return rows;
    }
    rows.push({
      key: 'discipline',
      label: '징계',
      value: `팀 파울 ${resolveTeamFoulThreshold(tournament.teamFoulThreshold)}개`,
      ...(tournament.teamFoulThreshold == null ? { badge: DEFAULT_BADGE } : {}),
      note: suspension.length > 0 ? `${suspension.join(' · ')} 출전정지` : '경고 누적·퇴장 출전정지는 정하지 않았어요.',
    });
    rows.push({
      key: 'showTeamFouls',
      label: '관전 화면 팀 파울',
      value: tournament.showTeamFouls ? '보여줌' : '숨김',
      ...(!tournament.showTeamFouls ? { badge: DEFAULT_BADGE } : {}),
    });
    return rows;
  },
  Form: RulesForm,
};
