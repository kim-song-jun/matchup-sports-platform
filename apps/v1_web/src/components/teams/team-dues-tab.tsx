'use client';

import Link from 'next/link';
import { Copy } from 'lucide-react';
import { ErrorState } from '@/components/v1-ui/primitives';
import { useToast } from '@/components/v1-ui/toast';
import { useV1TeamDues } from '@/hooks/use-v1-api';
import { writeClipboard } from '@/lib/clipboard';
import { extractErrorMessage } from '@/lib/error-message';
import type { V1TeamDuesOverview } from '@/types/api';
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
 * 「아직 회비 관리 전이에요」만 보인다 — 장부·납부 기록은 시작한 뒤에만 생긴다. 시작 뒤에는 회비 정보 카드
 * (월 회비·납부일·팀 계좌 복사·총무)를 보인다. 납부 확인·장부는 다음 단계에서 이 탭에 붙는다.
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
    return <TeamDuesInfoCard setting={overview.setting} />;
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

/** 시작 뒤 — 회비 정보 카드. 계좌는 소속 회원에게만 오는 값이고, 은행 이름과 번호를 함께 복사한다. */
function TeamDuesInfoCard({ setting }: { setting: NonNullable<V1TeamDuesOverview['setting']> }) {
  const { showToast, toast } = useToast();
  const account = `${setting.bankName} ${setting.accountNumber}`;

  async function copyAccount() {
    const ok = await writeClipboard(account);
    showToast(ok ? '계좌번호를 복사했어요' : '복사하지 못했어요. 계좌번호를 길게 눌러 복사해 주세요.', ok ? 'success' : 'info');
  }

  return (
    <section className="tm-team-section" aria-label="회비">
      <div className="tm-card tm-team-dues-card">
        <h2 className="tm-text-body-lg tm-team-dues-card-title">회비 정보</h2>
        <dl className="tm-team-dues-rows">
          <div className="tm-team-dues-row">
            <dt>월 회비</dt>
            <dd className="tab-num">{formatDuesFee(setting.monthlyAmount)}</dd>
          </div>
          <div className="tm-team-dues-row">
            <dt>납부일</dt>
            <dd>{formatDuesDueDay(setting.dueDay)}</dd>
          </div>
          <div className="tm-team-dues-row tm-team-dues-row-account">
            <dt>팀 계좌</dt>
            <dd>
              <span className="tm-team-dues-account">
                <span className="tab-num tm-team-dues-account-number">{setting.accountNumber}</span>
                <span className="tm-text-caption">
                  {setting.bankName} · 예금주 {setting.accountHolder}
                </span>
              </span>
              <button className="tm-btn tm-btn-sm tm-btn-neutral" type="button" onClick={() => void copyAccount()} aria-label="계좌번호 복사">
                <Copy size={14} aria-hidden="true" />
                복사
              </button>
            </dd>
          </div>
          <div className="tm-team-dues-row">
            <dt>총무</dt>
            <dd className={setting.treasurer ? undefined : 'tm-team-dues-muted'}>{setting.treasurer?.displayName ?? '팀장이 맡아요'}</dd>
          </div>
        </dl>
        <p className="tm-text-caption tm-team-dues-soon">납부 확인과 팀 장부는 곧 이 탭에서 열려요.</p>
      </div>
      {toast}
    </section>
  );
}
