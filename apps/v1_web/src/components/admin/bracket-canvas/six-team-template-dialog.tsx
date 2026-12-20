'use client';

import { useV1DataSource } from '@/components/providers/v1-data-source';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SectionTitle } from '@/components/v1-ui/primitives';
import { SixTeamBracketLayout, SixTeamBye } from '@/components/tournaments/six-team-bracket-layout';
import { AdminButton, AdminDialog } from '@/components/admin';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useV1AdminTournament, useV1AdminTournamentRegistrations } from '@/hooks/admin/use-v1-admin-tournaments';
import { formatSixTeamDirectFinalRule } from '@/lib/tournament-tie-break';
import { useV1ApplyBracketTemplate } from '@/hooks/use-v1-bracket-canvas';
import { v1Get, v1Post, v1Put } from '@/lib/api-client';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { v1Keys } from '@/lib/query-keys';
import { randomUuid } from '@/lib/uuid';
import { randomIndex } from '@/lib/random-index';
import type {
  FlexibleBracketInput,
  FlexibleBracketPreview,
  V1SixTeamBracket,
} from '@/types/api';
import { WorkbookFileButtons } from './workbook-file-buttons';
import type { BracketTemplateDialogProps } from './bracket-template-dialog';

export function SixTeamTemplateDialog(
  props: BracketTemplateDialogProps & { onStandard: () => void }
) {
  const { v1Post } = useV1DataSource();
  const teams = useV1AdminTournamentRegistrations(props.tournamentId);
  const tournament = useV1AdminTournament(props.tournamentId);
  const confirmed = (teams.data?.items ?? []).filter(
    (row) => row.status === 'confirmed'
  );
  const [assignments, setAssignments] = useState<string[]>(Array(6).fill(''));
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<FlexibleBracketPreview | null>(null);
  const apply = useV1ApplyBracketTemplate(props.tournamentId);
  const { confirm, ConfirmModal } = useConfirm();
  const queryClient = useQueryClient();
  const requestId = useState(randomUuid)[0];
  const assignedIds = assignments.map((id) => id || null);
  const hasAssigned = assignedIds.some(Boolean);
  const input: FlexibleBracketInput = {
    schemaVersion: 2,
    sixTeamMode: true,
    kind: 'knockout',
    size: 6,
    participantCount: 6,
    legs: 1,
    thirdPlace: false,
    drawSeed: 0,
    seedPolicy: 'seeded',
    ...(hasAssigned ? { registrationIds: assignedIds } : {}),
  };
  const base = `/admin/tournaments/${encodeURIComponent(
    props.tournamentId
  )}/bracket/template`;
  const showPreview = useMutation({
    mutationFn: () => v1Post<FlexibleBracketPreview>(`${base}/preview`, input),
    onSuccess: setPreview,
    onError: (e) =>
      setError(extractOperatorErrorMessage(e, '미리보기를 불러오지 못했어요.')),
  });
  const busy = apply.isPending || showPreview.isPending;
  return (
    <>
      <AdminDialog
        open={props.open}
        title="6팀 토너먼트 방식"
        size="lg"
        className="max-w-2xl"
        pending={busy}
        closeLabel="모달 닫기"
        onClose={props.onClose}
        footer={
          <div className="flex w-full flex-wrap justify-end gap-2">
            <AdminButton variant="secondary" disabled={busy} onClick={props.onClose}>
              닫기
            </AdminButton>
            <AdminButton
              variant="secondary"
              disabled={busy}
              onClick={props.onStandard}
            >
              일반 토너먼트 설정
            </AdminButton>
            {!preview ? (
              <AdminButton
                variant="primary"
                disabled={busy}
                onClick={() => showPreview.mutate()}
              >
                6강 방식 미리보기
              </AdminButton>
            ) : (
              <AdminButton
                variant="primary"
                disabled={busy}
                onClick={async () => {
                  if (
                    props.hasExistingBracket &&
                    !(await confirm({
                      title: '기존 대진 교체',
                      message:
                        '시작 전 기존 대진을 6강 전용 5경기로 교체해요. 계속할까요?',
                      confirmLabel: '교체',
                      tone: 'danger',
                    }))
                  )
                    return;
                  apply.mutate(
                    {
                      ...input,
                      previewHash: preview.previewHash,
                      requestId,
                      replaceExisting: props.hasExistingBracket,
                    },
                    {
                      onSuccess: () => {
                        void Promise.all(
                          [
                            v1Keys.adminTournamentBracket(props.tournamentId),
                            v1Keys.adminTournament(props.tournamentId),
                            v1Keys.tournament(props.tournamentId),
                            ['six-team-mode', props.tournamentId],
                          ].map((queryKey) =>
                            queryClient.invalidateQueries({ queryKey })
                          )
                        );
                        props.showToast(
                          '6강 전용 5경기를 만들었어요.',
                          'success'
                        );
                        props.onApplied?.();
                        props.onClose();
                      },
                      onError: (e) => {
                        setPreview(null);
                        setError(
                          extractOperatorErrorMessage(
                            e,
                            '대진을 만들지 못했어요. 다시 미리보기를 확인해 주세요.'
                          )
                        );
                      },
                    }
                  );
                }}
              >
                6강 대진 만들기
              </AdminButton>
            )}
          </div>
        }
      >
        <p className="tm-text-body mb-3">
          6강에서 3경기를 치르고, 승리팀 중 성적이 가장 높은 팀이 결승으로
          직행해요. 나머지 두 팀은 준결승에서 만나요.
        </p>
        <p className="tm-text-caption text-[var(--text-muted)]">
          {formatSixTeamDirectFinalRule(tournament.data?.sixTeamDirectFinalOrder)} 순으로 가려요. 운영자가 모든 단계에서
          진출팀을 지정할 수 있어요.
        </p>
        <WorkbookFileButtons name="6강 시드" disabled={busy || !teams.data}
          write={async () => (await import('@/lib/competition-workbook')).sixWorkbook(props.tournamentId, assignments, confirmed)}
          read={async book => {
            const seats = (await import('@/lib/competition-workbook')).sixSeats(book, props.tournamentId, confirmed.map(t => t.id));
            setAssignments(seats); setPreview(null); setError('');
          }} />
        <fieldset disabled={busy} className="my-5 space-y-3">
          <legend className="tm-text-label mb-3 font-semibold">
            6강 대진 배정 · 확정팀 {confirmed.length}/6
          </legend>
          <p className="tm-text-caption text-[var(--text-muted)]">
            미정 자리는 비워 두고 대진을 먼저 만든 뒤 나중에 채울 수 있어요.
          </p>
          <div className="flex flex-wrap gap-2">
            <AdminButton
              variant="secondary"
              size="sm"
              disabled={confirmed.length === 0}
              onClick={() => {
                const ids = confirmed.map((row) => row.id);
                for (let i = ids.length - 1; i > 0; i--) {
                  const j = randomIndex(i + 1);
                  [ids[i], ids[j]] = [ids[j], ids[i]];
                }
                setAssignments(Array.from({ length: 6 }, (_, i) => ids[i] ?? ''));
                setPreview(null);
                setError('');
              }}
            >
              참가팀 무작위 배정
            </AdminButton>
            {hasAssigned && (
              <AdminButton
                variant="secondary"
                size="sm"
                onClick={() => {
                  setAssignments(Array(6).fill(''));
                  setPreview(null);
                  setError('');
                }}
              >
                배정 비우기
              </AdminButton>
            )}
          </div>
          {teams.isError ? (
            <p role="alert" className="tm-text-caption text-[var(--text-muted)]">
              참가팀을 불러오지 못했어요. 다시 시도하거나 빈 자리로 6강 대진을 먼저 만들 수 있어요.{' '}
              <AdminButton variant="secondary" size="sm" onClick={() => void teams.refetch()}>
                다시 시도
              </AdminButton>
            </p>
          ) : teams.isPending ? (
            <p role="status" className="tm-text-caption text-[var(--text-muted)]">
              참가팀을 불러오고 있어요. 기다리지 않고 빈 자리로 6강 대진을 먼저 만들 수도 있어요.
            </p>
          ) : (
            assignments.map((value, index) => (
              <label
                key={index}
                className="flex flex-col gap-1 tm-text-label"
              >
                {Math.floor(index / 2) + 1}경기 ·{' '}
                {index % 2 === 0 ? '홈' : '원정'}
                <select
                  className="tm-input min-h-11"
                  value={value}
                  onChange={(e) => {
                    const next = [...assignments];
                    next[index] = e.target.value;
                    setAssignments(next);
                    setPreview(null);
                    setError('');
                  }}
                >
                  <option value="">팀 선택</option>
                  {confirmed.map((row) => (
                    <option
                      key={row.id}
                      value={row.id}
                      disabled={
                        assignments.includes(row.id) && value !== row.id
                      }
                    >
                      {row.teamName}
                    </option>
                  ))}
                </select>
              </label>
            ))
          )}
        </fieldset>
        {preview && (
          <div className="mb-4 space-y-4">
          <p role="status" className="tm-text-body">
            6강 3경기 → 결승 직행팀 선정 → 준결승 1경기 → 결승 1경기 · 총{' '}
            {preview.counts.fixtures}경기
          </p>
          <SixTeamBracketLayout
            first={<div className="space-y-4">{[0, 1, 2].map(index => <div key={index} className="space-y-2 rounded-xl border border-[var(--border)] p-4">
              <p className="tm-text-caption">6강 {index + 1}경기</p>
              <p className="tm-text-label">{confirmed.find(team => team.id === assignments[index * 2])?.teamName ?? `${index + 1}경기 · 홈 미정`}</p>
              <p className="tm-text-label">{confirmed.find(team => team.id === assignments[index * 2 + 1])?.teamName ?? `${index + 1}경기 · 원정 미정`}</p>
            </div>)}</div>}
            semifinal={<div className="space-y-2 rounded-xl border border-[var(--border)] p-4"><p className="tm-text-label">6강 승리팀 중 선정</p><p className="tm-text-label">6강 승리팀 중 선정</p></div>}
            bye={<SixTeamBye name="선정 대기" pending />}
            final={<div className="space-y-2 rounded-xl border border-[var(--border)] p-4"><p className="tm-text-label">결승 직행팀</p><p className="tm-text-label">준결승 승리팀</p></div>}
          />
          </div>
        )}
        {error && (
          <p
            role="alert"
            className="tm-text-caption text-[var(--red700)] mb-3"
          >
            {error}
          </p>
        )}
      </AdminDialog>
      {ConfirmModal}
    </>
  );
}

type Decision = {
  state: V1SixTeamBracket;
  results: Array<{
    id: string;
    homeRegistrationId: string | null;
    awayRegistrationId: string | null;
  }>;
  teams: Array<{ id: string; team: { name: string } }>;
  version: string;
  candidates: Array<{
    fixtureId: string;
    registrationId: string;
    goalsFor: number | null;
    goalsAgainst: number | null;
  }>;
};
export function SixTeamDecisionPanel({
  tournamentId,
}: {
  tournamentId: string;
}) {
  const { v1Get, v1Put } = useV1DataSource();
  const base = `/admin/tournaments/${encodeURIComponent(tournamentId)}`;
  const queryClient = useQueryClient();
  const tournament = useQuery({
    queryKey: ['six-team-mode', tournamentId],
    queryFn: () => v1Get<{ sixTeamBracket: V1SixTeamBracket | null }>(base),
  });
  const query = useQuery({
    queryKey: ['six-team-decision', tournamentId],
    queryFn: () => v1Get<Decision>(`${base}/bracket/six-team`),
    enabled: Boolean(tournament.data?.sixTeamBracket),
  });
  const [winners, setWinners] = useState<Record<string, string> | null>(null);
  const [bye, setBye] = useState<string | null>(null);
  const [swapSemi, setSwapSemi] = useState<boolean | null>(null);
  const [swapFinal, setSwapFinal] = useState<boolean | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const update = useMutation({
    mutationFn: (manual: boolean) =>
      v1Put<Decision>(`${base}/bracket/six-team`, {
        version: query.data!.version,
        reason,
        manual,
        swapSemi: swapSemi ?? query.data!.state.swapSemi ?? false,
        swapFinal: swapFinal ?? query.data!.state.swapFinal ?? false,
        bye: (bye ?? query.data!.state.bye) || undefined,
        winners: winners ?? query.data!.state.winners,
      }),
    onSuccess: () => {
      setWinners(null);
      setBye(null);
      setSwapSemi(null);
      setSwapFinal(null);
      setReason('');
      setError('');
      void Promise.all(
        [
          v1Keys.adminTournamentBracket(tournamentId),
          v1Keys.adminTournament(tournamentId),
          v1Keys.tournament(tournamentId),
          ['six-team-mode', tournamentId],
          ['six-team-decision', tournamentId],
        ].map((queryKey) => queryClient.invalidateQueries({ queryKey }))
      );
    },
    onError: (e) =>
      setError(extractOperatorErrorMessage(e, '진출팀을 변경하지 못했어요.')),
  });
  if (tournament.isError)
    return (
      <p role="alert">
        6강 설정을 불러오지 못했어요.{' '}
        <AdminButton variant="secondary" size="sm" onClick={() => void tournament.refetch()}>
          다시 시도
        </AdminButton>
      </p>
    );
  if (!tournament.data?.sixTeamBracket) return null;
  if (!query.data)
    return (
      <p role={query.isError ? 'alert' : 'status'}>
        {query.isError
          ? '진출팀을 불러오지 못했어요.'
          : '진출팀을 불러오고 있어요.'}
        <AdminButton variant="secondary" size="sm" onClick={() => void query.refetch()}>
          다시 불러오기
        </AdminButton>
      </p>
    );
  const data = query.data;
  const selected = winners ?? data.state.winners;
  const candidateIds = data.results.slice(0, 3).map(row => selected[row.id] ?? data.candidates.find(candidate => candidate.fixtureId === row.id)?.registrationId).filter(Boolean);
  return (
    <section className="space-y-3 rounded-2xl border border-[var(--border)] p-4">
      <div role="heading" aria-level={3}>
        <SectionTitle title="6강 진출 관리" compact />
      </div>
      <p className="tm-text-caption">
        공식 결과에 따라 자동 배정해요. 직접 선택하면 기록은 유지하고 진출
        결정만 바뀌어요.
      </p>
      {data.state.needsReview && (
        <p role="alert">근거 결과가 고쳐졌어요. 진출팀을 다시 확인해 주세요.</p>
      )}
      <fieldset
        disabled={update.isPending}
        className="grid gap-3 md:grid-cols-2"
      >
        {data.results.map((row, i) => (
          <label key={row.id} className="flex flex-col gap-1 tm-text-label">
            {i < 3
              ? `6강 ${i + 1}경기 진출팀`
              : i === 3
              ? '준결승 승리팀 · 결승 진출'
              : '결승 우승팀'}
            <select
              className="tm-input min-h-11"
              value={selected[row.id] ?? ''}
              onChange={(e) => {
                const next = { ...selected };
                if (e.target.value) next[row.id] = e.target.value;
                else delete next[row.id];
                setWinners(next);
                if (i < 3) setBye('');
              }}
            >
              <option value="">공식 결과 따르기</option>
              {[row.homeRegistrationId, row.awayRegistrationId]
                .filter(Boolean)
                .map((id) => (
                  <option key={id} value={id!}>
                    {data.teams.find((team) => team.id === id)?.team.name ??
                      '비공개'}
                  </option>
                ))}
            </select>
          </label>
        ))}
        <label className="flex flex-col gap-1 tm-text-label">
          결승 직행팀
          <select
            className="tm-input min-h-11"
            value={bye ?? data.state.bye ?? ''}
            onChange={(e) => setBye(e.target.value)}
          >
            <option value="">선택 대기</option>
            {data.teams.filter(team => candidateIds.includes(team.id)).map((team) => (
              <option key={team.id} value={team.id}>
                {team.team.name}
              </option>
            ))}
          </select>
        </label>
        <label className="min-h-11 flex items-center gap-2 tm-text-label">
          <input
            type="checkbox"
            checked={swapSemi ?? data.state.swapSemi ?? false}
            onChange={(e) => setSwapSemi(e.target.checked)}
          />
          준결승 홈·원정 순서 바꾸기
        </label>
        <label className="min-h-11 flex items-center gap-2 tm-text-label">
          <input
            type="checkbox"
            checked={swapFinal ?? data.state.swapFinal ?? false}
            onChange={(e) => setSwapFinal(e.target.checked)}
          />
          결승 홈·원정 순서 바꾸기
        </label>
        <label className="flex flex-col gap-1 tm-text-label md:col-span-2">
          변경 사유
          <input
            className="tm-input min-h-11"
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
      </fieldset>
      {error && (
        <p role="alert" className="tm-text-caption text-[var(--red700)]">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <AdminButton
          variant="primary"
          disabled={
            update.isPending || !reason.trim() || !(bye ?? data.state.bye)
          }
          onClick={() => update.mutate(true)}
        >
          직접 지정 저장
        </AdminButton>
        <AdminButton
          variant="secondary"
          disabled={update.isPending || !reason.trim()}
          onClick={() => update.mutate(false)}
        >
          성적 기준으로 직행팀 선정
        </AdminButton>
        <AdminButton
          variant="secondary"
          disabled={update.isPending}
          onClick={() => {
            setWinners(null);
            setBye(null);
            setSwapSemi(null);
            setSwapFinal(null);
            void query.refetch();
          }}
        >
          다시 불러오기
        </AdminButton>
      </div>
    </section>
  );
}
