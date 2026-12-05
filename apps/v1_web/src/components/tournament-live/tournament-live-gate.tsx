'use client';

import { useEffect, type ReactNode } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ShieldOff } from 'lucide-react';
import {
  useV1AuthMe,
  useV1MyTournamentStaffAssignments,
  useV1TournamentStaffAssignments,
} from '@/hooks/use-v1-api';
import { findMyTournamentGroup } from '@/hooks/use-v1-my-staff-assignments';
import { getTournamentOpsOrigin, saveTournamentOpsOrigin } from '@/lib/session-storage';
import { TOURNAMENT_STAFF_ENTRY_LABEL } from '@/lib/tournament-staff-entry-label';
import { classifyTournamentStaffAccessError, isTournamentStaffScopeNotYetSupported } from '@/lib/tournament-ops-access';
import type { V1MyTournamentStaffResponse, V1TournamentStaffRole } from '@/types/api';
import { TournamentOpsShell } from '@/components/tournament-ops/tournament-ops-shell';
import { FieldOperatorConsoleFrame } from '@/components/tournament-ops/field-operator-console-frame';
import { TournamentOpsRoleProvider } from '@/components/tournament-ops/role-context';
import { fixtureIdFromConsolePath, isAdminLiveConsolePath } from '@/lib/tournament-live-routes';
import { PublicDetailAccessContext, publicDetailAccessOf, useOperationsTournamentDetail } from './result-public-view';

// ── 역할 도출 ────────────────────────────────────────────────────────────
/**
 * `GET .../staff`의 `read` 액션은 platform_ops(어드민 우회)와 tournament_director/
 * support_readonly에게만 허용된다 — field_operator는 배정에 항상 field/fixture
 * 스코프가 있어서 대회 전역 리소스(resource={tournamentId}만 있음) 요청은 항상
 * FIXTURE_SCOPE_REQUIRED/FIELD_SCOPE_REQUIRED로 거부된다
 * (apps/v1_api/src/tournaments/staff/tournament-staff-policy.ts 참고). 그래서 이
 * 목록 조회 하나만으로 셸 진입 가능 여부와 정확한 역할을 함께 판별할 수 있다:
 * platform admin 여부는 `/me/tournament-staff`의 `platformRole` 응답을 사용한다. 전역
 * staff 목록에 내 배정 행이 없는 것만으로 platform admin을 추측하지 않는다.
 */
// 한 사용자가 같은 대회에 활성 배정을 여러 개 가질 수 있다(예: 예전 SUPPORT_READONLY/
// FIELD_OPERATOR 배정을 해제하지 않은 채 TOURNAMENT_DIRECTOR로 추가 배정된 경우) — grant는
// 항상 새 행을 추가하고 (tournamentId,userId) unique도 없어 옛 행이 그대로 남는다. 목록 순서는
// 서버가 createdAt asc로 고정하므로 `find`로 "가장 먼저 만들어진" 행을 집으면 나중에 승격된
// 사람이 옛 낮은 권한으로 화면이 강등된다. 서버 `TournamentOperationsStaffService.myAssignments()`가
// 같은 문제를 STAFF_ROLE_PRIORITY로 이미 풀고 있으므로 동일 우선순위로 "활성 행 중 최고 권한"을
// 고른다.
const STAFF_ROLE_PRIORITY: Record<V1TournamentStaffRole, number> = {
  TOURNAMENT_DIRECTOR: 0,
  FIELD_OPERATOR: 1,
  SUPPORT_READONLY: 2,
  PLATFORM_OPS: 3,
};

function deriveRole(
  items: readonly { userId: string; role: V1TournamentStaffRole; revokedAt: string | null; expiresAt: string | null }[],
  myUserId: string,
): V1TournamentStaffRole | null {
  const now = Date.now();
  const myActiveRows = items.filter(
    (item) =>
      item.userId === myUserId &&
      item.revokedAt === null &&
      (item.expiresAt === null || new Date(item.expiresAt).getTime() > now),
  );
  if (myActiveRows.length === 0) return null;
  return myActiveRows.reduce((best, item) =>
    STAFF_ROLE_PRIORITY[item.role] < STAFF_ROLE_PRIORITY[best.role] ? item : best,
  ).role;
}

function deriveMyAssignmentRole(
  response: V1MyTournamentStaffResponse | undefined,
  tournamentId: string,
): V1TournamentStaffRole | null {
  const group = findMyTournamentGroup(response, tournamentId);
  if (group === null || group.assignments.length === 0) return null;
  const activeAssignments = group.assignments.filter(
    (assignment) => assignment.expiresAt === null || new Date(assignment.expiresAt).getTime() > Date.now(),
  );
  if (activeAssignments.length === 0) return null;
  return activeAssignments.reduce((best, assignment) =>
    STAFF_ROLE_PRIORITY[assignment.role] < STAFF_ROLE_PRIORITY[best] ? assignment.role : best,
    activeAssignments[0].role,
  );
}

function hasActiveFieldFixtureCoverage(
  response: V1MyTournamentStaffResponse | undefined,
  tournamentId: string,
  fixtureId: string,
): boolean {
  const group = findMyTournamentGroup(response, tournamentId);
  if (group === null) return false;
  return group.assignments.some((assignment) => {
    if (assignment.role !== 'FIELD_OPERATOR') return false;
    if (assignment.expiresAt !== null) {
      const expiresAt = new Date(assignment.expiresAt).getTime();
      if (Number.isNaN(expiresAt) || expiresAt <= Date.now()) return false;
    }
    return assignment.fixtureIds.includes(fixtureId) || (assignment.fixtureIds.length === 0 && assignment.fieldId !== null);
  });
}

function deriveMyRole(
  response: V1MyTournamentStaffResponse | undefined,
  tournamentId: string,
): V1TournamentStaffRole | null {
  if (response?.platformRole === 'PLATFORM_OPS') return 'PLATFORM_OPS';
  return deriveMyAssignmentRole(response, tournamentId);
}

// ── 필드 담당자 딥링크 ────────────────────────────────────────────────────
/**
 * 경기 콘솔 경로(`/tournament-ops/tournaments/:id/fixtures/:fixtureId/...`)에서 fixtureId를
 * 꺼낸다. 그 외 경로면 null.
 *
 * field operator는 배정에 fixture/field 스코프가 붙어 대회 전역 read가 거부되므로,
 * 자기 배정 응답으로만 딥링크를 판정하고 전역 staff 조회를 시도하지 않는다.
 */
// ── 화면 ──────────────────────────────────────────────────────────────────
function GateLoadingScreen() {
  return (
    <div className="min-h-screen bg-[var(--admin-canvas)] flex items-center justify-center px-4">
      <div className="animate-pulse flex flex-col items-center gap-3 w-full max-w-[320px]">
        <div className="h-8 w-8 rounded-full bg-gray-200 dark:bg-white/10" />
        <div className="h-4 w-40 rounded-lg bg-gray-200 dark:bg-white/10" />
      </div>
    </div>
  );
}

function AccessDenied({ scopeNotYetSupported, fixtureScope = false }: { scopeNotYetSupported: boolean; fixtureScope?: boolean }) {
  return (
    <div className="min-h-screen bg-[var(--admin-canvas)] flex items-center justify-center px-4">
      <div className="flex flex-col items-center gap-3 text-center max-w-[340px]">
        <span className="text-gray-300 dark:text-gray-600" aria-hidden="true">
          <ShieldOff size={48} />
        </span>
        <h1 className="text-[length:var(--font-size-subhead)] font-bold text-[var(--text-strong)]">
          {fixtureScope ? '담당 경기 범위 밖의 화면이에요' : scopeNotYetSupported ? '담당 범위 밖의 화면이에요' : '대회 운영자 권한이 필요해요'}
        </h1>
        {/* 종전 문구는 "필드/경기 담당자용 화면은 아직 준비 중"이었다 — 담당 경기 콘솔로
            직행하는 경로가 생긴 지금은 사실이 아니다. 막힌 이유(대회 전체 화면)와 대신
            갈 곳(담당 대회 운영)을 그대로 적는다. */}
        <p className="text-[length:var(--font-size-body-sm)] text-[var(--text-muted)] leading-relaxed">
          {fixtureScope
            ? '이 경기는 담당 범위에 포함되어 있지 않아요. 담당 경기 목록에서 배정된 경기를 확인해 주세요.'
            : scopeNotYetSupported
            ? `대회 전체 화면은 대회 운영자만 열 수 있어요. 담당 경기는 “${TOURNAMENT_STAFF_ENTRY_LABEL}”에서 바로 들어갈 수 있어요.`
            : '이 화면은 이 대회에 배정된 운영 스태프만 접근할 수 있어요. 배정 상태를 확인해 주세요.'}
        </p>
        {/* `/tournament-ops` 에는 page.tsx 가 없다(layout.tsx 만 있음) — 예전 링크는 404 로
            떨어져서, 막힌 담당자가 갈 곳이 아예 없는 막다른 길이었다. 담당 대회 목록으로 보낸다. */}
        <Link
          href={scopeNotYetSupported ? '/my/tournament-staff' : '/home'}
          className="mt-2 inline-flex items-center justify-center h-[44px] px-6 bg-blue-500 hover:bg-blue-600 text-white text-[length:var(--font-size-body-sm)] font-semibold rounded-xl transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          style={{ color: 'var(--static-white)' }}
        >
          {scopeNotYetSupported ? `${TOURNAMENT_STAFF_ENTRY_LABEL}으로 가기` : '홈으로 돌아가기'}
        </Link>
      </div>
    </div>
  );
}

function GateErrorScreen({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="min-h-screen bg-[var(--admin-canvas)] flex items-center justify-center px-4">
      <div className="flex flex-col items-center gap-3 text-center max-w-[320px]">
        <h1 className="text-[length:var(--font-size-subhead)] font-bold text-[var(--text-strong)]">
          잠시 문제가 생겼어요
        </h1>
        <p className="text-[length:var(--font-size-body-sm)] text-[var(--text-muted)] leading-relaxed">
          일시적인 오류로 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-2 inline-flex items-center justify-center h-[44px] px-6 bg-blue-500 hover:bg-blue-600 text-white text-[length:var(--font-size-body-sm)] font-semibold rounded-xl transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          style={{ color: 'var(--static-white)' }}
        >
          다시 시도
        </button>
      </div>
    </div>
  );
}

// ── Gate ──────────────────────────────────────────────────────────────────
interface TournamentLiveGateProps {
  children: ReactNode;
  tournamentId: string;
}

export function TournamentLiveGate({ children, tournamentId }: TournamentLiveGateProps) {
  const authMe = useV1AuthMe();
  const searchParams = useSearchParams();
  const pathname = usePathname();

  // 자기 배정 응답은 모든 경로에서 플랫폼 권한을 판정한다.
  // 경기 콘솔은 이 응답만 사용하고, 운영 보드는 전역 staff 조회도 수행한다.
  const fixtureId = fixtureIdFromConsolePath(pathname, tournamentId);
  const myAssignments = useV1MyTournamentStaffAssignments({ enabled: true });
  const ownGroup = findMyTournamentGroup(myAssignments.data, tournamentId);
  // 비공개 대회도 자기 배정 응답에는 제목·종류가 있다. 공개 상세의 404로
  // 운영 셸이 대회 이름을 잃거나 리그를 대회 관리로 안내하지 않게 한다.
  // 공개 상세가 열리는지도 그 응답이 알려 주므로, 닫힌 대회는 공개 상세를 아예 묻지 않는다.
  const detailAccess = publicDetailAccessOf(myAssignments, tournamentId);
  const tournament = useOperationsTournamentDetail(tournamentId, detailAccess);
  const withDetailAccess = (node: ReactNode) => (
    <PublicDetailAccessContext.Provider value={detailAccess}>{node}</PublicDetailAccessContext.Provider>
  );
  const tournamentTitle = ownGroup?.tournamentTitle ?? tournament.data?.title;
  const ownAssignmentRole = deriveMyRole(myAssignments.data, tournamentId);
  const ownConsoleAccess =
    fixtureId !== null &&
    ownAssignmentRole !== null &&
    (ownAssignmentRole !== 'FIELD_OPERATOR' || hasActiveFieldFixtureCoverage(myAssignments.data, tournamentId, fixtureId));
  // 경기 범위의 진입 판정에는 전역 staff 목록이 필요하지 않다.
  const shouldLoadGlobalStaff = fixtureId === null;
  const staff = useV1TournamentStaffAssignments(tournamentId, { enabled: shouldLoadGlobalStaff });

  // T6-2: `?from=admin`은 admin 화면이 명시적으로 실어 보내는 진입 의도다
  // (referrer는 신뢰하지 않는다 — 계획 문서 "설계 노트" 참고). 첫 진입 시
  // sessionStorage에 대회 단위로 박제해 셸 안 다른 nav로 이동한 뒤에도 유지한다.
  // 어드민 표면(`/admin/live/:id`)에서는 출처가 자명하다 — 쿼리 없이도 '대회 관리로
  // 돌아가기'가 맞다. 스태프 표면에서만 `?from=admin` 이 의미를 갖는다.
  const onAdminSurface = isAdminLiveConsolePath(pathname);
  const queryFromAdmin = searchParams.get('from') === 'admin';
  const queryFromStaff = searchParams.get('from') === 'staff';
  // 운영 보드 행의 "운영 콘솔" 링크가 싣는다. 담당 경기 목록 진입 기록(`staff`)이 남아 있어도 이번에
  // 보드에서 열었으면 보드가 바로 앞 화면이다 — 마지막으로 들어온 경로가 출처다.
  const queryFromBoard = searchParams.get('from') === 'board';
  useEffect(() => {
    // 박제는 **쿼리로 온 경우만** 한다. 어드민 표면은 경로만 보면 알 수 있는데도 박제하면,
    // 같은 대회를 스태프 표면에서 여는 사람에게 '대회 관리로 돌아가기'가 남아 그가 갈 수
    // 없는 화면으로 안내하게 된다(sessionStorage 는 대회 단위로만 구분한다).
    if (queryFromAdmin) saveTournamentOpsOrigin(tournamentId, 'admin');
    else if (queryFromStaff) saveTournamentOpsOrigin(tournamentId, 'staff');
    else if (queryFromBoard) saveTournamentOpsOrigin(tournamentId, 'board');
  }, [queryFromAdmin, queryFromStaff, queryFromBoard, tournamentId]);
  const origin = onAdminSurface || queryFromAdmin
    ? 'admin'
    : queryFromStaff
      ? 'staff'
      : queryFromBoard
        ? 'board'
        : getTournamentOpsOrigin(tournamentId);
  // 셸의 어드민 복귀 목적지(대회 관리 / 리그 관리)를 가른다. 조회 중이면 `undefined`(셸이 링크를
  // 잠시 숨김), 끝났으면 종류 — 실패하면 `null` 이라 예전처럼 대회 관리로 간다.
  const assignedKind = ownGroup?.tournamentKind;
  const tournamentKind = ownGroup
    ? assignedKind === 'regular_tournament' || assignedKind === 'regular_league' ? assignedKind
      : assignedKind == null ? null : undefined
    : tournament.isPending ? undefined : (tournament.data?.kind ?? null);

  if (
    authMe.isPending ||
    (fixtureId === null && staff.isPending) ||
    myAssignments.isPending
  ) {
    return <GateLoadingScreen />;
  }

  if (authMe.isError || !authMe.data) {
    // RequireAuth(부모 레이아웃)가 401을 이미 처리한다 — 여기서는 방어적으로만 재시도 화면을 보여준다.
    return <GateErrorScreen onRetry={() => void authMe.refetch()} />;
  }

  if (myAssignments.isError) {
    return <GateErrorScreen onRetry={() => void myAssignments.refetch()} />;
  }

  if (fixtureId !== null && ownConsoleAccess && ownAssignmentRole !== null) {
    if (ownAssignmentRole === 'FIELD_OPERATOR') {
      return withDetailAccess(
        <TournamentOpsRoleProvider role="FIELD_OPERATOR">
          <FieldOperatorConsoleFrame
            tournamentTitle={tournamentTitle}
            tournamentId={tournamentId}
          >
            {children}
          </FieldOperatorConsoleFrame>
        </TournamentOpsRoleProvider>,
      );
    }
    return withDetailAccess(
      <TournamentOpsRoleProvider role={ownAssignmentRole}>
        <TournamentOpsShell
          tournamentId={tournamentId}
          role={ownAssignmentRole}
          tournamentTitle={tournamentTitle}
          tournamentCoverImageUrl={tournament.data?.coverImageUrl}
          origin={origin}
          tournamentKind={tournamentKind}
        >
          {children}
        </TournamentOpsShell>
      </TournamentOpsRoleProvider>,
    );
  }

  if (fixtureId !== null) {
    return <AccessDenied scopeNotYetSupported={false} fixtureScope />;
  }

  if (staff.isError || !staff.data) {
    const denial = classifyTournamentStaffAccessError(staff.error);
    if (denial.isAuthDenied) {
      return <AccessDenied scopeNotYetSupported={isTournamentStaffScopeNotYetSupported(denial.reasonCode)} />;
    }
    return <GateErrorScreen onRetry={() => void staff.refetch()} />;
  }

  const role = myAssignments.data?.platformRole === 'PLATFORM_OPS'
    ? 'PLATFORM_OPS'
    : deriveRole(staff.data.items, authMe.data.user.id);

  if (role === null) {
    return <AccessDenied scopeNotYetSupported={false} />;
  }

  return withDetailAccess(
    <TournamentOpsRoleProvider role={role}>
      <TournamentOpsShell
        tournamentId={tournamentId}
        role={role}
        tournamentTitle={tournamentTitle}
        tournamentCoverImageUrl={tournament.data?.coverImageUrl}
        origin={origin}
        tournamentKind={tournamentKind}
      >
        {children}
      </TournamentOpsShell>
    </TournamentOpsRoleProvider>,
  );
}
