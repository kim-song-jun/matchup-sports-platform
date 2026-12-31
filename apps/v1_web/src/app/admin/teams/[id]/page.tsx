'use client';

import { AdminEntityOperations } from '@/components/admin/admin-entity-operations';
import { adminTrustStateLabel } from '@/lib/admin-labels';
import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, Calendar, Shield, Trophy, Users } from 'lucide-react';
import {
  AdminButton,
  AdminDetailSkeleton,
  AdminEmpty,
  AdminLinkButton,
  AdminPageHeader,
  AdminReasonModal,
  AdminStatusPill,
  AdminTeamRenameModal,
  AdminToasts,
  STATUS_META,
  useAdminToast,
} from '@/components/admin';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import {
  useV1AdminTeam,
  useV1ChangeTeamStatus,
  useV1RenameArchivedTeam,
} from '@/hooks/admin/use-v1-admin-moderation';
import { formatAdminDateTime } from '@/lib/date-utils';
import { extractErrorCode, extractOperatorErrorMessage } from '@/lib/error-message';
import {
  dissolutionBlockerItemSummary,
  dissolutionBlockerTitle,
  dissolutionBlockersFromError,
} from '@/lib/team-dissolution-blockers';
import { teamRoleLabel } from '@/lib/v1-status-labels';
import type { V1AdminTeamDetail, V1TeamDissolutionBlocker } from '@/types/api';
import { useAdminListReturnHref } from '../../use-admin-url-list-query';

// '목록'은 그 목록을 마지막으로 본 주소(검색·필터·페이지)로 돌아간다(MD-QA #21).
function BackLink() {
  const href = useAdminListReturnHref('/admin/teams');
  return (
    <AdminLinkButton
      href={href}
      variant="secondary"
      size="sm"
      icon={<ArrowLeft size={15} aria-hidden="true" />}
    >
      목록
    </AdminLinkButton>
  );
}

function DetailField({ label, value }: { label: string; value: ReactNode }) {
  const isEmpty = value === null || value === undefined || value === '';
  return (
    <div className="min-w-0 border-b border-[var(--list-row-border)] py-3">
      <dt className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">{label}</dt>
      <dd className="mt-1 break-words text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">
        {isEmpty ? '-' : value}
      </dd>
    </div>
  );
}

function SummaryRow({
  icon,
  label,
  value,
}: {
  icon: ReactNode;
  label: string;
  value: string | number | null | undefined;
}) {
  const isEmpty = value === null || value === undefined || value === '';
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 text-[length:var(--font-size-body-sm)]">
      <dt className="flex min-w-0 items-center gap-2 text-[var(--text-muted)]">
        <span className="shrink-0 text-[var(--text-muted)]" aria-hidden="true">{icon}</span>
        <span className="truncate">{label}</span>
      </dt>
      <dd className="shrink-0 font-bold tabular-nums text-[var(--text-strong)]">
        {isEmpty ? '-' : value}
      </dd>
    </div>
  );
}

function TeamMembers({ team }: { team: V1AdminTeamDetail }) {
  return (
    <section className="rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-5" aria-label="팀원 목록">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">팀원</h2>
        <span className="text-[length:var(--font-size-body-sm)] font-semibold tabular-nums text-[var(--text-muted)]">{team.members.length}명</span>
      </div>
      {team.members.length > 0 ? (
        <ol className="mt-3 divide-y divide-[var(--list-row-border)] border-t border-[var(--list-row-border)]">
          {team.members.map((member) => (
            <li key={member.membershipId} className="min-w-0 py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link href={`/admin/users/${member.userId}`} className="break-words text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)] hover:text-[var(--blue700)]">
                    {member.name ?? member.nickname ?? member.email ?? member.userId}
                  </Link>
                  {member.name && member.nickname ? <p className="mt-0.5 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{member.nickname}</p> : null}
                </div>
                <span className="shrink-0 rounded-full border border-[var(--list-row-border)] px-2.5 py-0.5 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
                  {teamRoleLabel(member.role)}
                </span>
              </div>
              <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                <div className="flex gap-1.5"><dt>이메일</dt><dd className="min-w-0 break-all text-[var(--text-body)]">{member.email ?? '미등록'}</dd></div>
                <div className="flex gap-1.5"><dt>전화번호</dt><dd className="min-w-0 break-all text-[var(--text-body)]">{member.phone ?? '미등록'}</dd></div>
                <div className="flex gap-1.5"><dt>가입일</dt><dd className="min-w-0 text-[var(--text-body)]">{formatAdminDateTime(member.joinedAt)}</dd></div>
              </dl>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-3 border-t border-[var(--list-row-border)] py-6 text-center text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">활성 팀원이 없어요.</p>
      )}
    </section>
  );
}

const TEAM_STATUS_OPTIONS = [
  { value: 'active', label: STATUS_META['active']?.label ?? '활성' },
  { value: 'suspended', label: STATUS_META['suspended']?.label ?? '정지' },
  { value: 'archived', label: STATUS_META['archived']?.label ?? '보관' },
];

type StatusModalNotice =
  | { kind: 'archive_blocked'; message: string; blockers: V1TeamDissolutionBlocker[] }
  | { kind: 'restore_name_taken'; message: string };

export default function AdminTeamDetailPage() {
  const params = useParams<{ id: string }>();
  const teamId = params.id;
  const { data: team, isPending, isError, error, refetch } = useV1AdminTeam(teamId);
  const canWrite = useAdminCanWrite();
  const statusMutation = useV1ChangeTeamStatus();
  const rename = useV1RenameArchivedTeam();
  const [statusModalOpen, setStatusModalOpen] = useState(false);
  const [statusNotice, setStatusNotice] = useState<StatusModalNotice | null>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const { toasts, showToast } = useAdminToast();

  if (isPending) {
    return <AdminDetailSkeleton />;
  }

  if (isError || !team) {
    return (
      <>
        <AdminPageHeader eyebrow="플랫폼 · 팀" title="팀 상세" action={<BackLink />} />
        <AdminEmpty
          title="팀 정보를 불러오지 못했어요"
          description={extractOperatorErrorMessage(error, '잠시 후 다시 시도해 주세요.')}
          action={
            <AdminButton
              variant="primary"
              onClick={() => void refetch()}
            >
              다시 시도
            </AdminButton>
          }
        />
      </>
    );
  }

  const trust = team.trustScore;
  // 활동 중인 팀 이름은 팀장이 고친다 — 운영팀은 보관 팀만(복구가 같은 이름 때문에 막혔을 때의 출구).
  const canRename = canWrite && team.status === 'archived';
  const openRename = () => {
    setRenameError(null);
    setRenameOpen(true);
  };
  const handleStatusSubmit = (status: string, reason: string) => {
    setStatusNotice(null);
    statusMutation.mutate(
      { id: team.teamId, status, reason },
      {
        onSuccess: () => {
          setStatusModalOpen(false);
          setStatusNotice(null);
          showToast('팀 상태를 변경했어요.', 'success');
          void refetch();
        },
        onError: (err) => {
          const blockers = dissolutionBlockersFromError(err);
          if (blockers) {
            setStatusNotice({
              kind: 'archive_blocked',
              message: extractOperatorErrorMessage(err, '보관을 막는 항목이 있어요. 먼저 정리해 주세요.'),
              blockers,
            });
            return;
          }
          if (extractErrorCode(err) === 'TEAM_RESTORE_NAME_TAKEN') {
            setStatusNotice({
              kind: 'restore_name_taken',
              message: extractOperatorErrorMessage(err, '같은 종목·지역에 같은 이름의 팀이 있어 복구할 수 없어요.'),
            });
            return;
          }
          showToast(extractOperatorErrorMessage(err, '처리 중 오류가 발생했어요.'), 'error');
        },
      },
    );
  };
  const handleRename = (name: string, reason: string) => {
    setRenameError(null);
    rename.mutate(
      { id: team.teamId, name, reason },
      {
        onSuccess: () => {
          setRenameOpen(false);
          showToast('팀 이름을 바꿨어요. 바로 상태 변경에서 보관을 풀 수 있어요.', 'success');
        },
        onError: (err) => setRenameError(extractOperatorErrorMessage(err, '이름을 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.')),
      },
    );
  };

  return (
    <>
      <AdminPageHeader
        eyebrow="플랫폼 · 팀"
        title="팀 상세"
        description={team.name}
        action={<BackLink />}
      />

      <div className="tm-content-enter grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <section className="flex min-w-0 flex-col gap-4" aria-label="팀 상세 정보">
          <article className="rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-muted)]">
                  <Users size={16} aria-hidden="true" />
                  팀
                </div>
                <h2 className="mt-2 break-words text-[length:var(--font-size-subhead)] font-bold text-[var(--text-strong)]">{team.name}</h2>
                <p className="mt-1 text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">{team.sportName}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <AdminStatusPill status={team.status} />
                {canWrite ? (
                  <AdminButton
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setStatusNotice(null);
                      setStatusModalOpen(true);
                    }}
                  >
                    상태 변경
                  </AdminButton>
                ) : null}
                {canRename ? (
                  <AdminButton
                    variant="accent"
                    size="sm"
                    onClick={openRename}
                  >
                    이름 바꾸기
                  </AdminButton>
                ) : null}
              </div>
            </div>

            {canRename ? (
              <p className="mt-4 rounded-xl border border-[var(--list-row-border)] px-4 py-3 text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
                보관된 팀이에요. 같은 종목·지역에 같은 이름의 팀이 있어 보관을 풀 수 없다면 이름을 바꾼 뒤 바로 상태 변경에서 풀어 주세요.
              </p>
            ) : null}

            <dl className="mt-5 grid grid-cols-1 border-t border-[var(--list-row-border)] sm:grid-cols-2 sm:gap-x-6">
              <DetailField label="팀 ID" value={team.teamId} />
              <DetailField label="종목" value={team.sportName} />
              <DetailField label="지역" value={team.regionName} />
              <DetailField label="팀장" value={<Link className="text-[var(--blue700)]" href={`/admin/users/${encodeURIComponent(team.ownerUserId)}`}>{team.ownerName ?? '회원 상세 보기'}</Link>} />
              <DetailField label="팀장 ID" value={team.ownerUserId} />
              <DetailField label="생성일" value={formatAdminDateTime(team.createdAt)} />
            </dl>
          </article>

          <TeamMembers team={team} />
          <AdminEntityOperations entity="teams" id={teamId} />
        </section>

        <aside className="flex flex-col gap-4" aria-label="팀 운영 요약">
          <section className="rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-5">
            <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">운영 요약</h2>
            <dl className="mt-3 divide-y divide-[var(--list-row-border)]">
              <SummaryRow icon={<Users size={16} />} label="전체 멤버" value={team.memberCount} />
              <SummaryRow icon={<Shield size={16} />} label="매니저" value={team.managerCount} />
              <SummaryRow icon={<Trophy size={16} />} label="최근 주최 팀매치" value={team.recentHostedTeamMatches.length} />
            </dl>
          </section>

          <section className="rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-5">
            <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">신뢰 정보</h2>
            <p className="mt-2 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">표본이 적으면 점수만 보고 판단하지 마세요.</p>
            {trust ? (
              <dl className="mt-3 divide-y divide-[var(--list-row-border)]">
                <SummaryRow icon={<Shield size={16} />} label="상태" value={adminTrustStateLabel(trust.trustState)} />
                <SummaryRow icon={<Shield size={16} />} label="매너 점수" value={trust.mannerScore ?? '산정 전'} />
                <SummaryRow icon={<Trophy size={16} />} label="반영 경기" value={trust.matchCount} />
                <SummaryRow icon={<Calendar size={16} />} label="계산일" value={formatAdminDateTime(trust.calculatedAt)} />
              </dl>
            ) : (
              <p className="mt-3 border-t border-[var(--list-row-border)] py-6 text-center text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
                아직 산정된 팀 신뢰 정보가 없어요.
              </p>
            )}
          </section>
        </aside>
      </div>

      <AdminReasonModal
        open={statusModalOpen}
        title="팀 상태 변경"
        currentStatus={team.status}
        statusOptions={TEAM_STATUS_OPTIONS}
        onSubmit={handleStatusSubmit}
        onClose={() => {
          if (!statusMutation.isPending) {
            setStatusModalOpen(false);
            setStatusNotice(null);
          }
        }}
        pending={statusMutation.isPending}
        error={
          statusNotice?.kind === 'archive_blocked' ? (
            <>
              <p className="font-semibold">{statusNotice.message}</p>
              <ul className="mt-2 flex flex-col gap-2" aria-label="보관을 막는 항목">
                {statusNotice.blockers.map((blocker) => (
                  <li key={blocker.kind}>
                    <p className="font-semibold">{dissolutionBlockerTitle(blocker.kind, blocker.items.length)}</p>
                    <ul className="mt-1 list-disc pl-4">
                      {blocker.items.map((item) => (
                        <li key={item.id} className="break-words">{dissolutionBlockerItemSummary(item)}</li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </>
          ) : statusNotice?.kind === 'restore_name_taken' ? (
            <>
              <p className="font-semibold">{statusNotice.message}</p>
              <p className="mt-1">이름을 바꾼 뒤 다시 보관을 풀어 주세요.</p>
              <AdminButton
                variant="secondary"
                size="sm"
                className="mt-2"
                onClick={() => {
                  setStatusModalOpen(false);
                  setStatusNotice(null);
                  openRename();
                }}
              >
                지금 이름 바꾸기
              </AdminButton>
            </>
          ) : null
        }
      />

      <AdminTeamRenameModal
        open={renameOpen}
        currentName={team.name}
        onSubmit={handleRename}
        onClose={() => setRenameOpen(false)}
        pending={rename.isPending}
        error={renameError}
      />
      <AdminToasts toasts={toasts} />
    </>
  );
}
