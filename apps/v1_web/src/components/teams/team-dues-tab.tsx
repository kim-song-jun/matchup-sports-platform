'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Copy } from 'lucide-react';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { ErrorState } from '@/components/v1-ui/primitives';
import { useToast } from '@/components/v1-ui/toast';
import { UserAvatar } from '@/components/v1-ui/user-avatar';
import { useV1TeamDues, useV1TeamDuesBillAction } from '@/hooks/use-v1-api';
import { writeClipboard } from '@/lib/clipboard';
import { formatAmountNumber, formatKstMeridiemTime, formatMonthDay } from '@/lib/date-utils';
import { extractErrorMessage } from '@/lib/error-message';
import { teamDuesBillStatusLabel } from '@/lib/v1-status-labels';
import type {
  V1TeamDuesBillAction,
  V1TeamDuesBillStatus,
  V1TeamDuesBoardBill,
  V1TeamDuesOverview,
} from '@/types/api';
import { TeamParticipationSkeleton } from './team-detail-profile';

/** 팀 정보의 월 회비(표시용) 한 줄 값. 정하지 않았으면 그렇다고 말한다. */
export function formatDuesFee(fee: number | null | undefined): string {
  if (fee == null) return '아직 안 정했어요';
  if (fee === 0) return '회비가 없어요';
  return `${fee.toLocaleString('ko-KR')}원`;
}

/** 납부일 — 31 은 「말일」로 저장돼 짧은 달엔 그 달 마지막 날이다. */
export function formatDuesDueDay(dueDay: number): string {
  return dueDay >= 31 ? '매달 말일까지' : `매달 ${dueDay}일까지`;
}

/**
 * 회비 탭(2026-12-07 사용자 확정 시안). 시작 전에는 팀장에게 시작 안내를, 나머지에게는 월 회비 한 줄과
 * 「아직 회비 관리 전이에요」만 보인다 — 장부·납부 기록은 시작한 뒤에만 생긴다. 시작 뒤에는 월 회비 납부
 * (회비 PR②)를 보인다. 장부는 다음 단계에서 이 탭에 붙는다.
 */
export function TeamDuesTab({ teamId }: { teamId: string }) {
  const dues = useV1TeamDues(teamId);

  if (dues.isPending) {
    return (
      <section className="tm-team-section" aria-label="회비">
        <TeamParticipationSkeleton label="회비 정보를 불러오는 중" />
      </section>
    );
  }
  if (dues.isError) {
    return (
      <section className="tm-team-section" aria-label="회비">
        <ErrorState
          compact
          title="회비 정보를 불러오지 못했어요"
          message={extractErrorMessage(dues.error, '잠시 후 다시 시도해 주세요.')}
          onRetry={() => void dues.refetch()}
          retryPending={dues.isFetching}
        />
      </section>
    );
  }

  const overview = dues.data;
  if (overview.started && overview.setting) {
    return <TeamDuesStarted teamId={teamId} overview={overview} setting={overview.setting} />;
  }
  if (overview.viewer.canStart) return <TeamDuesIntro teamId={teamId} />;
  return <TeamDuesNotStarted fee={overview.membershipFee} />;
}

/** 회원·매니저 · 시작 전 — 팀 정보 「가입 조건」 표와 같은 줄 모양으로 월 회비 한 줄 + 회색 안내. */
function TeamDuesNotStarted({ fee }: { fee: number | null }) {
  return (
    <section className="tm-team-section" aria-label="회비">
      <div className="tm-card tm-team-dues-card">
        <dl className="tm-team-dues-rows">
          <div className="tm-team-dues-row">
            <dt>월 회비</dt>
            <dd className={fee ? 'tab-num' : 'tm-team-dues-muted'}>{formatDuesFee(fee)}</dd>
          </div>
        </dl>
        <div className="tm-team-dues-note">
          <span aria-hidden="true">📒</span>
          <div>
            <p className="tm-text-label">아직 회비 관리 전이에요</p>
            <p className="tm-text-caption">팀장이 시작하면 내 납부 기록과 팀 장부를 여기서 볼 수 있어요.</p>
          </div>
        </div>
      </div>
    </section>
  );
}

const INTRO_BENEFITS = [
  { icon: '💸', tone: 'blue', title: '누가 냈는지 바로 보여요', sub: '회원이 「이체했어요」를 누르면 확인만 하면 돼요' },
  { icon: '📒', tone: 'green', title: '팀 장부가 저절로 쌓여요', sub: '확인한 회비는 장부에 자동으로 들어가요' },
  { icon: '🔔', tone: 'orange', title: '미납 알림도 대신 보내요', sub: '납부일에 안 낸 사람에게 한 번 알려요' },
] as const;

/** 팀장 · 시작 전 — 큰 제목 + 좋아지는 점 세 줄 + 시작 버튼(사용자 확정 토스식). */
function TeamDuesIntro({ teamId }: { teamId: string }) {
  return (
    <section className="tm-team-section tm-team-dues-intro" aria-labelledby="team-dues-intro-title">
      <h2 id="team-dues-intro-title" className="tm-team-dues-intro-title">
        팀 회비,
        <br />
        이제 여기서 관리해요
      </h2>
      <p className="tm-team-dues-intro-sub">이체 확인부터 장부까지 한 곳에서</p>
      <ul className="tm-team-dues-benefits">
        {INTRO_BENEFITS.map((benefit) => (
          <li key={benefit.title}>
            <span className="tm-team-dues-benefit-icon" style={{ background: `var(--${benefit.tone}50)` }} aria-hidden="true">
              {benefit.icon}
            </span>
            <span>
              <strong>{benefit.title}</strong>
              <span className="tm-text-caption">{benefit.sub}</span>
            </span>
          </li>
        ))}
      </ul>
      <Link className="tm-btn tm-btn-primary tm-btn-lg tm-btn-block" href={`/teams/${teamId}/dues/start`}>
        회비 관리 시작하기
      </Link>
    </section>
  );
}


type DuesSetting = NonNullable<V1TeamDuesOverview['setting']>;
type DuesMine = NonNullable<V1TeamDuesOverview['me']>;
type DuesBoard = NonNullable<V1TeamDuesOverview['board']>;
type MyBill = NonNullable<DuesMine['current']>;
type RunAction = (billId: string, action: V1TeamDuesBillAction, done: string) => Promise<void>;

/** "2026-12" → "12월". */
export function duesMonthLabel(period: string): string {
  return `${Number(period.slice(5))}월`;
}

/** 기한 "2026-12-10" → "10일까지". 날짜는 이미 그 달 안이라 일만 쓴다. */
export function duesDueLabel(dueDate: string): string {
  return `${Number(dueDate.slice(8, 10))}일까지`;
}

/** 다음 달 기한 — 「다음은 1월 10일까지」. 납부일이 그 달에 없으면(31일 → 2월) 그 달 마지막 날. */
export function nextDuesDueLabel(period: string, dueDay: number): string {
  const year = Number(period.slice(0, 4));
  const month = Number(period.slice(5));
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  const lastDay = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate();
  return `${nextMonth}월 ${Math.min(dueDay, lastDay)}일까지`;
}

/** 금액 「20,000원」 — 0원도 0원(걷힌 돈이 아직 없을 때). */
function won(amount: number): string {
  return `${formatAmountNumber(amount)}원`;
}

const STATUS_BADGE: Record<V1TeamDuesBillStatus, string> = {
  unpaid: 'tm-badge tm-badge-red',
  reported: 'tm-badge tm-badge-orange',
  paid: 'tm-badge tm-badge-green',
};

function whenLabel(at: string | null): string {
  if (at === null) return '';
  return [formatMonthDay(at), formatKstMeridiemTime(at)].filter(Boolean).join(' ');
}

/**
 * 시작 뒤(회비 PR② A안, 2026-12-07 사용자 선택). 팀장·총무는 맨 위 내 회비 한 줄 → 회비 관리(이번 달 현황·입금 확인)
 * → 회비 정보. 회원·매니저는 내 납부 기록 → 내 회비 → 회비 정보. 남의 미납 여부는 팀장·총무에게만 보인다.
 */
function TeamDuesStarted({ teamId, overview, setting }: { teamId: string; overview: V1TeamDuesOverview; setting: DuesSetting }) {
  const billAction = useV1TeamDuesBillAction(teamId);
  const { confirm, ConfirmModal } = useConfirm();
  const { showToast, toast } = useToast();
  /** 「팀장·총무가 / 팀장이」 — 조사까지 붙인 확인하는 사람. */
  const confirmer = setting.treasurer ? '팀장·총무가' : '팀장이';
  const confirmerTo = setting.treasurer ? '팀장·총무에게' : '팀장에게';

  const run: RunAction = async (billId, action, done) => {
    try {
      await billAction.mutateAsync({ billId, action });
      showToast(done, 'success');
    } catch (error) {
      showToast(extractErrorMessage(error, '처리하지 못했어요. 잠시 후 다시 시도해 주세요.'), 'info');
    }
  };

  async function reportMine(bill: MyBill) {
    const ok = await confirm({
      title: `${duesMonthLabel(bill.period)} 회비 ${won(bill.amount)}을 이체했나요?`,
      message: `${confirmerTo} 입금 확인을 부탁해요. 실제로 돈이 들어왔는지는 ${confirmer} 통장에서 확인해요.`,
      confirmLabel: '네, 이체했어요',
      cancelLabel: '아직이요',
    });
    if (ok) await run(bill.billId, 'report', '이체했다고 알렸어요');
  }

  const me = overview.me;
  const mine = me?.current ?? null;
  const busy = billAction.isPending;

  return (
    <section className="tm-team-section tm-team-dues-started" aria-label="회비">
      {overview.viewer.canManage ? (
        <>
          {mine ? <MyDuesStrip bill={mine} busy={busy} onReport={() => void reportMine(mine)} onCancel={() => void run(mine.billId, 'cancel-report', '이체 알림을 취소했어요')} /> : null}
          {overview.board ? <DuesBoardSection board={overview.board} busy={busy} confirm={confirm} run={run} /> : null}
          <DuesInfoCard setting={setting} showAccount onCopied={showToast} />
        </>
      ) : (
        <>
          {me ? <MyDuesHistory history={me.history} /> : null}
          {mine ? (
            <MyDuesCard
              bill={mine}
              setting={setting}
              confirmer={confirmer}
              busy={busy}
              onCopied={showToast}
              onReport={() => void reportMine(mine)}
              onCancel={() => void run(mine.billId, 'cancel-report', '이체 알림을 취소했어요')}
            />
          ) : null}
          <DuesInfoCard setting={setting} showAccount={mine === null} onCopied={showToast} />
        </>
      )}
      {ConfirmModal}
      {toast}
    </section>
  );
}

/** 팀장·총무 화면 맨 위 — 내 이번 달 회비 한 줄. */
function MyDuesStrip({ bill, busy, onReport, onCancel }: { bill: MyBill; busy: boolean; onReport: () => void; onCancel: () => void }) {
  return (
    <div className="tm-team-dues-strip">
      <div className="tm-team-dues-strip-text">
        <span className="tm-text-label">
          내 {duesMonthLabel(bill.period)} 회비 <span className="tab-num">{won(bill.amount)}</span>
        </span>
        <span className="tm-text-caption">
          {duesDueLabel(bill.dueDate)} · <span className={`tm-team-dues-status-${bill.status}`}>{teamDuesBillStatusLabel(bill.status)}</span>
        </span>
      </div>
      {bill.status === 'unpaid' ? (
        <button className="tm-btn tm-btn-sm tm-btn-primary" type="button" disabled={busy} onClick={onReport}>
          이체했어요
        </button>
      ) : null}
      {bill.status === 'reported' ? (
        <button className="tm-btn tm-btn-sm tm-btn-neutral" type="button" disabled={busy} onClick={onCancel}>
          취소
        </button>
      ) : null}
    </div>
  );
}

const HISTORY_MARK: Record<V1TeamDuesBillStatus | 'none', string> = { paid: '✓', reported: '…', unpaid: '!', none: '' };

/** 내 납부 기록 — 최근 6달 동그라미. 색과 함께 기호·읽기용 이름을 둔다(색만으로 구분하지 않기). */
function MyDuesHistory({ history }: { history: DuesMine['history'] }) {
  return (
    <div className="tm-team-dues-block">
      <h2 className="tm-text-body-lg tm-team-dues-heading">내 납부 기록</h2>
      <div className="tm-card tm-team-dues-history-card">
        <ol className="tm-team-dues-months">
          {history.map((month) => (
            <li key={month.period} className="tm-team-dues-month">
              <span
                className={`tm-team-dues-dot tm-team-dues-dot-${month.status}`}
                role="img"
                aria-label={`${duesMonthLabel(month.period)} ${month.status === 'none' ? '회비 관리 전' : teamDuesBillStatusLabel(month.status)}`}
              >
                {HISTORY_MARK[month.status]}
              </span>
              <span aria-hidden="true">{duesMonthLabel(month.period)}</span>
            </li>
          ))}
        </ol>
        <div className="tm-team-dues-legend" aria-hidden="true">
          <span><i className="tm-team-dues-dot-paid" />납부 완료</span>
          <span><i className="tm-team-dues-dot-reported" />확인 대기</span>
          <span><i className="tm-team-dues-dot-unpaid" />미납</span>
          <span>점선 = 회비 관리 전</span>
        </div>
      </div>
    </div>
  );
}

/** 회원 · 내 회비 카드 — 금액·기한·상태, 계좌 복사, 「이체했어요」/취소. 납부 완료면 완료 줄 하나. */
function MyDuesCard({
  bill,
  setting,
  confirmer,
  busy,
  onCopied,
  onReport,
  onCancel,
}: {
  bill: MyBill;
  setting: DuesSetting;
  confirmer: string;
  busy: boolean;
  onCopied: ShowToast;
  onReport: () => void;
  onCancel: () => void;
}) {
  const month = duesMonthLabel(bill.period);
  if (bill.status === 'paid') {
    return (
      <div className="tm-team-dues-block">
        <h2 className="tm-text-body-lg tm-team-dues-heading">내 회비</h2>
        <div className="tm-card tm-team-dues-done">
          <span className="tm-team-dues-done-icon" aria-hidden="true">✓</span>
          <div>
            <p className="tm-text-label">{month} 회비 납부 완료</p>
            <p className="tm-text-caption">
              {bill.paidAt ? `${formatMonthDay(bill.paidAt)}에 확인됐어요 · ` : ''}다음은 {nextDuesDueLabel(bill.period, setting.dueDay)}
            </p>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="tm-team-dues-block">
      <h2 className="tm-text-body-lg tm-team-dues-heading">내 회비</h2>
      <div className="tm-card tm-team-dues-due">
        <div className="tm-team-dues-due-top">
          <div className="tm-team-dues-due-text">
            <span className="tm-text-caption">
              {month} 회비 · {duesDueLabel(bill.dueDate)}
            </span>
            <span className="tm-team-dues-due-amount tab-num">{won(bill.amount)}</span>
          </div>
          <span className={STATUS_BADGE[bill.status]}>{teamDuesBillStatusLabel(bill.status)}</span>
        </div>
        {bill.status === 'unpaid' ? (
          <>
            <AccountBox setting={setting} onCopied={onCopied} />
            <button className="tm-btn tm-btn-primary tm-btn-lg tm-btn-block" type="button" disabled={busy} onClick={onReport}>
              이체했어요
            </button>
            <p className="tm-text-caption tm-team-dues-center">이체한 뒤 눌러 주세요. {confirmer} 확인하면 납부 완료가 돼요.</p>
          </>
        ) : (
          <>
            <p className="tm-text-caption">
              {whenLabel(bill.reportedAt)}에 이체했다고 알렸어요. {confirmer} 확인하면 납부 완료로 바뀌어요.
            </p>
            <button className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block" type="button" disabled={busy} onClick={onCancel}>
              취소
            </button>
          </>
        )}
      </div>
    </div>
  );
}

type ShowToast = ReturnType<typeof useToast>['showToast'];
type Confirm = ReturnType<typeof useConfirm>['confirm'];

/** 미납 목록은 처음에 이만큼만 보이고 「N명 더 보기」로 편다. */
const UNPAID_PREVIEW = 3;

/** 팀장·총무 · 회비 관리 — 이번 달 요약 + 입금 확인 대기 / 미납 / 납부 완료(접힘). */
function DuesBoardSection({ board, busy, confirm, run }: { board: DuesBoard; busy: boolean; confirm: Confirm; run: RunAction }) {
  const [showAllUnpaid, setShowAllUnpaid] = useState(false);
  const [showPaid, setShowPaid] = useState(false);
  const month = duesMonthLabel(board.period);
  const total = board.bills.length;
  const reported = board.bills.filter((b) => b.status === 'reported');
  const unpaid = board.bills.filter((b) => b.status === 'unpaid');
  const paid = board.bills.filter((b) => b.status === 'paid');
  const visibleUnpaid = showAllUnpaid ? unpaid : unpaid.slice(0, UNPAID_PREVIEW);
  const percent = (count: number) => (total === 0 ? 0 : (count / total) * 100);

  async function confirmPaid(bill: V1TeamDuesBoardBill) {
    const ok = await confirm({
      title: `${bill.displayName} · ${month} 회비`,
      message: `${won(board.amount)}이 팀 통장에 들어왔나요? ${bill.isViewer ? '확인하면 납부 완료가 돼요.' : '확인하면 납부 완료가 되고 회원에게 알려요.'}`,
      confirmLabel: '들어왔어요',
      cancelLabel: '닫기',
    });
    if (ok) await run(bill.billId, 'confirm', `${bill.displayName}님 입금을 확인했어요`);
  }

  async function undo(bill: V1TeamDuesBoardBill) {
    const back = bill.reportedAt ? '입금 확인 대기' : '미납';
    const ok = await confirm({
      title: '입금 확인을 되돌릴까요?',
      message: `${bill.displayName}님의 ${month} 회비가 다시 「${back}」으로 바뀌어요.`,
      confirmLabel: '되돌리기',
      cancelLabel: '닫기',
    });
    if (ok) await run(bill.billId, 'undo-confirm', '입금 확인을 되돌렸어요');
  }

  const name = (bill: V1TeamDuesBoardBill) => (bill.isViewer ? `${bill.displayName} (나)` : bill.displayName);

  return (
    <>
      <div className="tm-team-dues-block">
        <h2 className="tm-text-body-lg tm-team-dues-heading">회비 관리</h2>
        <div className="tm-card tm-team-dues-summary">
          <div className="tm-team-dues-summary-head">
            <span className="tm-text-label">
              {month} 회비 · <span className="tab-num">{won(board.amount)}</span>
            </span>
            <span className="tm-text-caption">{duesDueLabel(board.dueDate)}</span>
          </div>
          <div
            className="tm-team-dues-progress"
            role="img"
            aria-label={`${total}명 중 납부 완료 ${board.counts.paid}명, 확인 대기 ${board.counts.reported}명, 미납 ${board.counts.unpaid}명`}
          >
            <i className="tm-team-dues-progress-paid" style={{ width: `${percent(board.counts.paid)}%` }} />
            <i className="tm-team-dues-progress-reported" style={{ width: `${percent(board.counts.reported)}%` }} />
          </div>
          <dl className="tm-team-dues-counts">
            <div>
              <dt className="tm-text-caption">납부 완료</dt>
              <dd className="tab-num">{board.counts.paid}명</dd>
            </div>
            <div>
              <dt className="tm-text-caption">확인 대기</dt>
              <dd className="tab-num tm-team-dues-status-reported">{board.counts.reported}명</dd>
            </div>
            <div>
              <dt className="tm-text-caption">미납</dt>
              <dd className="tab-num tm-team-dues-status-unpaid">{board.counts.unpaid}명</dd>
            </div>
          </dl>
          <p className="tm-text-caption tab-num">
            걷힌 돈 {won(board.collected)} / 걷을 돈 {won(board.expected)}
          </p>
        </div>
      </div>

      {reported.length > 0 ? (
        <div className="tm-team-dues-block">
          <h3 className="tm-text-label tm-team-dues-group tm-team-dues-status-reported">입금 확인 대기 {reported.length}</h3>
          <ul className="tm-card tm-team-dues-list">
            {reported.map((bill) => (
              <DuesMemberRow
                key={bill.billId}
                bill={bill}
                name={name(bill)}
                sub={`${whenLabel(bill.reportedAt)} 이체`}
                action={
                  <button className="tm-btn tm-btn-sm tm-btn-primary" type="button" disabled={busy} onClick={() => void confirmPaid(bill)}>
                    입금 확인
                  </button>
                }
              />
            ))}
          </ul>
        </div>
      ) : null}

      {unpaid.length > 0 ? (
        <div className="tm-team-dues-block">
          <h3 className="tm-text-label tm-team-dues-group tm-team-dues-status-unpaid">미납 {unpaid.length}</h3>
          <ul className="tm-card tm-team-dues-list">
            {visibleUnpaid.map((bill) => (
              <DuesMemberRow
                key={bill.billId}
                bill={bill}
                name={name(bill)}
                action={
                  <button className="tm-btn tm-btn-sm tm-btn-neutral" type="button" disabled={busy} onClick={() => void confirmPaid(bill)}>
                    입금 확인
                  </button>
                }
              />
            ))}
            {unpaid.length > UNPAID_PREVIEW ? (
              <li>
                <button className="tm-team-dues-more" type="button" aria-expanded={showAllUnpaid} onClick={() => setShowAllUnpaid((v) => !v)}>
                  {showAllUnpaid ? '접기' : `${unpaid.length - UNPAID_PREVIEW}명 더 보기`}
                </button>
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}

      {paid.length > 0 ? (
        <div className="tm-team-dues-block">
          <h3 className="tm-text-label tm-team-dues-group tm-team-dues-group-muted">납부 완료 {paid.length}</h3>
          <ul className="tm-card tm-team-dues-list">
            {showPaid
              ? paid.map((bill) => (
                  <DuesMemberRow
                    key={bill.billId}
                    bill={bill}
                    name={name(bill)}
                    sub={[formatMonthDay(bill.paidAt), bill.confirmedByName, '확인'].filter(Boolean).join(' ')}
                    action={
                      <button className="tm-btn tm-btn-sm tm-btn-ghost" type="button" disabled={busy} onClick={() => void undo(bill)}>
                        되돌리기
                      </button>
                    }
                  />
                ))
              : null}
            <li>
              <button className="tm-team-dues-more" type="button" aria-expanded={showPaid} onClick={() => setShowPaid((v) => !v)}>
                {showPaid ? '접기' : `${paid.length}명 펼치기`}
              </button>
            </li>
          </ul>
        </div>
      ) : null}
    </>
  );
}

function DuesMemberRow({ bill, name, sub, action }: { bill: V1TeamDuesBoardBill; name: string; sub?: string; action: ReactNode }) {
  return (
    <li className="tm-team-dues-member">
      <UserAvatar imageUrl={bill.profileImageUrl} size={36} />
      <span className="tm-team-dues-member-text">
        <span className="tm-text-label">{name}</span>
        {sub ? <span className="tm-text-caption">{sub}</span> : null}
      </span>
      {action}
    </li>
  );
}

/** 팀 계좌 — 은행 이름과 번호를 함께 복사한다. 계좌는 소속 회원에게만 오는 값이다. */
function AccountBox({ setting, onCopied }: { setting: DuesSetting; onCopied: ShowToast }) {
  async function copyAccount() {
    const ok = await writeClipboard(`${setting.bankName} ${setting.accountNumber}`);
    onCopied(ok ? '계좌번호를 복사했어요' : '복사하지 못했어요. 계좌번호를 길게 눌러 복사해 주세요.', ok ? 'success' : 'info');
  }
  return (
    <div className="tm-team-dues-account-box">
      <span className="tm-team-dues-account">
        <span className="tab-num tm-team-dues-account-number">
          {setting.bankName} {setting.accountNumber}
        </span>
        <span className="tm-text-caption">예금주 {setting.accountHolder}</span>
      </span>
      <button className="tm-btn tm-btn-sm tm-btn-neutral" type="button" onClick={() => void copyAccount()} aria-label="계좌번호 복사">
        <Copy size={14} aria-hidden="true" />
        복사
      </button>
    </div>
  );
}

/** 회비 정보 — 월 회비·납부일·총무(팀장·총무 화면과 내 청구가 없는 회원은 팀 계좌도). */
function DuesInfoCard({ setting, showAccount, onCopied }: { setting: DuesSetting; showAccount: boolean; onCopied: ShowToast }) {
  return (
    <div className="tm-team-dues-block">
      <h2 className="tm-text-label tm-team-dues-heading tm-team-dues-group-muted">회비 정보</h2>
      <div className="tm-card tm-team-dues-info">
        <dl className="tm-team-dues-rows">
          <div className="tm-team-dues-row">
            <dt>월 회비</dt>
            <dd className="tab-num">{formatDuesFee(setting.monthlyAmount)}</dd>
          </div>
          <div className="tm-team-dues-row">
            <dt>납부일</dt>
            <dd>{formatDuesDueDay(setting.dueDay)}</dd>
          </div>
          <div className="tm-team-dues-row">
            <dt>총무</dt>
            <dd className={setting.treasurer ? undefined : 'tm-team-dues-muted'}>{setting.treasurer?.displayName ?? '팀장이 맡아요'}</dd>
          </div>
        </dl>
        {showAccount ? <AccountBox setting={setting} onCopied={onCopied} /> : null}
      </div>
    </div>
  );
}
