'use client';

import { Check, X } from 'lucide-react';
import { useState } from 'react';
import { AlertBanner, Card } from '@/components/v1-ui/primitives';
import {
  internalMatchErrorMessageUnlessGated,
  useAnswerInternalMatchVote,
  type InternalMatchDetail,
  type InternalMatchVote,
  type InternalMatchVoteAnswer,
} from '@/hooks/use-team-internal-matches';

const ANSWER_LABEL: Record<InternalMatchVoteAnswer, string> = { GOING: '참석', NOT_GOING: '불참', NO_RESPONSE: '미응답' };
const TAB_ORDER: InternalMatchVoteAnswer[] = ['GOING', 'NOT_GOING', 'NO_RESPONSE'];
const COUNT_KEY = { GOING: 'going', NOT_GOING: 'notGoing', NO_RESPONSE: 'noResponse' } as const;
const WHO_PREVIEW_COUNT = 6;

/**
 * 참석/불참 버튼. 아직 안 답했을 땐 둘 다 같은 흰 버튼(어느 쪽도 눌린 것처럼 보이지 않게),
 * 답하면 고른 쪽만 색이 찬다(참석 파랑 채움 / 불참 빨간 테두리·연한 빨강 배경). 색만이 아니라 ✓·✕ 아이콘과 글자를 함께 쓴다.
 */
export function InternalMatchRsvpButtons({
  value,
  disabled,
  onAnswer,
}: {
  value: InternalMatchVoteAnswer | null;
  disabled: boolean;
  onAnswer: (status: 'GOING' | 'NOT_GOING') => void;
}) {
  const base = {
    minHeight: 44,
    borderRadius: 'var(--radius-control)',
    border: '1.5px solid var(--border-strong)',
    background: 'var(--surface)',
    color: 'var(--text-strong)',
    font: 'inherit',
    fontSize: 'var(--font-size-body)',
    fontWeight: 600,
    display: 'flex',
    gap: 6,
    alignItems: 'center',
    justifyContent: 'center',
    opacity: disabled ? 0.55 : 1,
  } as const;
  const going = value === 'GOING';
  const notGoing = value === 'NOT_GOING';
  return (
    <div role="group" aria-label="내 참석 여부" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
      <button
        type="button"
        aria-pressed={going}
        disabled={disabled}
        onClick={() => onAnswer('GOING')}
        style={{ ...base, ...(going ? { background: 'var(--blue500)', borderColor: 'var(--blue500)', color: '#fff' } : null) }}
      >
        <Check size={18} aria-hidden="true" style={{ color: going ? '#fff' : 'var(--green600)' }} />
        참석
      </button>
      <button
        type="button"
        className="tm-on-tint"
        aria-pressed={notGoing}
        disabled={disabled}
        onClick={() => onAnswer('NOT_GOING')}
        style={{ ...base, ...(notGoing ? { background: 'var(--red50)', borderColor: 'var(--red500)', color: 'var(--red700)' } : null) }}
      >
        <X size={18} aria-hidden="true" style={{ color: notGoing ? 'var(--red700)' : 'var(--text-muted)' }} />
        불참
      </button>
    </div>
  );
}

function CountCells({ vote, canManage, active, onPick }: { vote: InternalMatchVote; canManage: boolean; active: InternalMatchVoteAnswer | null; onPick: (answer: InternalMatchVoteAnswer) => void }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, textAlign: 'center' }}>
      {TAB_ORDER.map((answer) => {
        const selected = active === answer;
        const style = {
          minHeight: 44,
          borderRadius: 'var(--radius-control)',
          padding: '10px 0',
          border: `1.5px solid ${selected ? 'var(--blue500)' : 'transparent'}`,
          color: 'inherit',
          font: 'inherit',
          display: 'block',
        } as const;
        const inner = (
          <>
            <b className="tab-num" style={{ display: 'block', fontSize: 'var(--font-size-heading)', color: selected ? 'var(--blue700)' : undefined }}>{vote.counts[COUNT_KEY[answer]]}</b>
            <span className="tm-text-caption">{ANSWER_LABEL[answer]}</span>
          </>
        );
        // 팀장·매니저만 숫자를 눌러 명단을 본다. 일반 팀원에게는 숫자만 보이고 눌리지 않는다.
        return canManage ? (
          <button key={answer} type="button" className="tm-on-tint" aria-pressed={selected} onClick={() => onPick(answer)} style={{ ...style, background: selected ? 'var(--blue50)' : 'var(--surface-soft)' }}>{inner}</button>
        ) : (
          <div key={answer} className="tm-on-tint" style={{ ...style, background: selected ? 'var(--blue50)' : 'var(--surface-soft)' }}>{inner}</div>
        );
      })}
    </div>
  );
}

/** 참석 투표 중인 경기의 현황(숫자 → 팀장·매니저는 눌러서 명단)과 내 참석/불참 답하기. */
export function InternalMatchVotePanel({ teamId, match }: { teamId: string; match: InternalMatchDetail }) {
  const vote = match.vote;
  const answer = useAnswerInternalMatchVote(teamId, match.id);
  const [tab, setTab] = useState<InternalMatchVoteAnswer | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!vote) return null;

  const rows = tab && vote.attendees ? vote.attendees.filter((row) => row.status === tab) : [];
  const shown = expanded ? rows : rows.slice(0, WHO_PREVIEW_COUNT);
  const open = !vote.closed && match.status === 'voting';

  function onAnswer(status: 'GOING' | 'NOT_GOING') {
    if (!vote) return;
    setError(null);
    answer.mutate(
      { scheduleId: vote.scheduleId, status, expectedVersion: vote.myVersion },
      { onError: (err) => setError(internalMatchErrorMessageUnlessGated(err, '답하지 못했어요. 잠시 후 다시 시도해 주세요.')) },
    );
  }

  return (
    <>
      <Card>
        <div className="tm-text-label" style={{ marginBottom: 12, color: 'var(--text-muted)' }}>참석 현황</div>
        <CountCells
          vote={vote}
          canManage={vote.attendees !== null}
          active={tab}
          onPick={(next) => { setTab((current) => (current === next ? null : next)); setExpanded(false); }}
        />
        {vote.attendees !== null && match.status === 'voting' ? (
          <p className="tm-text-caption" style={{ margin: '12px 0 0' }}>
            숫자를 누르면 누가 답했는지 볼 수 있어요 · 마감 3시간 전에 미응답자에게 자동으로 알려요
          </p>
        ) : null}
      </Card>

      {tab && vote.attendees ? (
        <Card>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 8 }}>
            <div className="tm-text-body-lg">{ANSWER_LABEL[tab]} <span className="tab-num">{rows.length}</span>명</div>
            <span className="tm-text-caption">팀장·매니저만 볼 수 있어요</span>
          </div>
          {rows.length === 0 ? (
            <p className="tm-text-caption" style={{ margin: 0 }}>해당하는 팀원이 없어요.</p>
          ) : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 4 }}>
              {shown.map((row) => (
                <li key={row.userId} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '4px 0' }}>
                  <span className="tm-text-body">{row.name}</span>
                  <span className="tm-text-caption">{ANSWER_LABEL[row.status]}</span>
                </li>
              ))}
            </ul>
          )}
          {rows.length > shown.length ? (
            <button type="button" className="tm-btn tm-btn-sm tm-btn-neutral" style={{ marginTop: 8 }} onClick={() => setExpanded(true)}>
              {rows.length - shown.length}명 더 보기
            </button>
          ) : null}
        </Card>
      ) : null}

      {match.status === 'voting' ? (
        <Card>
          <div className="tm-text-label" style={{ marginBottom: 12, color: 'var(--text-muted)' }}>내 참석</div>
          <InternalMatchRsvpButtons value={vote.myStatus === 'NO_RESPONSE' ? null : vote.myStatus} disabled={!open || answer.isPending} onAnswer={onAnswer} />
          <p className="tm-text-caption" style={{ margin: '8px 0 0' }}>
            {open ? '마감 전까지 바꿀 수 있어요.' : '응답이 마감됐어요. 더는 바꿀 수 없어요.'}
          </p>
          {error ? <div style={{ marginTop: 12 }}><AlertBanner tone="error" message={error} /></div> : null}
        </Card>
      ) : null}
    </>
  );
}
