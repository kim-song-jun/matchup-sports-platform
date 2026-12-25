'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ScopedLink as Link } from '@/components/providers/navigation-scope';
import { AlertTriangle, ArrowRight, CheckCircle2, ExternalLink, Eye, EyeOff } from 'lucide-react';
import { AdminButton, AdminKpiCard, AdminKpiGridSkeleton, AdminLinkButton } from '@/components/admin';
import { useV1AdminTournament } from '@/hooks/admin/use-v1-admin-tournaments';
import { useStagePlanView } from '@/hooks/use-stage-plan';
import { StageTieNotice, stageTieDecideHref } from '@/components/admin/stages/stage-tie-notice';
import { pendingStageTieDecisions } from '@/lib/stage-ties';
import { isBracketPublished } from '@/lib/bracket-visibility';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { formatDate, formatDateRange } from './tournament-admin-shared';
import { useTournamentAdmin } from './tournament-admin-context';
import { INFO_NEED_TIER_LABEL } from './info-sections';
import {
  buildTournamentSetupItems,
  resolveNextMilestone,
  resolveParticipantScreen,
  type ParticipantScreenView,
  type TournamentSetupItem,
} from './tournament-overview-model';

const FOCUS_RING = 'focus-visible:outline-2 focus-visible:outline-[var(--blue500)] focus-visible:outline-offset-2';

/**
 * 대회 상세의 기본 진입 화면(M4-3). 편집은 하지 않는다 — 지금 상태가 어떤지, 무엇이
 * 비어 있는지, 어디로 가야 고치는지만 보여준다. 편집 진입점은 각 섹션이 갖는다.
 */
export function TournamentOverviewSection() {
  const { tournamentId, basePath: managementBasePath, liveBase, overviewAdvance } = useTournamentAdmin();
  const { data: tournament, isPending, isError, error, refetch } = useV1AdminTournament(tournamentId);
  const stageView = useStagePlanView(tournamentId, { enabled: Boolean(tournament?.stagePlan?.autoAdvance) });
  const ties = useMemo(() => (stageView.data ? pendingStageTieDecisions(stageView.data) : []), [stageView.data]);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // 처음 렌더에서만 잡아 둔다 — 주소에서 created 를 지운 뒤에도 같은 화면에 있는 동안은 (초안인 한) 안내가 남는다.
  const [justCreated] = useState(() => searchParams.get('created') === '1');
  const clearedCreated = useRef(false);

  useEffect(() => {
    if (!justCreated || clearedCreated.current) return;
    clearedCreated.current = true;
    const rest = new URLSearchParams(searchParams.toString());
    rest.delete('created');
    const query = rest.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [justCreated, pathname, router, searchParams]);

  if (isPending) return <AdminKpiGridSkeleton count={3} />;

  if (isError || !tournament) {
    return (
      <div className="p-4 bg-[var(--red50)] border border-[var(--tint-red-border)] rounded-xl flex items-center gap-3">
        <p className="text-[length:var(--font-size-body-sm)] text-[var(--red700)] flex-1">
          {extractOperatorErrorMessage(error, '대회 정보를 불러오지 못했어요.')}
        </p>
        <AdminButton
          variant="secondary"
          size="sm"
          onClick={() => void refetch()}
        >
          다시 시도
        </AdminButton>
      </div>
    );
  }

  const now = new Date();
  const milestone = resolveNextMilestone(tournament, now);
  const basePath = managementBasePath ?? `/admin/tournaments/${tournamentId}`;
  const items = buildTournamentSetupItems(tournament, now, basePath);
  const counts = tournament.operationCounts;
  const registrations = counts?.registrations ?? tournament.registrationCount;
  const fixtures = counts?.fixtures ?? 0;
  const announcements = counts?.announcements ?? 0;
  // 막 만든 초안은 세 숫자가 모두 0 이라 보여 줄 사실이 없다 — 줄째 감춘다.
  const showKpi = !(tournament.status === 'draft' && registrations === 0 && fixtures === 0 && announcements === 0);
  const bracketPublished = isBracketPublished(tournament.bracketPublishedAt, tournament.bracketPublishScheduledAt, now);

  return (
    <div className="tm-content-enter flex flex-col gap-6 break-keep">
      {justCreated && tournament.status === 'draft' && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-xl bg-[var(--blue50)] px-4 py-3 text-[length:var(--font-size-body-sm)] font-medium text-[var(--blue700)]"
        >
          <CheckCircle2 size={16} className="shrink-0" aria-hidden="true" />
          초안을 만들었어요. 접수를 시작하기 전까지 참가자에게 보이지 않아요.
        </p>
      )}

      {/* 요약 줄 — 상태는 머리의 칩이 말하므로 여기서는 「지금 무엇을 기다리는가」와 날짜 사실만 둔다 */}
      <section
        aria-label="대회 진행 상태"
        className={[
          'rounded-2xl border p-4 md:p-5 flex flex-col gap-2',
          milestone.overdue
            ? 'bg-[var(--tint-orange)] border-[var(--tint-orange-border)] tm-on-tint'
            : 'bg-[var(--card-surface)] border-[var(--list-row-border)]',
        ].join(' ')}
      >
        {milestone.overdue && (
          <span className="inline-flex items-center gap-1 self-start text-[length:var(--font-size-caption)] font-bold text-[var(--orange700)]">
            <AlertTriangle size={13} aria-hidden="true" />
            확인 필요
          </span>
        )}
        <p className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">
          {milestone.headline}
        </p>
        {/* 폰은 라벨 칸을 가장 긴 라벨에 맞춘 두 열이라 값이 줄마다 같은 x 에서 시작한다. */}
        <dl className="mt-1 grid grid-cols-[max-content_minmax(0,1fr)] items-baseline gap-x-3 gap-y-2 sm:grid-cols-3 sm:items-start sm:gap-x-4">
          <OverviewFact
            label="경기 일정"
            value={tournament.scheduledAt ? formatDateRange(tournament.scheduledAt, tournament.scheduledEndAt) : null}
          />
          <OverviewFact label="신청 마감" value={tournament.registrationDeadlineAt ? formatDate(tournament.registrationDeadlineAt) : null} />
          <OverviewFact label="명단 제출 마감" value={tournament.rosterDeadlineAt ? formatDate(tournament.rosterDeadlineAt) : null} />
        </dl>
        {overviewAdvance ? (
          <div
            className={[
              'mt-2 flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between',
              milestone.overdue ? 'border-[var(--tint-orange-border)]' : 'border-[var(--border)]',
            ].join(' ')}
          >
            <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{overviewAdvance.hint}</p>
            <AdminButton
              variant={overviewAdvance.emphasis === 'primary' ? 'primary' : 'secondary'}
              size="md"
              disabled={overviewAdvance.busy}
              onClick={overviewAdvance.onClick}
              className="w-full sm:w-auto sm:shrink-0"
            >
              {overviewAdvance.label}
            </AdminButton>
          </div>
        ) : null}
      </section>

      {/* 규모 — 각 숫자에서 그 섹션으로 바로 간다 */}
      {showKpi && (
        <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[var(--list-row-border)] overflow-hidden rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)]">
          <AdminKpiCard
            flat
            label="신청 팀"
            value={registrations}
            sub={`정원 ${tournament.teamCount}팀`}
            href={`${basePath}/registrations`}
            ariaLabel={`신청 팀 ${registrations}팀, 신청 관리로 이동`}
          />
          <AdminKpiCard
            flat
            label="경기"
            value={fixtures}
            sub={fixtures === 0 ? '아직 없어요' : bracketPublished ? '대진표 공개' : '대진표 아직 비공개'}
            href={`${basePath}/bracket`}
            ariaLabel={`경기 ${fixtures}개, 대진 관리로 이동`}
          />
          <AdminKpiCard
            flat
            label="공지"
            value={announcements}
            sub={announcements === 0 ? '아직 없어요' : undefined}
            href={`${basePath}/announcements`}
            ariaLabel={`공지 ${announcements}건, 공지로 이동`}
          />
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px] xl:items-start">
        <div className="flex min-w-0 flex-col gap-3">
          <StageTieNotice ties={ties} decideHref={(poolKey) => stageTieDecideHref(basePath, poolKey)} />
          <SetupCard
            items={items}
            isDraft={tournament.status === 'draft'}
            isCompleted={tournament.status === 'completed'}
            basePath={basePath}
            liveBase={liveBase ?? `/admin/live/${encodeURIComponent(tournamentId)}`}
          />
        </div>
        <ParticipantScreenCard
          tournamentId={tournamentId}
          view={resolveParticipantScreen(tournament)}
        />
      </div>
    </div>
  );
}

function OverviewFact({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="contents sm:flex sm:flex-col sm:gap-0.5">
      <dt className="text-[length:var(--font-size-caption)] text-[var(--text-caption)]">{label}</dt>
      <dd
        className={`text-[length:var(--font-size-body-sm)] ${value ? 'text-[var(--text-strong)]' : 'text-[var(--text-muted)]'}`}
      >
        {value ?? '아직 없어요'}
      </dd>
    </div>
  );
}

function SetupCard({
  items,
  isDraft,
  isCompleted,
  basePath,
  liveBase,
}: {
  items: TournamentSetupItem[];
  isDraft: boolean;
  isCompleted: boolean;
  basePath: string;
  liveBase: string;
}) {
  if (items.length === 0) {
    if (isCompleted) {
      const wrapUpLinks = [
        { label: '통계', description: '득점·실점·어시스트 집계를 확인해요', href: `${basePath}/statistics` },
        { label: '시상', description: '개인·팀 어워드를 등록해요', href: `${basePath}/awards` },
        { label: '리뷰 관리', description: '참가자 후기와 공개 상태를 확인해요', href: `${basePath}/reviews` },
        { label: '영상', description: '경기 하이라이트와 영상을 올릴 수 있어요', href: `${liveBase}/videos` },
      ];
      return (
        <section
          aria-label="대회 마무리 체크리스트"
          className="bg-[var(--card-surface)] rounded-2xl border border-[var(--list-row-border)] overflow-hidden"
        >
          <div className="px-5 py-4 border-b border-[var(--list-row-border)]">
            <h2 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">
              대회 마무리 체크리스트
            </h2>
            <p className="mt-0.5 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
              대회가 종료됐어요. 사후 정리 항목으로 바로 이동할 수 있어요.
            </p>
          </div>
          <ul className="divide-y divide-[var(--list-row-border)]">
            {wrapUpLinks.map((entry) => (
              <li key={entry.label} className="flex items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <p className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)]">{entry.label}</p>
                  <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{entry.description}</p>
                </div>
                <AdminLinkButton href={entry.href} variant="ghost" size="sm" className="-mr-2 text-[var(--blue700)]">
                  이동
                  <ArrowRight size={13} aria-hidden="true" />
                </AdminLinkButton>
              </li>
            ))}
          </ul>
        </section>
      );
    }
    return (
      <div className="flex items-center gap-3 p-4 bg-[var(--green50)] border border-[var(--green500)]/25 rounded-xl">
        <CheckCircle2 size={18} className="text-[var(--green600)] shrink-0" aria-hidden="true" />
        <p className="text-[length:var(--font-size-body-sm)] text-[var(--text-strong)]">
          비어 있는 설정이 없어요.
        </p>
      </div>
    );
  }

  const primaryKey = items.find((item) => item.tier === 'required')?.key;

  return (
    <section
      aria-label="채워야 할 설정"
      className="bg-[var(--card-surface)] rounded-2xl border border-[var(--list-row-border)]"
    >
      <div className="px-5 py-4 border-b border-[var(--list-row-border)]">
        <h2 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">
          채워야 할 설정 {items.length}건
        </h2>
        {isDraft && (
          <p className="mt-0.5 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
            접수를 시작하기 전에 확인해 주세요.
          </p>
        )}
      </div>
      <ul>
        {items.map((item) => (
          <li
            key={item.key}
            className="flex items-center gap-3 px-5 py-3 border-b border-[var(--list-row-border)] last:border-b-0"
          >
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[length:var(--font-size-label)] font-medium text-[var(--text-strong)]">{item.label}</p>
                <span className={`tm-badge tm-badge-sm ${item.tier === 'required' ? 'tm-badge-orange' : 'tm-badge-grey'}`}>
                  {INFO_NEED_TIER_LABEL[item.tier]}
                </span>
              </div>
              {item.detail ? <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] [text-wrap:pretty] [word-break:keep-all] [overflow-wrap:anywhere]">{item.detail}</p> : null}
            </div>
            {item.key === primaryKey ? (
              <AdminLinkButton href={item.href} variant="primary" size="md">
                {item.actionLabel}
              </AdminLinkButton>
            ) : (
              <AdminLinkButton
                href={item.href}
                variant="ghost"
                size="sm"
                className="-mr-2 text-[var(--blue700)]"
              >
                {item.actionLabel}
                <ArrowRight size={13} aria-hidden="true" />
              </AdminLinkButton>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ParticipantScreenCard({
  tournamentId,
  view,
}: {
  tournamentId: string;
  view: ParticipantScreenView;
}) {
  const badgeClass = view.badge.visible ? 'tm-badge-blue' : 'tm-badge-grey';
  const BadgeIcon = view.badge.visible ? Eye : EyeOff;

  return (
    <section
      aria-label="참가자 화면"
      className="flex flex-col gap-3 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">참가자 화면</h2>
        <span className={`tm-badge tm-badge-sm inline-flex items-center gap-1 ${badgeClass}`}>
          <BadgeIcon size={12} aria-hidden="true" />
          {view.badge.label}
        </span>
      </div>
      <p className="text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">{view.description}</p>
      {view.unavailableReason ? (
        <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{view.unavailableReason}</p>
      ) : (
        <AdminLinkButton
          href={`/tournaments/${tournamentId}`}
          variant="secondary"
          size="sm"
          className="self-start"
        >
          참가자에게 보이는 화면 열기
          <ExternalLink size={13} aria-hidden="true" />
        </AdminLinkButton>
      )}
    </section>
  );
}
