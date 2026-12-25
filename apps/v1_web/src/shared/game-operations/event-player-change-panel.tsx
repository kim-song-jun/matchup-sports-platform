'use client';

import { useState } from 'react';
import { Button } from '@/components/v1-ui/button';
import type { GameLineupParticipant } from '@/types/game-operations';
import { matchesPlayerQuery } from './lineup-grid';
import { participantIdentityName } from './participant-identity';
import { jerseyText } from './player-label';
import { SentOffConfirmPanel } from './sent-off-confirm-panel';

export interface EventPlayerChangeCandidate {
  readonly participant: GameLineupParticipant;
  /** 이름 아래 회색 한 줄 — "지금 선수"·"어시스트한 선수"·"다른 카드 있음". */
  readonly note?: string;
  readonly disabled?: boolean;
  /** 이 기록 시각에 이미 퇴장해 있던 선수면 퇴장 시각("후반 8:12"). 저장 전에 한 번 더 묻는다. */
  readonly sentOffWhen?: string;
}

export interface EventPlayerChangePanelProps {
  readonly candidates: readonly EventPlayerChangeCandidate[];
  /** 기록 이름 — "골"·"옐로카드". */
  readonly noun: string;
  /** 이 골의 어시스트 선수. 이 선수를 고르면 어시스트가 비워진다고 알린다. */
  readonly assistParticipantId?: string | null;
  /** 목록 대신 보여 줄 이유. 이 기록의 선수를 바꿀 수 없을 때 준다. */
  readonly blockedReason?: string;
  /** 저장. 실패하면 throw — 패널이 안내를 보여 주고 열어 둔다. */
  readonly onSubmit: (participantId: string) => Promise<void>;
  /** 실패 문구. null 이면 안내 창이 따로 뜨는 오류라 여기에 그리지 않는다. */
  readonly failureMessage: (err: unknown) => string | null;
  readonly onPendingChange: (pending: boolean) => void;
  readonly onDone: () => void;
}

/** 이보다 많으면 검색칸을 둔다(어시스트 시트와 같은 기준). */
const SEARCH_THRESHOLD = 6;

/** "고치기" 시트의 "선수 바꾸기" 탭 — 선수를 고르고 아래 버튼으로 저장한다(사용자 선택: A안). */
export function EventPlayerChangePanel({
  candidates,
  noun,
  assistParticipantId = null,
  blockedReason,
  onSubmit,
  failureMessage,
  onPendingChange,
  onDone,
}: EventPlayerChangePanelProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (blockedReason !== undefined) {
    return <p className="text-[length:var(--font-size-body-sm)] text-[var(--text-body)]">{blockedReason}</p>;
  }

  const selected = candidates.find((item) => item.participant.id === selectedId && item.disabled !== true) ?? null;
  const visible = candidates.filter((item) => matchesPlayerQuery(item.participant, query));

  const save = async (participantId: string) => {
    setConfirming(false);
    setPending(true);
    onPendingChange(true);
    setError(null);
    try {
      await onSubmit(participantId);
      onPendingChange(false);
      onDone();
    } catch (err) {
      setError(failureMessage(err));
      setPending(false);
      onPendingChange(false);
    }
  };

  if (confirming && selected !== null) {
    return (
      <SentOffConfirmPanel
        playerName={participantIdentityName(selected.participant)}
        sentOffWhen={selected.sentOffWhen ?? null}
        noun={noun}
        onBack={() => setConfirming(false)}
        onContinue={() => void save(selected.participant.id)}
      />
    );
  }

  const clearsAssist = selected !== null && selected.participant.id === assistParticipantId;
  return (
    <>
      {candidates.length >= SEARCH_THRESHOLD ? (
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="선수 이름·등번호 검색"
          aria-label="선수 이름·등번호 검색"
          className="min-h-[44px] w-full rounded-[var(--radius-control)] border border-[var(--list-row-border)] bg-[var(--surface-soft)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus:border-[var(--blue500)] focus:bg-[var(--card-surface)] focus:outline-none"
        />
      ) : null}
      {/* 명단이 길어도 아래 저장 버튼이 밀려나지 않게 목록만 스크롤한다.
          시트 높이(`.tm-filter-sheet` 의 min(78dvh, 620px))에서 목록 밖의 줄이 차지하는 약 400px 을 뺀 값이다. */}
      <ul aria-label="바꿀 선수" className="grid max-h-[max(116px,calc(min(78dvh,620px)-400px))] grid-cols-2 gap-2 overflow-y-auto p-0.5">
        {visible.map(({ participant, note, disabled }) => {
          const pressed = participant.id === selected?.participant.id;
          return (
            <li key={participant.id} className="min-w-0">
              <button
                type="button"
                aria-pressed={pressed}
                disabled={disabled === true || pending}
                onClick={() => {
                  setError(null);
                  setSelectedId(participant.id);
                }}
                className={`flex h-full min-h-[52px] w-full items-center gap-2 rounded-xl border px-3 py-1.5 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue500)] disabled:cursor-not-allowed ${
                  pressed
                    ? 'border-[var(--blue500)] bg-[var(--blue50)]'
                    : 'border-[var(--border)] bg-[var(--card-surface)] enabled:hover:bg-[var(--surface-soft)] disabled:bg-[var(--surface-soft)]'
                }`}
              >
                <span className="w-5 shrink-0 text-right text-[length:var(--font-size-body-sm)] tabular-nums text-[var(--text-muted)]">
                  {jerseyText(participant.jerseyNumber)}
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    style={{ overflowWrap: 'anywhere' }}
                    className="block break-keep text-[length:var(--font-size-body)] font-semibold text-[var(--text-strong)]"
                  >
                    {participantIdentityName(participant)}
                  </span>
                  {note !== undefined ? (
                    <span className="block text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{note}</span>
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {visible.length === 0 ? (
        <p className="py-2 text-center text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
          {candidates.length === 0 ? '명단에 선수가 없어요' : '조건에 맞는 선수가 없어요'}
        </p>
      ) : null}
      <p role="status" className="break-keep text-[length:var(--font-size-body-sm)] text-[var(--text-body)]">
        {clearsAssist
          ? '어시스트한 선수라서 이 골의 어시스트는 비워져요. 필요하면 다시 넣어 주세요.'
          : '같은 팀 선수로만 바꿀 수 있어요. 점수와 시각은 그대로예요.'}
      </p>
      {error !== null ? (
        <p role="alert" className="text-[length:var(--font-size-body-sm)] font-medium text-[var(--red700)]">
          {error}
        </p>
      ) : null}
      <Button
        variant="primary"
        size="lg"
        block
        loading={pending}
        disabled={selected === null || pending}
        onClick={() => {
          if (selected === null) return;
          if (selected.sentOffWhen !== undefined) setConfirming(true);
          else void save(selected.participant.id);
        }}
      >
        {selected === null ? '바꿀 선수를 골라 주세요' : `${participantIdentityName(selected.participant)} 선수로 바꾸기`}
      </Button>
    </>
  );
}
