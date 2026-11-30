'use client';

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Zap } from 'lucide-react';
import type { AdminToastVariant } from '@/components/admin';
import { AlertBanner, EmptyState } from '@/components/v1-ui/primitives';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { SegmentedTabs } from '@/components/v1-ui/segmented-tabs';
import { StatusChip } from '@/components/v1-ui/status-chip';
import {
  hasTeam,
  pickInitialRoundKey,
  sideDisplayName,
  type MobileNode,
  type MobilePickCandidate,
  type MobileRound,
  type MobileSide,
} from '@/lib/bracket-canvas-mobile-model';
import { bracketNodeStateChip } from '@/lib/competition-status';
import { formatKstDateShort, formatKstTime } from '@/lib/date-utils';
import { closeOverlayThenNavigate } from '@/lib/overlay-history';
import type { V1AdminBracketFixture, V1AdminBracketGroup, V1AdminBracketSlot, V1AdminTournamentRegistration, V1SixTeamBracket } from '@/types/api';
import { LeagueFixtureDangerActions } from './league-fixture-danger-actions';
import { SixTeamAdminBracket } from './six-team-admin-bracket';
import { ManualByeEditor } from './manual-bye-editor';
import { MobileNodeSheetBody, type MobileSheetView } from './bracket-canvas-mobile-sheet';
import type { RegistrationsLoadState } from './bracket-team-tray';

export interface BracketCanvasMobileProps {
  sixTeamState?: V1SixTeamBracket | null;
  registrations?: readonly V1AdminTournamentRegistration[];
  competitionId: string;
  scope: 'tournament' | 'league';
  rounds: MobileRound[];
  focusFixtureId?: string | null;
  slots: V1AdminBracketSlot[];
  /** 한 팀 한 조 후보 제외용 — tournament scope 에서만 넘긴다. */
  groups?: readonly V1AdminBracketGroup[];
  fixtures?: readonly V1AdminBracketFixture[];
  candidates: MobilePickCandidate[];
  canWrite: boolean;
  registrationsState: RegistrationsLoadState;
  showToast: (message: string, variant?: AdminToastVariant) => void;
  onEditFixture?: (fixtureId: string) => void;
  /** League only: shows the cancel and delete entries at the bottom of the fixture sheet. */
  fixtureActions?: {
    onCancel: (fixtureId: string) => void;
    onDelete: (fixtureId: string) => void;
  };
  /** 고른 라운드 경기 목록 위에 붙일 머리(리그 주차의 날짜·요약·'이 주에 경기 추가'). 없으면 그리지 않는다. */
  renderRoundHeader?: (roundKey: string) => ReactNode;
  /** 목록 위 안내 줄. null 이면 숨기고, 생략하면 경기를 고칠 수 없는 화면에만 기본 문구를 쓴다. */
  hint?: string | null;
}

// 390 폭에서 탭 한 칸이 44px 터치 타깃과 3~4글자 라벨을 담을 수 있는 한계. 넘으면 셀렉트로 바꾼다.
const ROUND_TABS_MAX = 5;

const selectClass =
  'h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20';

function findNode(rounds: MobileRound[], fixtureId: string): MobileNode | null {
  for (const round of rounds) {
    for (const section of round.sections) {
      const hit = section.nodes.find((node) => (node.key ?? node.fixtureId) === fixtureId);
      if (hit) return hit;
    }
  }
  return null;
}

function whenText(node: MobileNode): string | null {
  if (node.byeSlotId) return null;
  return `${node.scheduledAt ? `${formatKstDateShort(node.scheduledAt)} ${formatKstTime(node.scheduledAt)}` : '시간 미정'}`;
}

function SideName({ side }: { side: MobileSide }) {
  return (
    <span
      className={`min-w-0 break-keep text-[length:var(--font-size-body-sm)] font-semibold ${hasTeam(side) ? 'text-[var(--text-strong)]' : 'text-[var(--text-muted)]'}`}
    >
      {sideDisplayName(side)}
      {!hasTeam(side) && side.byeLabel ? <span className="block text-[length:var(--font-size-caption)] font-normal text-[var(--text-muted)]">{side.byeLabel}</span> : null}
    </span>
  );
}

function MobileNodeCard({ node, expanded, onOpen }: { node: MobileNode; expanded: boolean; onOpen: (fixtureId: string) => void }) {
  const when = whenText(node);
  // scroll-mb: the phone's sticky publish bar covers the bottom of the list, so focus and scroll-into-view stop above it.
  return (
    <button
      type="button"
      data-six-fixture-card={node.fixtureId}
      onClick={() => onOpen(node.key ?? node.fixtureId)}
      style={{ background: node.byeSlotId && hasTeam(node.home) ? 'var(--blue50)' : undefined }}
      aria-haspopup="dialog"
      aria-expanded={expanded}
      className="tm-on-tint flex min-h-[44px] w-full scroll-mb-28 flex-col gap-2 rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] p-3 text-left transition-colors hover:bg-[var(--grey50)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue500)]"
    >
      <span className="flex items-center justify-between gap-2">
        <span className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">{node.title}</span>
        {!node.byeSlotId ? <StatusChip chip={bracketNodeStateChip(node.state)} /> : null}
      </span>
      {node.byeSlotId ? <SideName side={node.home} /> : <span className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
        <span data-bracket-team-row><SideName side={node.home} /></span>
        <span className="text-[length:var(--font-size-caption)] text-[var(--text-caption)]" aria-hidden="true">vs</span>
        <span data-bracket-team-row className="text-right"><SideName side={node.away} /></span>
      </span>}
      {node.scoreText ? (
        <span className="text-center text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">{node.scoreText}</span>
      ) : null}
      {when || node.quickEntered ? (
        <span className="flex max-w-full flex-nowrap items-center gap-2 whitespace-nowrap text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
          {when ? <span className="min-w-0 truncate">{when} · {node.venue || '구장 미정'}</span> : null}
          {node.quickEntered ? (
            <span className="inline-flex items-center gap-1 font-semibold">
              <Zap size={12} aria-hidden="true" />
              어드민 빠른 입력
            </span>
          ) : null}
        </span>
      ) : null}
    </button>
  );
}

export function BracketCanvasMobile({ sixTeamState, registrations, competitionId, scope, rounds, focusFixtureId = null, slots, groups, fixtures, candidates, canWrite, registrationsState, showToast, onEditFixture, fixtureActions, renderRoundHeader, hint }: BracketCanvasMobileProps) {
  const roundSelectId = useId();
  const [manualId, setManualId] = useState<string | null>(null);
  const manual = (groups ?? []).flatMap(group => group.groupTeams.filter(bye => bye.isBye &&
    !slots.some(slot => slot.groupId === group.id && slot.byeSortOrder === bye.sortOrder)).map(bye => ({ group, bye })));
  const editing = manual.find(row => row.bye.id === manualId);
  const [pickedRoundKey, setPickedRoundKey] = useState<string | null>(null);
  const [swapPending, setSwapPending] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<MobileSheetView>({ kind: 'detail' });
  const lastFocusedFixtureIdRef = useRef<string | null>(null);
  const closeSheet = useCallback(() => setSelectedId(null), []);
  // 다른 칸을 열 때 이전 칸의 팀 고르기 화면이 남지 않게 한다.
  const openNode = useCallback((fixtureId: string) => {
    if (swapPending) return;
    setView({ kind: 'detail' });
    setSelectedId(fixtureId);
  }, [swapPending]);

  useEffect(() => {
    // 같은 경기를 다시 요청해도 열리도록, 요청이 사라지면 마지막으로 연 경기를 잊는다.
    if (focusFixtureId === null) { lastFocusedFixtureIdRef.current = null; return; }
    if (focusFixtureId === lastFocusedFixtureIdRef.current) return;
    const containingRound = rounds.find((round) => findNode([round], focusFixtureId) !== null);
    if (containingRound === undefined) return;
    lastFocusedFixtureIdRef.current = focusFixtureId;
    setPickedRoundKey(containingRound.key);
    openNode(focusFixtureId);
  }, [focusFixtureId, openNode, rounds]);

  const activeKey = rounds.some((round) => round.key === pickedRoundKey) ? pickedRoundKey : pickInitialRoundKey(rounds);
  const activeRound = rounds.find((round) => round.key === activeKey) ?? null;
  // 칸이 사라지면(템플릿 교체·새로고침) 시트도 함께 닫힌다 — 없는 경기의 폼을 붙들지 않는다.
  const selected = selectedId === null ? null : findNode(rounds, selectedId);
  const bannerMessage = hint !== undefined
    ? hint
    : onEditFixture
      ? null
      : '대진 구조는 큰 화면에서 편집해요. 여기서는 팀 넣기와 결과 입력을 할 수 있어요.';

  if (rounds.length === 0 && manual.length === 0) {
    return (
      <EmptyState
        title="아직 대진이 없어요"
        sub={canWrite ? '위 「경기」 메뉴나 「목록」 보기에서 만들어요.' : '아직 만들어진 대진이 없어요.'}
      />
    );
  }

  return (
    <section aria-label="대진 보기" className="flex flex-col gap-3">
      {canWrite && bannerMessage !== null ? <AlertBanner tone="info" message={bannerMessage} /> : null}

      {sixTeamState ? <SixTeamAdminBracket canWrite={canWrite} state={sixTeamState} fixtures={[...(fixtures ?? [])]} groups={[...(groups ?? [])]} registrations={registrations} renderFixture={(fixture, labels) => {
        const node = findNode(rounds, fixture.id);
        if (!node) return <p role="alert">경기 정보를 불러오지 못했어요.</p>;
        const labeled = labels ? { ...node, home: { ...node.home, slotLabel: labels.HOME }, away: { ...node.away, slotLabel: labels.AWAY } } : node;
        return <MobileNodeCard node={{ ...labeled, title: `${fixture.fixtureNumber}번 경기` }} expanded={selectedId === fixture.id} onOpen={openNode} />;
      }} /> : rounds.length <= ROUND_TABS_MAX ? (
        <SegmentedTabs
          role="tablist"
          ariaLabel="라운드"
          items={rounds.map((round) => ({ id: round.key, label: round.label }))}
          activeId={activeKey ?? ''}
          onSelect={setPickedRoundKey}
        />
      ) : (
        <div className="flex flex-col gap-1">
          <label htmlFor={roundSelectId} className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
            라운드
          </label>
          <select
            id={roundSelectId}
            className={selectClass}
            value={activeKey ?? ''}
            onChange={(event) => setPickedRoundKey(event.target.value)}
          >
            {rounds.map((round) => (
              <option key={round.key} value={round.key}>
                {round.label}
              </option>
            ))}
          </select>
        </div>
      )}

      {!sixTeamState && activeRound ? (
        <div role="tabpanel" aria-label={activeRound.label} className="flex flex-col gap-4">
          {renderRoundHeader?.(activeRound.key)}
          {activeRound.sections.map((section) => (
            <section key={section.key} className="flex flex-col gap-2">
              {activeRound.sections.length > 1 && section.heading ? (
                <h3 className="text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">{section.heading}</h3>
              ) : null}
              <ul role="list" className="flex flex-col gap-2">
                {section.nodes.map((node) => (
                  <li key={node.key ?? node.fixtureId}>
                    <MobileNodeCard node={node} expanded={selectedId === (node.key ?? node.fixtureId)} onOpen={openNode} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : null}

      {scope === 'tournament' && manual.filter(row => !activeRound || activeRound.sections.some(section =>
        section.nodes.some(node => node.groupId === row.group.id)) || !rounds.some(round => round.sections.some(section =>
          section.nodes.some(node => node.groupId === row.group.id)))).map(({ group, bye }) =>
        <button type="button" className="tm-btn tm-btn-md tm-btn-outline" key={bye.id} onClick={() => setManualId(bye.id)}>
          {group.name} · {bye.sortOrder + 1}번 부전승 · {bye.teamName ?? '팀 미정'}
        </button>)}
      {editing && <BottomSheet open title="부전승 자리 편집" onClose={() => setManualId(null)}>
        <ManualByeEditor tournamentId={competitionId} group={editing.group} bye={editing.bye} groups={groups ?? []}
          fixtures={fixtures ?? []} teams={candidates.map(team => ({ id: team.registrationId, teamId: team.registrationId, teamName: team.teamName }))}
          canWrite={canWrite && registrationsState.status === 'success'} onSaved={() => setManualId(null)} />
      </BottomSheet>}
      {selected ? (
        <BottomSheet open pending={swapPending} onClose={closeSheet} title={selected.title}>
          {canWrite && onEditFixture && view.kind === 'detail' ? (
            <button
              type="button"
              className="tm-btn tm-btn-md tm-btn-outline mb-3 w-full"
              style={{ minHeight: 'var(--size-touch-min)' }}
                disabled={swapPending}
              onClick={() => void closeOverlayThenNavigate(closeSheet, () => onEditFixture(selected.fixtureId))}
            >
              경기 수정
            </button>
          ) : null}
          <MobileNodeSheetBody
            node={selected}
            competitionId={competitionId}
            scope={scope}
            canWrite={canWrite}
            slots={slots}
            groups={groups}
            fixtures={fixtures}
            candidates={candidates}
            registrationsState={registrationsState}
            showToast={showToast}
            view={view}
            onViewChange={setView}
            onDone={closeSheet}
            swapPending={swapPending}
            onSwapPendingChange={setSwapPending}
          />
          {canWrite && scope === 'league' && fixtureActions && view.kind === 'detail' ? (
            <section aria-label="경기 취소·삭제" className="mt-4 flex flex-col gap-3">
              <LeagueFixtureDangerActions
                cancelled={selected.state === 'cancelled'}
                live={selected.state === 'live'}
                gameState={selected.game?.state}
                hasResult={selected.game?.latestRevision != null}
                onCancel={() => void closeOverlayThenNavigate(closeSheet, () => fixtureActions.onCancel(selected.fixtureId))}
                onDelete={() => void closeOverlayThenNavigate(closeSheet, () => fixtureActions.onDelete(selected.fixtureId))}
              />
            </section>
          ) : null}
        </BottomSheet>
      ) : null}
    </section>
  );
}
