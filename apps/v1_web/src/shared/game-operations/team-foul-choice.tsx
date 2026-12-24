'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/v1-ui/button';

const OPTIONS = [
  { value: true, title: '팀 파울에 넣기', description: '차기, 걸기, 밀기처럼 직접 프리킥을 주는 반칙' },
  { value: false, title: '넣지 않기', description: '항의, 시간 끌기, 교체 위반, 간접 프리킥 반칙' },
] as const;

export interface TeamFoulOptionsProps {
  /** 이 카드를 뺀 이 팀의 팀 파울 개수 — "4 → 5"의 앞 숫자다. */
  readonly otherFouls: number;
  /** 지금 고른 값(고치기에서만). 처음 기록할 때는 아무것도 미리 고르지 않는다. */
  readonly selected?: boolean;
  readonly disabled?: boolean;
  /** 두 번째 옐로 — 어느 쪽을 골라도 퇴장까지 함께 기록한다. */
  readonly sendsOff?: boolean;
  readonly onSelect: (teamFoul: boolean) => void;
}

/** 카드가 팀 파울인지 고르는 두 칸. 심판 판정을 옮겨 적는 자리라 규칙을 외우지 않아도 되게 예를 함께 둔다. */
export function TeamFoulOptions({ otherFouls, selected, disabled = false, sendsOff = false, onSelect }: TeamFoulOptionsProps) {
  return (
    <div role="group" aria-label="팀 파울 여부" className="flex flex-col gap-2.5">
      {OPTIONS.map(({ value, title, description }) => {
        const pressed = selected === value;
        return (
          <button
            key={title}
            type="button"
            disabled={disabled}
            aria-pressed={selected === undefined ? undefined : pressed}
            onClick={() => onSelect(value)}
            className={`flex min-h-[84px] w-full items-center gap-3 rounded-xl border px-4 py-3 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue500)] disabled:cursor-not-allowed disabled:opacity-60 ${
              pressed
                ? 'border-[var(--blue500)] bg-[var(--blue50)]'
                : 'border-[var(--border)] bg-[var(--card-surface)] enabled:hover:bg-[var(--surface-soft)]'
            }`}
          >
            <span className="min-w-0 flex-1 break-keep">
              <span className="block text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">
                {sendsOff ? (value ? '팀 파울에 넣고 퇴장' : '넣지 않고 퇴장') : title}
              </span>
              <span className="mt-0.5 block text-[length:var(--font-size-label)] text-[var(--text-body)]">{description}</span>
            </span>
            <span
              className={`shrink-0 text-[length:var(--font-size-body-sm)] font-bold tabular-nums ${value ? 'text-[var(--blue700)]' : 'text-[var(--text-muted)]'}`}
            >
              {value ? `${otherFouls} → ${otherFouls + 1}` : `${otherFouls} 그대로`}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** 고른 선수와 "다른 선수" 버튼 — 선수를 고른 뒤 이어지는 카드 질문들이 같은 줄을 쓴다. */
export function PickedCardRow({ summary, onBack }: { readonly summary: string; readonly onBack: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-xl bg-[var(--surface-soft)] py-1.5 pl-3.5 pr-1.5">
      <p
        style={{ overflowWrap: 'anywhere' }}
        className="min-w-0 flex-1 break-keep text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]"
      >
        {summary}
      </p>
      <Button size="md" variant="outline" onClick={onBack}>
        다른 선수
      </Button>
    </div>
  );
}

/**
 * 카드 선수를 고른 뒤 선수 목록 자리에 뜨는 질문(사용자 선택: A안). 답을 눌러야 카드가 저장된다.
 *
 * 처음 포커스는 "다른 선수"에 둔다 — 습관적으로 Enter 를 눌러도 답이 정해지지 않게(`SentOffConfirmPanel` 과 같다).
 */
export function TeamFoulQuestion({
  summary,
  otherFouls,
  sendsOff = false,
  onBack,
  onSelect,
}: {
  /** "옐로카드 · 7 박민재". */
  readonly summary: string;
  readonly otherFouls: number;
  /** 두 번째 옐로라 퇴장까지 함께 기록하는 질문. */
  readonly sendsOff?: boolean;
  readonly onBack: () => void;
  readonly onSelect: (teamFoul: boolean) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    rootRef.current?.querySelector<HTMLElement>('button')?.focus();
  }, []);
  return (
    <div ref={rootRef} className="flex flex-col gap-3.5">
      <PickedCardRow summary={summary} onBack={onBack} />
      {sendsOff ? (
        <p className="break-keep text-[length:var(--font-size-body-sm)] text-[var(--text-body)]">
          옐로카드와 레드카드를 함께 기록해요. 이 반칙을 팀 파울에도 넣을까요?
        </p>
      ) : null}
      <TeamFoulOptions otherFouls={otherFouls} sendsOff={sendsOff} onSelect={onSelect} />
    </div>
  );
}

export interface TeamFoulChangePanelProps {
  readonly otherFouls: number;
  readonly selected: boolean;
  /** 경고 누적 퇴장으로 합친 줄 — 두 번째 옐로의 답을 고치는 것임을 알린다. */
  readonly secondYellow?: boolean;
  /** 저장. 실패하면 throw — 패널이 안내를 보여 주고 열어 둔다. */
  readonly onSubmit: (teamFoul: boolean) => Promise<void>;
  /** 실패 문구. null 이면 안내 창이 따로 뜨는 오류라 여기에 그리지 않는다. */
  readonly failureMessage: (err: unknown) => string | null;
  readonly onPendingChange: (pending: boolean) => void;
  readonly onDone: () => void;
}

/** "고치기" 시트의 "팀 파울" 탭 — 누르면 바로 저장하고 닫는다. 지금 고른 칸을 누르면 그냥 닫는다. */
export function TeamFoulChangePanel({
  otherFouls,
  selected,
  secondYellow = false,
  onSubmit,
  failureMessage,
  onPendingChange,
  onDone,
}: TeamFoulChangePanelProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (teamFoul: boolean) => {
    if (teamFoul === selected) {
      onDone();
      return;
    }
    setPending(true);
    onPendingChange(true);
    setError(null);
    try {
      await onSubmit(teamFoul);
      onPendingChange(false);
      onDone();
    } catch (err) {
      setError(failureMessage(err));
      setPending(false);
      onPendingChange(false);
    }
  };

  return (
    <>
      {secondYellow ? (
        <p className="break-keep text-[length:var(--font-size-body-sm)] text-[var(--text-body)]">
          두 번째 옐로카드의 팀 파울이에요. 이어진 레드카드는 팀 파울로 세지 않아요.
        </p>
      ) : null}
      <TeamFoulOptions otherFouls={otherFouls} selected={selected} disabled={pending} onSelect={(value) => void save(value)} />
      {error !== null ? (
        <p role="alert" className="text-[length:var(--font-size-body-sm)] font-medium text-[var(--red700)]">
          {error}
        </p>
      ) : null}
    </>
  );
}
