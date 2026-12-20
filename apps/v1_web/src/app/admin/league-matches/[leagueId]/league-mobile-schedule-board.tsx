'use client';

import { ADMIN_DANGER_GROUP, AdminButton, useAdminPageActionItems } from '@/components/admin';
import { BracketCanvasMobile, type BracketCanvasMobileProps } from '@/components/admin/bracket-canvas/bracket-canvas-mobile';
import { LeagueWeekSummaryLines, leagueWeekHeading } from '@/components/admin/bracket-canvas/league-schedule-board';
import type { ActionSheetAction } from '@/components/v1-ui/action-sheet';
import { EmptyState } from '@/components/v1-ui/primitives';
import type { LeagueBoardColumn } from '@/lib/league-board-model';

interface LeagueMobileScheduleBoardProps extends Omit<BracketCanvasMobileProps, 'competitionId' | 'scope' | 'onEditFixture' | 'fixtureActions' | 'renderRoundHeader'> {
  leagueId: string;
  replaceExisting: boolean;
  templateBlockedReason: string | null;
  /** 종료된 리그의 경기 편집 제한은 기존 결과 정정 권한과 분리해요. */
  canEditFixture: boolean;
  onOpenTemplate: () => void;
  onEditFixture: (fixtureId: string) => void;
  onCancelFixture: (fixtureId: string) => void;
  onDeleteFixture: (fixtureId: string) => void;
  /** 라운드(주차) 키와 같은 key 의 주차 칸 — 탭 아래에 날짜·요약을 보인다. */
  weeks: readonly LeagueBoardColumn[];
  /** 참가팀 목록을 받았는지 — 받기 전에는 쉬는 팀을 세지 않는다. */
  teamsKnown: boolean;
  /** 주차의 '이 주에 경기 추가'. 없으면 버튼을 그리지 않는다. */
  onAddToWeek?: (week: LeagueBoardColumn) => void;
  /** 빈 자리 무작위 채우기 — 폰 「설정」 패널 항목으로 올라간다. 없으면 항목을 만들지 않는다. */
  onRandomFill?: () => void;
  randomFillPending?: boolean;
  /** 목록(자동 풀리그 생성) 탭으로 이동한다. */
  onShowList?: () => void;
  /** 빈 일정 보드에서 수동 경기 추가 모달을 연다. */
  onAddManualFixture?: () => void;
}

export function LeagueMobileScheduleBoard({
  leagueId,
  replaceExisting,
  templateBlockedReason,
  canEditFixture,
  onOpenTemplate,
  onEditFixture,
  onCancelFixture,
  onDeleteFixture,
  weeks,
  teamsKnown,
  onAddToWeek,
  onRandomFill,
  randomFillPending = false,
  onShowList,
  onAddManualFixture,
  ...canvasProps
}: LeagueMobileScheduleBoardProps) {
  const canApplyTemplate = canvasProps.canWrite && templateBlockedReason === null;
  const nonGroupSlots = canvasProps.slots.filter((slot) => slot.kind !== 'GROUP_RANK');
  const emptySlotCount = nonGroupSlots.filter((slot) => slot.registrationId === null).length;
  const placedIds = new Set(nonGroupSlots.map((slot) => slot.registrationId).filter((id): id is string => id !== null));
  const unplacedCount = canvasProps.candidates.filter((candidate) => !placedIds.has(candidate.registrationId)).length;
  const hasRounds = canvasProps.rounds.length > 0;
  const registrationsStatus = canvasProps.registrationsState.status;

  // 템플릿·무작위 채우기는 처음 한두 번 쓰는 일정 도구라 폰 「설정」 패널로 올린다. 일정이 비었을 때의 시작 카드는 화면에 그대로 둔다.
  const panelItems: ActionSheetAction[] = [];
  if (hasRounds && canvasProps.canWrite && (canApplyTemplate || templateBlockedReason !== null)) {
    panelItems.push({
      key: 'league-template',
      label: replaceExisting ? '템플릿으로 다시 만들기' : '템플릿으로 시작',
      description: replaceExisting ? '기존 경기를 새 일정으로 바꿔요. 확인 입력이 필요해요.' : '날짜와 시간대만 정한 빈 경기를 만들어요.',
      groupLabel: replaceExisting ? ADMIN_DANGER_GROUP : '일정 도구',
      destructive: replaceExisting,
      disabled: !canApplyTemplate,
      disabledReason: templateBlockedReason,
      onSelect: onOpenTemplate,
    });
  }
  if (hasRounds && canvasProps.canWrite && onRandomFill && emptySlotCount > 0) {
    const randomFillBlocked = randomFillPending
      ? '채우는 중이에요.'
      : registrationsStatus === 'pending'
        ? '참가팀을 불러오는 중이에요.'
        : registrationsStatus === 'error'
          ? '참가팀을 불러오지 못했어요.'
          : null;
    panelItems.push({
      key: 'league-random-fill',
      label: '빈 자리 무작위 채우기',
      description: `빈 자리 ${emptySlotCount}개 · 미배정 ${unplacedCount}팀`,
      groupLabel: '일정 도구',
      disabled: randomFillBlocked !== null,
      disabledReason: randomFillBlocked,
      onSelect: onRandomFill,
    });
  }
  useAdminPageActionItems('league-mobile-board-tools', panelItems, 15);

  if (!hasRounds) {
    if (!canApplyTemplate) {
      return (
        <EmptyState
          title="아직 일정이 없어요"
          sub={
            canvasProps.canWrite
              ? templateBlockedReason ?? '템플릿으로 빈 경기를 먼저 만들고, 경기에서 팀과 일정을 정할 수 있어요.'
              : '아직 만들어진 일정이 없어요.'
          }
        />
      );
    }
    return (
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] p-4 shadow-[var(--shadow-card)]">
        <div className="text-center">
          <p className="text-[length:var(--font-size-subhead)] font-bold text-[var(--text-strong)]">아직 일정이 없어요</p>
          <p className="mt-1 text-[length:var(--font-size-label)] text-[var(--text-muted)]">
            {templateBlockedReason ?? '팀 확정 여부에 따라 아래 세 가지 방식 중 편한 방법으로 리그 일정을 시작해 보세요.'}
          </p>
        </div>
        <div className="mt-4 grid gap-3">
          <div className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--tint-blue-border)] bg-[var(--card-surface)] p-4">
            <div>
              <span className="inline-flex rounded-md bg-[var(--tint-blue)] px-2 py-0.5 text-[length:var(--font-size-micro)] font-bold text-[var(--blue700)]">
                팀 미정·선생성 추천
              </span>
              <h3 className="mt-2 text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">빈 자리 템플릿</h3>
              <p className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                팀이 다 모이지 않았어도 먼저 날짜·시간대 자리를 만들고 나중에 팀을 배정해요.
              </p>
            </div>
            <AdminButton variant="primary" size="sm" onClick={onOpenTemplate} disabled={!canApplyTemplate} className="w-full">
              템플릿으로 시작
            </AdminButton>
          </div>
          <div className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-4">
            <div>
              <span className="inline-flex rounded-md bg-[var(--surface-soft)] px-2 py-0.5 text-[length:var(--font-size-micro)] font-semibold text-[var(--text-muted)]">
                팀 확정 완료 시
              </span>
              <h3 className="mt-2 text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">자동 풀리그 생성</h3>
              <p className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                등록된 팀을 기준으로 단일·홈원정 풀리그 일정을 한 번에 계산해 생성해요.
              </p>
            </div>
            <AdminButton variant="secondary" size="sm" onClick={onShowList} disabled={!onShowList} className="w-full">
              목록에서 자동 생성
            </AdminButton>
          </div>
          <div className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-4">
            <div>
              <span className="inline-flex rounded-md bg-[var(--surface-soft)] px-2 py-0.5 text-[length:var(--font-size-micro)] font-semibold text-[var(--text-muted)]">
                수동 편성
              </span>
              <h3 className="mt-2 text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">직접 경기 추가</h3>
              <p className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                원하는 날짜와 대진 팀을 직접 골라 1경기씩 또는 일괄로 추가해요.
              </p>
            </div>
            <AdminButton
              variant="secondary"
              size="sm"
              onClick={() => (onAddManualFixture ? onAddManualFixture() : onShowList?.())}
              disabled={!onAddManualFixture && !onShowList}
              className="w-full"
            >
              수동 경기 추가하기
            </AdminButton>
          </div>
        </div>
      </div>
    );
  }

  return (
    <section aria-label="리그 일정 관리">
      <BracketCanvasMobile
        {...canvasProps}
        competitionId={leagueId}
        scope="league"
        onEditFixture={canEditFixture ? onEditFixture : undefined}
        fixtureActions={{ onCancel: onCancelFixture, onDelete: onDeleteFixture }}
        renderRoundHeader={(roundKey) => {
          const week = weeks.find((candidate) => candidate.key === roundKey);
          if (week === undefined) return null;
          return (
            <div className="flex flex-col gap-1">
              <p className="text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">{leagueWeekHeading(week)}</p>
              <LeagueWeekSummaryLines column={week} teamsKnown={teamsKnown} />
              {onAddToWeek ? (
                <button
                  type="button"
                  onClick={() => onAddToWeek(week)}
                  aria-label={`${week.weekNumber}주차에 경기 추가`}
                  className="tm-btn tm-btn-md tm-btn-outline mt-1 w-full"
                  style={{ minHeight: 'var(--size-touch-min)' }}
                >
                  + 이 주에 경기 추가
                </button>
              ) : null}
            </div>
          );
        }}
      />
    </section>
  );
}
