'use client';

import { useDeferredValue, useId, useMemo, useState, type DragEvent } from 'react';
import { CheckCircle2, GripVertical } from 'lucide-react';
import { AdminButton } from '@/components/admin';
import type { V1AdminBracketSlot, V1AdminTournamentRegistration } from '@/types/api';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { REGISTRATION_DRAG_MIME } from './bracket-canvas-dnd';

/** 신청 목록 조회 상태 — 불러오는 중·실패를 "참가팀 0팀"으로 보여 주지 않으려고 트레이·패널까지 내린다. */
export type RegistrationsLoadState = {
  status: 'pending' | 'error' | 'success';
  /** 안전 상한에 걸려 일부만 불러왔을 때 true */
  truncated: boolean;
  /** 이미 받은 목록은 남아 있지만 최근 재조회가 실패했을 때 true — 화면의 목록은 이전 결과다. */
  refetchFailed: boolean;
  error: unknown;
  onRetry: () => void;
};

const NO_IDS: ReadonlySet<string> = new Set();

export type BracketTeamTrayProps = {
  registrations: V1AdminTournamentRegistration[];
  slots: V1AdminBracketSlot[];
  /** 자리 없이 경기에 직접 들어간 팀 — "경기에 있음"으로 보이고 미배정 수에서 빠지지만 계속 고를 수 있다. */
  directPlacedIds?: ReadonlySet<string>;
  registrationsState: RegistrationsLoadState;
  pendingRegistrationId: string | null;
  canWrite: boolean;
  staged?: boolean;
  isStage1OrDirectSelected?: boolean;
  /** 좁은 태블릿용 — 목록을 한 줄 요약으로 접고 토글로 펼친다. 조회 실패 안내는 접혀도 보인다. */
  collapsible?: boolean;
  /** collapsible 모드의 펼침을 부모가 쥘 때 쓴다. 없으면 트레이가 자기 상태로 접고 편다. */
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  /** 접지 않는 모드에서 목록을 닫는 방법. 없으면 닫기 버튼을 그리지 않는다. */
  onClose?: () => void;
  onPick: (registrationId: string | null) => void;
};

export function BracketTeamTray({
  registrations,
  slots,
  directPlacedIds = NO_IDS,
  registrationsState,
  pendingRegistrationId,
  canWrite,
  staged = false,
  isStage1OrDirectSelected = false,
  collapsible = false,
  expanded: controlledExpanded,
  onExpandedChange,
  onClose,
  onPick,
}: BracketTeamTrayProps) {
  const canPlace = canWrite && (!staged || isStage1OrDirectSelected);
  const listId = useId();
  const [ownExpanded, setOwnExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [unplacedOnly, setUnplacedOnly] = useState(false);
  const expanded = controlledExpanded ?? ownExpanded;
  const setExpanded = (next: boolean) => {
    if (controlledExpanded === undefined) setOwnExpanded(next);
    onExpandedChange?.(next);
  };
  const listHidden = collapsible && !expanded;
  // 서버의 SLOT_TEAM_ALREADY_PLACED 는 ENTRY·BYE 사이에서 판정한다. 순위 자리는 결과로 채워지는 칸이라 세지 않는다.
  const placedIds = useMemo(
    () => new Set(slots.filter((slot) => slot.kind !== 'GROUP_RANK' && slot.registrationId !== null).map((slot) => slot.registrationId)),
    [slots],
  );
  const teams = useMemo(
    () =>
      registrations
        .filter((registration) => registration.status === 'confirmed')
        .map((registration) => ({ id: registration.id, name: registration.teamName ?? registration.teamId }))
        .sort((a, b) => {
          const aPlaced = placedIds.has(a.id) ? 1 : 0;
          const bPlaced = placedIds.has(b.id) ? 1 : 0;
          if (aPlaced !== bPlaced) return aPlaced - bPlaced;
          return a.name.localeCompare(b.name, 'ko');
        }),
    [registrations, placedIds],
  );
  const normalizedQuery = deferredQuery.trim().toLowerCase();
  const visibleTeams = useMemo(
    () =>
      teams.filter((team) => {
        if (unplacedOnly && (placedIds.has(team.id) || directPlacedIds.has(team.id))) return false;
        if (normalizedQuery && !team.name.toLowerCase().includes(normalizedQuery)) return false;
        return true;
      }),
    [teams, unplacedOnly, placedIds, directPlacedIds, normalizedQuery],
  );
  const listRendered = registrationsState.status === 'success' && teams.length > 0;
  const pendingTeam = useMemo(
    () => teams.find((team) => team.id === pendingRegistrationId) ?? null,
    [teams, pendingRegistrationId],
  );
  const unplacedCount = useMemo(
    () => teams.filter((team) => !placedIds.has(team.id) && !directPlacedIds.has(team.id)).length,
    [teams, placedIds, directPlacedIds],
  );

  const retryAlert = (
    <div role="alert" className="flex flex-col items-start gap-2">
      <p className="tm-text-label" style={{ color: 'var(--text-muted)' }}>
        {extractOperatorErrorMessage(registrationsState.error, '참가팀을 불러오지 못했어요.')}
      </p>
      <AdminButton type="button" variant="secondary" size="sm" onClick={registrationsState.onRetry}>
        다시 시도
      </AdminButton>
    </div>
  );

  return (
    <section aria-label="참가팀" className="flex flex-col gap-2">
      {collapsible ? (
        <div className="flex min-h-[44px] items-center justify-between gap-2">
          <h3 className="tm-text-label min-w-0 font-semibold" style={{ color: 'var(--text-strong)' }}>
            {registrationsState.status === 'success' ? `참가팀 ${teams.length} · 미배정 ${unplacedCount}` : '참가팀'}
          </h3>
          <AdminButton
            type="button"
            variant="secondary"
            size="sm"
            aria-expanded={expanded}
            aria-controls={expanded && listRendered ? listId : undefined}
            onClick={() => setExpanded(!expanded)}
            className="shrink-0"
          >
            {expanded ? '접기' : '펼치기'}
          </AdminButton>
        </div>
      ) : (
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="tm-text-label font-semibold" style={{ color: 'var(--text-strong)' }}>
            참가팀
          </h3>
          <span className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>
            {registrationsState.status === 'success' ? `미배정 ${unplacedCount} / 전체 ${teams.length}` : null}
          </span>
          {onClose ? (
            <AdminButton type="button" variant="ghost" size="sm" onClick={onClose} aria-label="참가팀 목록 닫기" className="shrink-0">
              닫기
            </AdminButton>
          ) : null}
        </div>
      )}
      {listHidden && pendingTeam !== null ? (
        <div className="flex min-h-[44px] items-center justify-between gap-2">
          <p className="tm-text-label min-w-0 break-keep font-semibold" style={{ color: 'var(--blue700)' }}>
            {`선택됨: ${pendingTeam.name}`}
          </p>
          <AdminButton type="button" variant="secondary" size="sm" onClick={() => onPick(null)} className="shrink-0">
            선택 해제
          </AdminButton>
        </div>
      ) : null}
      {listHidden ? null : (
        <p className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>
          {!canWrite
            ? '읽기 전용이라 팀을 넣을 수 없어요.'
            : staged && !isStage1OrDirectSelected
              ? '첫 단계(직접 배정) 자리는 캔버스에서 바로 넣거나 「단계·진출팀 관리」에서 편성할 수 있어요.'
              : '팀을 고른 뒤 자리를 누르거나, 끌어서 자리에 놓으세요.'}
        </p>
      )}
      {registrationsState.status === 'pending' ? (
        <p role="status" className="tm-text-label" style={{ color: 'var(--text-muted)' }}>
          참가팀을 불러오는 중이에요.
        </p>
      ) : registrationsState.status === 'error' ? (
        retryAlert
      ) : teams.length === 0 ? (
        registrationsState.refetchFailed ? (
          retryAlert
        ) : (
          <p className="tm-text-label" style={{ color: 'var(--text-muted)' }}>
            확정된 참가팀이 아직 없어요.
          </p>
        )
      ) : listHidden ? null : (
        <>
          <div className="flex flex-col gap-1.5">
            <input
              type="search"
              aria-label="참가팀 검색"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="팀 검색…"
              className="h-9 w-full rounded-lg border border-[var(--border)] bg-[var(--card-surface)] px-2.5 text-[length:var(--font-size-input)] md:text-[length:var(--font-size-caption)] text-[var(--text-strong)] focus:border-[var(--blue500)] focus:outline-none"
            />
            <label className="flex min-h-[32px] cursor-pointer items-center gap-1.5 text-[length:var(--font-size-caption)] text-[var(--text-body)]">
              <input
                type="checkbox"
                checked={unplacedOnly}
                onChange={(event) => setUnplacedOnly(event.target.checked)}
              />
              미배정만
            </label>
          </div>
          {visibleTeams.length === 0 ? (
            <p className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>
              조건에 맞는 팀이 없어요.
            </p>
          ) : (
            <ul id={listId} className="flex flex-col gap-1">
              {visibleTeams.map((team) => {
            const placed = placedIds.has(team.id);
            const selected = pendingRegistrationId === team.id;
            return (
              <li key={team.id}>
                <button
                  type="button"
                  draggable={canPlace}
                  disabled={!canPlace}
                  aria-pressed={selected}
                  onClick={() => onPick(selected ? null : team.id)}
                  onDragStart={(event: DragEvent) => {
                    event.dataTransfer.setData(REGISTRATION_DRAG_MIME, team.id);
                    event.dataTransfer.effectAllowed = 'move';
                  }}
                  className={`tm-on-tint flex min-h-[44px] w-full items-center gap-2 border px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:opacity-60 ${
                    selected ? 'bg-[var(--blue50)] border-[var(--blue500)]' : 'bg-[var(--card-surface)] border-[var(--border)] hover:bg-[var(--surface-soft)]'
                  }`}
                  style={{ borderRadius: 'var(--radius-control)' }}
                >
                  <GripVertical size={16} aria-hidden="true" style={{ color: 'var(--text-muted)' }} />
                  <span className="tm-text-label line-clamp-2 min-w-0 flex-1 break-keep" style={{ color: 'var(--text-strong)' }}>
                    {team.name}
                  </span>
                  {selected && placed ? (
                    <span className="tm-text-caption-strong shrink-0" style={{ color: 'var(--blue700)' }}>
                      놓으면 자리 바꿈
                    </span>
                  ) : placed ? (
                    <span className="tm-text-caption-strong inline-flex shrink-0 items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                      <CheckCircle2 size={12} aria-hidden="true" />
                      <span>배정됨</span>
                      {canPlace ? <span className="font-normal">· 놓으면 자리 바꿈</span> : null}
                    </span>
                  ) : directPlacedIds.has(team.id) && !selected ? (
                    <span className="tm-text-caption-strong shrink-0" style={{ color: 'var(--text-muted)' }}>
                      경기에 있음
                    </span>
                  ) : selected ? (
                    <span className="tm-text-caption-strong shrink-0" style={{ color: 'var(--blue700)' }}>
                      선택됨
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
            </ul>
          )}
        </>
      )}
      {registrationsState.refetchFailed && teams.length > 0 ? (
        <>
          {retryAlert}
          {listHidden ? null : (
            <p className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>
              이전에 불러온 목록이에요.
            </p>
          )}
        </>
      ) : null}
      {registrationsState.status === 'success' && registrationsState.truncated ? (
        <p className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>
          참가팀이 많아 일부만 불러왔어요.
        </p>
      ) : null}
    </section>
  );
}
