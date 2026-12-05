'use client';

import { GitBranch, Grid3x3, ListPlus, Trophy } from 'lucide-react';
import { ScopedLink as Link } from '@/components/providers/navigation-scope';
import type { V1TournamentFormat } from '@/types/api';
import type { BracketCreateKey } from './bracket-tool-menus';

const SUB: Record<BracketCreateKey, string> = {
  template: '템플릿을 고르면 조와 경기가 한 번에 만들어져요. 팀은 나중에 넣어도 돼요.',
  stage: '단계 구성에 맞춰 조와 경기가 한 번에 만들어져요. 팀은 나중에 넣어도 돼요.',
  'multi-finals-create': '예선 조를 편성하면 토너먼트까지 한 번에 만들어져요.',
};

function FormatPreviewIllustration({ format, hasStagePlan }: { format?: V1TournamentFormat; hasStagePlan?: boolean }) {
  const mode = hasStagePlan ? 'staged' : (format ?? 'group_knockout');
  if (mode === 'league') {
    return (
      <div aria-hidden="true" className="grid grid-cols-3 gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-2.5">
        {['1R A vs B', '1R C vs D', '2R A vs C', '2R B vs D', '3R A vs D', '3R B vs C'].map((slot) => (
          <span key={slot} className="rounded-md bg-[var(--surface-soft)] px-2 py-1 text-center text-[length:var(--font-size-micro)] font-semibold text-[var(--text-muted)]">
            {slot}
          </span>
        ))}
      </div>
    );
  }
  return (
    <svg viewBox="0 0 260 88" aria-hidden="true" className="h-20 w-full rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-2 text-[var(--text-muted)]">
      {mode === 'group_knockout' || mode === 'league_knockouts' || mode === 'staged' ? (
        <>
          <rect x="8" y="8" width="66" height="30" rx="6" fill="var(--surface-soft)" stroke="var(--border)" />
          <text x="41" y="27" textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--text-strong)">A조 예선</text>
          <rect x="8" y="50" width="66" height="30" rx="6" fill="var(--surface-soft)" stroke="var(--border)" />
          <text x="41" y="69" textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--text-strong)">B조 예선</text>
          <path d="M74 23 H102 V36 H118 M74 65 H102 V52 H118" fill="none" stroke="var(--blue500)" strokeWidth="1.5" />
          <rect x="118" y="28" width="58" height="32" rx="6" fill="var(--blue50)" stroke="var(--blue500)" />
          <text x="147" y="48" textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--blue700)">결선 4강</text>
          <path d="M176 44 H196" fill="none" stroke="var(--blue500)" strokeWidth="1.5" />
          <rect x="196" y="28" width="56" height="32" rx="6" fill="var(--tint-blue)" stroke="var(--blue600)" />
          <text x="224" y="48" textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--blue700)">결승</text>
        </>
      ) : (
        <>
          <rect x="8" y="10" width="64" height="26" rx="6" fill="var(--surface-soft)" stroke="var(--border)" />
          <text x="40" y="27" textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--text-strong)">1번 vs 2번</text>
          <rect x="8" y="52" width="64" height="26" rx="6" fill="var(--surface-soft)" stroke="var(--border)" />
          <text x="40" y="69" textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--text-strong)">3번 vs 4번</text>
          <path d="M72 23 H98 V38 H114 M72 65 H98 V50 H114" fill="none" stroke="var(--blue500)" strokeWidth="1.5" />
          <rect x="114" y="30" width="64" height="28" rx="6" fill="var(--blue50)" stroke="var(--blue500)" />
          <text x="146" y="48" textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--blue700)">준결승</text>
          <path d="M178 44 H198" fill="none" stroke="var(--blue500)" strokeWidth="1.5" />
          <rect x="198" y="30" width="54" height="28" rx="6" fill="var(--tint-blue)" stroke="var(--blue600)" />
          <text x="225" y="48" textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--blue700)">결승</text>
        </>
      )}
    </svg>
  );
}

export function BracketEmptyState({ canWrite, create, onCreate, sixTeamNotice, infoHref, listHref, format, hasStagePlan, teamCount, onOpenFormatSwitch }: {
  canWrite: boolean;
  create: { key: BracketCreateKey; label: string } | null;
  onCreate: () => void;
  /** 6팀 일반 토너먼트인데 6강 방식을 아직 안 정한 대진 — 방식을 먼저 정하도록 안내한다. */
  sixTeamNotice: boolean;
  /** 6강 방식을 정하는 대회 정보 화면의 주소. */
  infoHref: string;
  /** 있으면 목록 보기(수동 조 만들기)로 가는 주소를 작은 글자 링크로 남긴다. */
  listHref?: string;
  format?: V1TournamentFormat;
  hasStagePlan?: boolean;
  teamCount?: number;
  onOpenFormatSwitch?: () => void;
}) {
  const showActionCards = canWrite && create !== null;
  const secondaryCount = Number(Boolean(canWrite && onOpenFormatSwitch)) + Number(Boolean(canWrite && listHref));

  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] p-5 shadow-[var(--shadow-card)] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[length:var(--font-size-subhead)] font-bold text-[var(--text-strong)]">아직 대진이 없어요</h2>
          <p className="mt-1 text-[length:var(--font-size-label)] text-[var(--text-muted)]">
            {showActionCards ? SUB[create.key] : '아직 만들어진 대진이 없어요.'}
          </p>
        </div>
        {typeof teamCount === 'number' && teamCount > 0 ? (
          <span className="rounded-full bg-[var(--surface-soft)] px-3 py-1 text-[length:var(--font-size-caption)] font-semibold tabular-nums text-[var(--text-body)]">
            현재 계획 {teamCount}팀 (미확정 팀은 빈 자리로 생성 가능)
          </span>
        ) : null}
      </div>

      {canWrite && sixTeamNotice ? (
        <p className="rounded-xl border border-[var(--border)] bg-[var(--surface-soft)] px-3 py-2 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
          6팀 대회예요. <Link href={infoHref} className="font-semibold text-[var(--blue700)] underline">6강 방식을 먼저 정해요</Link>
        </p>
      ) : null}

      {showActionCards ? (
        <div
          className={[
            'grid gap-3',
            secondaryCount >= 2 ? 'lg:grid-cols-3' : secondaryCount === 1 ? 'md:grid-cols-2' : 'grid-cols-1 max-w-xl',
          ].join(' ')}
        >
          {/* Card 1: Primary Visual Builder / Template */}
          <div className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--tint-blue-border)] bg-[var(--card-surface)] p-4">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 rounded-md bg-[var(--tint-blue)] px-2 py-0.5 text-[length:var(--font-size-micro)] font-bold text-[var(--blue700)]">
                  <Trophy size={12} aria-hidden="true" />
                  시각 대진 구성
                </span>
                <span className="text-[length:var(--font-size-micro)] font-semibold text-[var(--blue700)]">팀 미확정 상태 가능</span>
              </div>
              <FormatPreviewIllustration format={format} hasStagePlan={hasStagePlan} />
              <p className="text-[length:var(--font-size-caption)] text-[var(--text-body)]">
                그래픽 대진과 조 편성을 미리보며 한 번에 생성하고, 팀 자리는 나중에 드래그나 무작위로 채울 수 있어요.
              </p>
            </div>
            <button
              type="button"
              onClick={onCreate}
              className="inline-flex h-10 items-center justify-center rounded-xl bg-blue-500 px-4 text-[length:var(--font-size-label)] font-semibold text-white hover:bg-blue-600 transition-colors"
              style={{ color: 'var(--static-white)' }}
            >
              {create.label}
            </button>
          </div>

          {/* Card 2: Free Format / Team Count / Multi-Stage Switch */}
          {onOpenFormatSwitch ? (
            <div className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-soft)]/70 p-4">
              <div className="space-y-2">
                <span className="inline-flex items-center gap-1 rounded-md bg-[var(--card-surface)] px-2 py-0.5 text-[length:var(--font-size-micro)] font-semibold text-[var(--text-muted)]">
                  <GitBranch size={12} aria-hidden="true" />
                  유연한 방식 변경
                </span>
                <h3 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">방식 · 팀 수 · 단계 바꾸기</h3>
                <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                  토너먼트, 리그전, 조별+토너먼트, 여러 단계(자유 조합) 사이를 자유롭게 오가고 팀 수를 바로 조정해요.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenFormatSwitch}
                className="inline-flex h-10 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-4 text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)] hover:bg-[var(--blue50)] hover:text-[var(--blue700)] transition-colors"
              >
                방식·팀 수 바꾸기
              </button>
            </div>
          ) : null}

          {/* Card 3: Manual List Builder */}
          {listHref ? (
            <div className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-soft)]/70 p-4">
              <div className="space-y-2">
                <span className="inline-flex items-center gap-1 rounded-md bg-[var(--card-surface)] px-2 py-0.5 text-[length:var(--font-size-micro)] font-semibold text-[var(--text-muted)]">
                  <Grid3x3 size={12} aria-hidden="true" />
                  수동 편성
                </span>
                <h3 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">조와 경기를 직접 하나씩</h3>
                <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                  특수한 시드나 비정형 대진을 원하면 목록 보기에서 조를 직접 만들고 경기를 연결해 보세요.
                </p>
              </div>
              <Link
                href={listHref}
                replace
                scroll={false}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-4 text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)] hover:bg-[var(--card-surface-muted)] transition-colors"
              >
                <ListPlus size={15} aria-hidden="true" />
                직접 조 만들기
              </Link>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
