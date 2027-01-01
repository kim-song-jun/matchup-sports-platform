'use client';
import { TeamMatchImagesPreview } from '@/components/team-matches/team-match-images';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { ArrowLeft, CalendarClock, ListOrdered, Trophy, Users } from 'lucide-react';
import {
  AdminButton,
  AdminDetailRow,
  AdminEmpty,
  AdminLinkButton,
  AdminPageHeader,
  AdminReasonModal,
  AdminStatusPill,
  AdminSummaryItem,
  AdminTableSkeleton,
  AdminToasts,
  STATUS_META,
  useAdminToast,
} from '@/components/admin';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import {
  useV1AdminTeamMatch,
  useV1ApproveAdminTeamMatchApplication,
  useV1ChangeTeamMatchStatus,
  useV1RejectAdminTeamMatchApplication,
} from '@/hooks/admin/use-v1-admin-moderation';
import { formatAdminDateTime } from '@/lib/date-utils';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { randomUuid } from '@/lib/uuid';
import type { V1AdminTeamMatchDetail } from '@/types/api';
import { matchGenderRuleLabel } from '@/lib/v1-status-labels';
import { useAdminListReturnHref } from '../../use-admin-url-list-query';

/**
 * 팀매치 상세.
 *
 * 라이브 경기 상태는 여기서 보여주지 않는다 — 그건 현장 콘솔(`/admin/live/:id`)의 일이고,
 * 같은 정보를 두 화면이 각자 그리면 어느 쪽이 최신인지 알 수 없게 된다. 대신 연결된 게임이
 * 있는지만 알린다. 상태 변경도 목록이 계속 담당한다(이중 편집 진입점을 만들지 않는다).
 */

const APPLICATION_STATUS_LABEL: Record<string, string> = {
  requested: '신청',
  approved: '승인',
  rejected: '거절',
  withdrawn: '철회',
};

// '목록'은 그 목록을 마지막으로 본 주소(검색·필터·페이지)로 돌아간다(MD-QA #21).
function BackLink() {
  const href = useAdminListReturnHref('/admin/team-matches');
  return (
    <AdminLinkButton href={href} variant="secondary" icon={<ArrowLeft size={15} aria-hidden="true" />}>
      목록
    </AdminLinkButton>
  );
}

function Applications({ teamMatch }: { teamMatch: V1AdminTeamMatchDetail }) {
  const truncated = teamMatch.applications.length < teamMatch.applicationCount;
  const isPlatformRecruitment = teamMatch.platformManaged && !teamMatch.league && !teamMatch.tournament;
  const canWrite = useAdminCanWrite();
  const approvedCount = teamMatch.applications.filter((application) => application.status === 'approved').length;
  const [pendingApplicationId, setPendingApplicationId] = useState('');
  const [rejectingApplicationId, setRejectingApplicationId] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [message, setMessage] = useState('');
  const approval = useV1ApproveAdminTeamMatchApplication(teamMatch.teamMatchId);
  const rejection = useV1RejectAdminTeamMatchApplication(teamMatch.teamMatchId);

  const approveApplication = async (applicationId: string) => {
    if (!canWrite || !isPlatformRecruitment || teamMatch.status !== 'recruiting') return;
    setPendingApplicationId(applicationId);
    setMessage('');
    try {
      const result = await approval.mutateAsync({ applicationId, body: { clientCommandId: randomUuid() } });
      setMessage(
        result.teamMatchStatus === 'matched'
          ? '두 번째 팀을 승인해 매치를 확정했어요. 경기와 양 팀 일정이 생성됐어요.'
          : '첫 번째 팀을 승인했어요. 두 번째 참가팀을 승인하면 매치가 확정돼요.',
      );
    } catch (error) {
      setMessage(extractOperatorErrorMessage(error, '참가팀을 승인하지 못했어요.'));
    } finally {
      setPendingApplicationId('');
    }
  };

  const rejectApplication = async (applicationId: string) => {
    const reason = rejectReason.trim();
    if (!canWrite || !isPlatformRecruitment || teamMatch.status !== 'recruiting' || !reason) return;
    setPendingApplicationId(applicationId);
    setMessage('');
    try {
      await rejection.mutateAsync({
        applicationId,
        body: { clientCommandId: randomUuid(), reason },
      });
      setMessage('참가 신청을 거절했어요. 신청 팀에 사유가 안내돼요.');
      setRejectingApplicationId('');
      setRejectReason('');
    } catch (error) {
      setMessage(extractOperatorErrorMessage(error, '참가 신청을 거절하지 못했어요.'));
    } finally {
      setPendingApplicationId('');
    }
  };
  return (
    <section className="rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-5" aria-label={isPlatformRecruitment ? '참가팀 신청' : '상대팀 신청'}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">{isPlatformRecruitment ? '참가팀 신청' : '상대팀 신청'}</h2>
        <span className="text-[length:var(--font-size-body-sm)] font-semibold tabular-nums text-[var(--text-muted)]">
          {/* 서버가 최근 50건만 내려준다 — 총계만 적으면 목록이 전부인 것처럼 읽힌다. */}
          {truncated ? `${teamMatch.applications.length} / ${teamMatch.applicationCount}건` : `${teamMatch.applicationCount}건`}
        </span>
      </div>
      {truncated && (
        <p className="mt-2 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">최근 {teamMatch.applications.length}건만 표시해요.</p>
      )}
      {teamMatch.applications.length > 0 ? (
        <ol className="mt-4 flex flex-col gap-2">
          {teamMatch.applications.map((application) => (
            <li key={application.applicationId} className="rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <Link
                    href={`/admin/teams/${encodeURIComponent(application.applicantTeamId)}`}
                    className="break-words text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)] hover:text-[var(--blue700)]"
                  >
                    {application.applicantTeamName}
                  </Link>
                  <p className="mt-1 text-[length:var(--font-size-caption)] font-medium text-[var(--text-muted)]">{formatAdminDateTime(application.createdAt)}</p>
                  {application.message && (
                    <p className="mt-2 whitespace-pre-wrap break-words text-[length:var(--font-size-caption)] text-[var(--text-body)]">{application.message}</p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="rounded-full border border-[var(--border)] bg-[var(--card-surface)] px-2 py-1 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
                    {APPLICATION_STATUS_LABEL[application.status] ?? application.status}
                  </span>
                  {isPlatformRecruitment && teamMatch.status === 'recruiting' && canWrite && application.status === 'requested' && (
                    <>
                      <AdminButton
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={approval.isPending || rejection.isPending}
                        onClick={() => {
                          setRejectingApplicationId(application.applicationId);
                          setRejectReason('');
                          setMessage('');
                        }}
                        style={{ color: 'var(--red700)' }}
                      >
                        거절
                      </AdminButton>
                      <AdminButton
                        type="button"
                        variant="primary"
                        size="sm"
                        disabled={approval.isPending || rejection.isPending}
                        onClick={() => void approveApplication(application.applicationId)}
                      >
                        {pendingApplicationId === application.applicationId
                          ? '처리 중…'
                          : approvedCount === 0
                            ? '승인'
                            : '승인하고 매치 확정'}
                      </AdminButton>
                    </>
                  )}
                </div>
              </div>
              {rejectingApplicationId === application.applicationId && (
                <div className="mt-3 rounded-xl border border-[var(--tint-red-border)] bg-[var(--card-surface)] p-3">
                  <label className="block text-[length:var(--font-size-caption)] font-semibold text-[var(--text-strong)]">
                    거절 사유
                    <textarea
                      aria-label={`${application.applicantTeamName} 거절 사유`}
                      value={rejectReason}
                      onChange={(event) => setRejectReason(event.target.value)}
                      maxLength={500}
                      rows={3}
                      className="mt-2 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--card-surface)] px-3 py-2 text-[length:var(--font-size-input)] text-[var(--text-strong)] focus:border-[var(--red500)] focus:outline-none focus:ring-2 focus:ring-[var(--red-alpha-08)]"
                      placeholder="신청 팀에 안내할 사유를 입력하세요"
                    />
                  </label>
                  <div className="mt-2 flex justify-end gap-2">
                    <AdminButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={rejection.isPending}
                      onClick={() => { setRejectingApplicationId(''); setRejectReason(''); }}
                    >
                      취소
                    </AdminButton>
                    <AdminButton
                      type="button"
                      variant="danger"
                      size="sm"
                      disabled={!rejectReason.trim() || rejection.isPending}
                      onClick={() => void rejectApplication(application.applicationId)}
                    >
                      {pendingApplicationId === application.applicationId ? '거절 중…' : '거절 확정'}
                    </AdminButton>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <div className="mt-4 rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-4 py-6 text-center text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
          아직 신청한 팀이 없어요.
        </div>
      )}

      {isPlatformRecruitment && teamMatch.status === 'recruiting' && canWrite && (
        <div className="mt-5 rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4">
          <h3 className="text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">참가팀 승인</h3>
          <p className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
            {approvedCount === 0
              ? '각 신청의 승인 버튼으로 첫 번째 참가팀을 확정하세요. 첫 승인 팀이 HOME이 돼요.'
              : '첫 번째 참가팀이 승인됐어요. 다음 팀을 승인하면 AWAY로 배정되고 나머지 신청은 거절돼요.'}
          </p>
          {message && <p role="status" className="mt-3 text-[length:var(--font-size-caption)] text-[var(--text-body)]">{message}</p>}
        </div>
      )}
    </section>
  );
}

const TEAM_MATCH_STATUS_OPTIONS = [
  { value: 'recruiting', label: STATUS_META['recruiting']?.label ?? '모집 중' },
  { value: 'closed', label: STATUS_META['closed']?.label ?? '마감' },
  { value: 'cancelled', label: STATUS_META['cancelled']?.label ?? '취소됨' },
  { value: 'archived', label: STATUS_META['archived']?.label ?? '보관' },
];

export default function AdminTeamMatchDetailPage() {
  const params = useParams<{ id: string }>();
  const teamMatchId = params.id;
  const canWrite = useAdminCanWrite();
  const { data: teamMatch, isPending, isError, error, refetch } = useV1AdminTeamMatch(teamMatchId);
  const statusMutation = useV1ChangeTeamMatchStatus();
  const { toasts, showToast } = useAdminToast();
  const [statusModalOpen, setStatusModalOpen] = useState(false);

  const reasonModalStatusOptions = useMemo(
    () =>
      teamMatch?.status === 'matched'
        ? [...TEAM_MATCH_STATUS_OPTIONS, { value: 'matched', label: STATUS_META['matched']?.label ?? '매칭됨' }]
        : TEAM_MATCH_STATUS_OPTIONS,
    [teamMatch?.status],
  );

  function handleStatusSubmit(status: string, reason: string) {
    if (!teamMatch) return;
    statusMutation.mutate(
      { id: teamMatch.teamMatchId, status, reason },
      {
        onSuccess: () => {
          setStatusModalOpen(false);
          showToast('팀매치 상태를 변경했어요.', 'success');
          void refetch();
        },
        onError: (err) => {
          showToast(extractOperatorErrorMessage(err, '처리 중 오류가 발생했어요.'), 'error');
        },
      },
    );
  }

  if (isPending) return <AdminTableSkeleton rows={6} />;

  if (isError || !teamMatch) {
    return (
      <>
        <AdminPageHeader eyebrow="플랫폼 · 팀매치" title="팀매치 상세" action={<BackLink />} />
        <AdminEmpty
          title="팀매치 정보를 불러오지 못했어요"
          description={extractOperatorErrorMessage(error, '잠시 후 다시 시도해 주세요.')}
          action={
            <AdminButton type="button" variant="primary" onClick={() => void refetch()}>
              다시 시도
            </AdminButton>
          }
        />
      </>
    );
  }

  return (
    <>
      <AdminPageHeader
        eyebrow="플랫폼 · 팀매치"
        title="팀매치 상세"
        description={teamMatch.title}
        action={
          <div className="flex items-center gap-2">
            {teamMatch.platformManaged && !teamMatch.league && !teamMatch.tournament && ['recruiting', 'closed'].includes(teamMatch.status) && canWrite && (
              <AdminLinkButton
                href={`/admin/team-matches/${encodeURIComponent(teamMatch.teamMatchId)}/edit`}
                variant="primary"
              >
                모집 수정
              </AdminLinkButton>
            )}
            <BackLink />
          </div>
        }
      />

      <div className="tm-content-enter grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <section className="flex min-w-0 flex-col gap-4" aria-label="팀매치 상세 정보">
          <article className="rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-muted)]">
                  <Trophy size={16} aria-hidden="true" />
                  팀매치
                </div>
                <h2 className="mt-2 break-words text-[length:var(--font-size-subhead)] font-bold text-[var(--text-strong)]">{teamMatch.title}</h2>
                <p className="mt-1 text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">{teamMatch.sportName} · {teamMatch.hostTeamName ?? '플랫폼 모집'}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <AdminStatusPill status={teamMatch.status} />
                {canWrite && !teamMatch.league && !teamMatch.tournament ? (
                  <AdminButton
                    variant="secondary"
                    size="sm"
                    onClick={() => setStatusModalOpen(true)}
                  >
                    상태 변경
                  </AdminButton>
                ) : null}
              </div>
            </div>

            {/* 리그는 팀매치를 묶는 컨테이너다 — 소속이 있으면 그 리그로 바로 갈 수 있어야 한다. */}
            {teamMatch.league && (
              <Link
                href={`/admin/league-matches/${encodeURIComponent(teamMatch.league.leagueId)}`}
                className="mt-4 inline-flex h-[44px] items-center gap-2 rounded-xl bg-[var(--blue50)] px-4 text-[length:var(--font-size-body-sm)] font-semibold text-[var(--blue700)] hover:bg-[var(--tint-blue)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
              >
                <ListOrdered size={16} aria-hidden="true" />
                정규 리그 · {teamMatch.league.title}
              </Link>
            )}

            {!teamMatch.league && teamMatch.tournament && (
              <Link
                href={`/admin/tournaments/${encodeURIComponent(teamMatch.tournament.tournamentId)}`}
                className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--blue50)] px-4 text-[length:var(--font-size-body-sm)] font-semibold text-[var(--blue700)] hover:bg-[var(--tint-blue)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
              >
                <Trophy size={16} aria-hidden="true" />
                대회 · {teamMatch.tournament.title}
              </Link>
            )}

            <TeamMatchImagesPreview images={teamMatch} sport={teamMatch.sportName} />

            <dl className="mt-5 grid gap-x-6 sm:grid-cols-2 sm:[&>*:nth-last-child(2):nth-child(odd)]:border-b-0">
              <AdminDetailRow label="팀매치 ID" value={teamMatch.teamMatchId} />
              <AdminDetailRow label="종목" value={teamMatch.sportName} />
              <AdminDetailRow label="주최" value={teamMatch.hostTeamName ?? 'Teameet 운영'} />
              <AdminDetailRow label="확정 상대팀" value={teamMatch.approvedApplicantTeamName ?? '미확정'} />
              <AdminDetailRow label="장소" value={teamMatch.placeName} />
              <AdminDetailRow label="주소" value={teamMatch.placeAddress} />
              <AdminDetailRow label="지역" value={teamMatch.regionName} />
              <AdminDetailRow label="시작" value={formatAdminDateTime(teamMatch.startAt)} />
              <AdminDetailRow label="종료" value={formatAdminDateTime(teamMatch.endAt)} />
              <AdminDetailRow label="신청 마감" value={formatAdminDateTime(teamMatch.deadlineAt)} />
              <AdminDetailRow label="개설자" value={teamMatch.createdByName} />
              <AdminDetailRow label="생성일" value={formatAdminDateTime(teamMatch.createdAt)} />
            </dl>

            <section className="mt-6 border-t border-[var(--list-row-border)] pt-5" aria-label="경기 조건">
              <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">경기 조건</h2>
              <dl className="mt-3 grid gap-x-6 sm:grid-cols-2 sm:[&>*:nth-last-child(2):nth-child(odd)]:border-b-0">
                <AdminDetailRow label="실력 등급" value={teamMatch.levelLabel} />
                <AdminDetailRow label="경기 형식" value={teamMatch.matchFormat} />
                <AdminDetailRow label="형식 메모" value={teamMatch.formatNote} />
                <AdminDetailRow label="경기 성격" value={teamMatch.matchStyle.length > 0 ? teamMatch.matchStyle.join(', ') : null} />
                <AdminDetailRow label="성별 조건" value={matchGenderRuleLabel(teamMatch.genderRule)} />
                <AdminDetailRow label="유니폼 색" value={teamMatch.uniformColor} />
                <AdminDetailRow label="비용 안내" value={teamMatch.costNote} />
              </dl>
            </section>

            <section className="mt-6 border-t border-[var(--list-row-border)] pt-5" aria-label="팀매치 소개">
              <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">소개</h2>
              {teamMatch.description?.trim() ? (
                <p className="mt-3 whitespace-pre-wrap break-words text-[length:var(--font-size-body-sm)] leading-relaxed text-[var(--text-body)]">
                  {teamMatch.description}
                </p>
              ) : (
                <div className="mt-3 rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-4 py-6 text-center text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
                  주최 팀이 입력한 소개가 없어요.
                </div>
              )}
            </section>
          </article>

          <Applications teamMatch={teamMatch} />
        </section>

        <aside className="flex flex-col gap-4" aria-label="팀매치 운영 요약">
          {teamMatch.platformManaged && !teamMatch.league && !teamMatch.tournament && teamMatch.hasGame && canWrite && (
            <section className="rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-5 flex flex-col gap-3" aria-label="공동 경기 운영">
              <h2 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">양 팀과 함께 운영</h2>
              <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">양 팀의 기록·종료 확인·상호 리뷰는 그대로 유지돼요.</p>
              <AdminLinkButton variant="primary" href={`/admin/team-matches/${teamMatchId}/record`}>공동 경기 기록</AdminLinkButton>
              {teamMatch.status === 'completed' && (
                <AdminLinkButton variant="secondary" href={`/admin/team-matches/${teamMatchId}/reviews`}>운영 리뷰 남기기</AdminLinkButton>
              )}
            </section>
          )}
          {/* 플랫폼 주관이 아닌 친선도 확정 뒤에는 어드민만 고칠 수 있다(2026-10-01 사용자 결정) — 주관 경기는 위 카드의 같은 화면으로 간다. */}
          {!teamMatch.platformManaged && !teamMatch.league && !teamMatch.tournament && teamMatch.hasGame && teamMatch.status === 'completed' && canWrite && (
            <section className="rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-5 flex flex-col gap-3" aria-label="경기 결과 정정">
              <h2 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">경기 결과 정정</h2>
              <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">확정된 결과를 고치면 새 공식 결과로 남고, 이전 결과와 변경 이력은 그대로 보존돼요.</p>
              <AdminLinkButton variant="secondary" href={`/admin/team-matches/${teamMatchId}/record`}>결과 정정</AdminLinkButton>
            </section>
          )}
          <section className="rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-5">
            <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">운영 요약</h2>
            <dl className="mt-3 grid">
              <AdminSummaryItem icon={<Users size={16} />} label="상대팀 신청" value={`${teamMatch.applicationCount}건`} />
              <AdminSummaryItem icon={<ListOrdered size={16} />} label={teamMatch.league ? '정규 리그' : teamMatch.tournament ? '대회' : '경기 유형'} value={teamMatch.league?.title ?? teamMatch.tournament?.title ?? '단발 경기'} />
              <AdminSummaryItem icon={<CalendarClock size={16} />} label="경기 기록" value={teamMatch.hasGame ? '연결됨' : '없음'} />
            </dl>
            {teamMatch.hostTeamId && (
              <div className="mt-4 border-t border-[var(--list-row-border)] pt-4">
                <AdminLinkButton
                  href={`/admin/teams/${encodeURIComponent(teamMatch.hostTeamId)}`}
                  variant="secondary"
                  className="w-full"
                >
                  주최 팀 상세 보기
                </AdminLinkButton>
              </div>
            )}
          </section>
        </aside>
      </div>

      <AdminReasonModal
        open={statusModalOpen}
        title="팀매치 상태 변경"
        currentStatus={reasonModalStatusOptions.some((option) => option.value === teamMatch.status) ? teamMatch.status : undefined}
        statusOptions={reasonModalStatusOptions}
        onSubmit={handleStatusSubmit}
        onClose={() => {
          if (!statusMutation.isPending) setStatusModalOpen(false);
        }}
        pending={statusMutation.isPending}
      />

      <AdminToasts toasts={toasts} />
    </>
  );
}
