'use client';

import { useState } from 'react';
import { Copy, ExternalLink, Eye, FilePenLine, Globe2 } from 'lucide-react';
import { AdminButton, AdminEmpty, AdminLinkButton } from '@/components/admin';
import { TournamentCampaignTemplate } from '@/components/tournaments/tournament-campaign-template';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import {
  useV1AdminTournamentCampaign,
  useV1AdminTournamentCampaignPreview,
  useV1ChangeTournamentCampaignStatus,
  useV1CreateTournamentCampaign,
  useV1UpdateTournamentCampaign,
} from '@/hooks/use-v1-tournament-campaign';
import { V1ApiError } from '@/lib/api-client';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import type { V1TournamentCampaignStatus } from '@/types/tournament-campaign';
import {
  createTournamentCampaignPayload,
  emptyTournamentCampaignForm,
  tournamentCampaignFormFromCampaign,
  updateTournamentCampaignPayload,
} from './tournament-campaign-admin-model';
import { TournamentCampaignEditor } from './tournament-campaign-editor';
import { TournamentCampaignStatusDialog } from './tournament-campaign-status-dialog';
import {
  allowedTournamentCampaignTransitions,
  TOURNAMENT_CAMPAIGN_STATUS_LABEL,
  tournamentCampaignStatusActionLabel,
  tournamentCampaignStatusBadgeClass,
} from './tournament-campaign-status';

type TournamentCampaignTabProps = {
  readonly tournamentId: string;
  readonly canWrite: boolean;
  readonly showToast: (message: string, variant?: 'success' | 'error') => void;
};

export function TournamentCampaignTab({
  tournamentId,
  canWrite,
  showToast,
}: TournamentCampaignTabProps) {
  const campaignQuery = useV1AdminTournamentCampaign(tournamentId);
  const previewQuery = useV1AdminTournamentCampaignPreview(
    tournamentId,
    Boolean(campaignQuery.data),
  );
  const createCampaign = useV1CreateTournamentCampaign(tournamentId);
  const updateCampaign = useV1UpdateTournamentCampaign(tournamentId);
  const changeStatus = useV1ChangeTournamentCampaignStatus(tournamentId);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorDirty, setEditorDirty] = useState(false);
  const [statusTarget, setStatusTarget] = useState<V1TournamentCampaignStatus | null>(null);
  const { confirm: confirmDialog, ConfirmModal } = useConfirm();

  const handleCloseEditor = async () => {
    if (editorDirty) {
      const ok = await confirmDialog({
        title: '캠페인 편집을 닫을까요?',
        message: '저장하지 않은 변경사항이 사라져요.',
        confirmLabel: '닫기',
        tone: 'danger',
      });
      if (!ok) return;
    }
    setEditorDirty(false);
    setEditorOpen(false);
  };

  if (campaignQuery.isPending) return <CampaignSkeleton />;

  const isMissing = campaignQuery.error instanceof V1ApiError && campaignQuery.error.statusCode === 404;
  if (campaignQuery.isError && !isMissing) {
    return (
      <CampaignError
        message={extractOperatorErrorMessage(campaignQuery.error, '캠페인 정보를 불러오지 못했어요.')}
        onRetry={() => void campaignQuery.refetch()}
      />
    );
  }

  const campaign = campaignQuery.data;
  if (!campaign && !isMissing) {
    return (
      <CampaignError
        message="캠페인 정보를 불러오지 못했어요."
        onRetry={() => void campaignQuery.refetch()}
      />
    );
  }

  if (!campaign) {
    if (editorOpen && canWrite) {
      return (
        <>
          <TournamentCampaignEditor
            mode="create"
            initialForm={emptyTournamentCampaignForm(tournamentId)}
            slugLocked={false}
            pending={createCampaign.isPending}
            onDirtyChange={setEditorDirty}
            onCancel={() => void handleCloseEditor()}
            onSubmit={(form) => {
              createCampaign.mutate(createTournamentCampaignPayload(form), {
                onSuccess: () => {
                  setEditorDirty(false);
                  setEditorOpen(false);
                  showToast('캠페인 초안을 만들었어요.', 'success');
                },
                onError: (error) => showToast(
                  extractOperatorErrorMessage(error, '캠페인을 만들지 못했어요.'),
                  'error',
                ),
              });
            }}
          />
          {ConfirmModal}
        </>
      );
    }

    return (
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--card-surface)]">
        <AdminEmpty
          icon={<Globe2 size={40} />}
          title="캠페인이 아직 없어요"
          description={canWrite ? undefined : '아직 운영자가 캠페인을 만들지 않았어요.'}
          action={canWrite ? (
            <AdminButton variant="primary" size="md" onClick={() => setEditorOpen(true)}>
              캠페인 만들기
            </AdminButton>
          ) : undefined}
        />
      </div>
    );
  }

  const slugLocked = campaign.publishedAt !== null;
  const transitions = allowedTournamentCampaignTransitions(campaign.status);
  const publicCampaignPath = `/tournaments/campaigns/${encodeURIComponent(campaign.slug)}`;

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${publicCampaignPath}`);
      showToast('캠페인 주소를 복사했어요.', 'success');
    } catch {
      showToast('주소를 복사하지 못했어요.', 'error');
    }
  };

  return (
    <div className="tm-content-enter grid gap-6">
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] p-5" aria-labelledby="campaign-admin-heading">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="campaign-admin-heading" className="text-[length:var(--font-size-body)] font-bold tracking-tight text-[var(--text-strong)]">캠페인 운영</h2>
              <span className={tournamentCampaignStatusBadgeClass(campaign.status)}>{TOURNAMENT_CAMPAIGN_STATUS_LABEL[campaign.status]}</span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <p className="break-all text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-body)]">{campaign.slug}</p>
              <AdminLinkButton
                href={publicCampaignPath}
                target="_blank"
                rel="noopener noreferrer"
                variant="accent"
                size="sm"
                icon={<ExternalLink size={13} aria-hidden="true" />}
              >
                공개 페이지 열기
              </AdminLinkButton>
              <AdminButton
                variant="secondary"
                size="sm"
                onClick={() => void handleCopyUrl()}
                icon={<Copy size={13} aria-hidden="true" />}
              >
                링크 복사
              </AdminButton>
            </div>
            <p className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
              {campaign.status === 'archived'
                ? '보관되어도 캠페인 행과 주소는 유지돼요.'
                : '대회 데이터는 서버 원본을 사용하고 설명 콘텐츠만 여기서 관리해요.'}
            </p>
          </div>

          {canWrite ? (
            <div className="flex flex-wrap gap-2">
              <AdminButton
                variant="secondary"
                size="md"
                onClick={() => {
                  if (editorOpen) {
                    void handleCloseEditor();
                  } else {
                    setEditorDirty(false);
                    setEditorOpen(true);
                  }
                }}
                icon={<FilePenLine size={15} aria-hidden="true" />}
              >
                캠페인 편집
              </AdminButton>
              {transitions.map((status) => (
                <AdminButton
                  key={status}
                  variant={status === 'archived' ? 'danger' : 'primary'}
                  size="md"
                  onClick={() => setStatusTarget(status)}
                >
                  {tournamentCampaignStatusActionLabel(status)}
                </AdminButton>
              ))}
            </div>
          ) : (
            <span className="tm-on-tint rounded-full bg-[var(--surface-soft)] px-3 py-1 text-[length:var(--font-size-caption)] font-medium text-[var(--text-muted)]">읽기 전용</span>
          )}
        </div>
      </section>

      {editorOpen && canWrite ? (
        <TournamentCampaignEditor
          key={campaign.updatedAt}
          mode="update"
          initialForm={tournamentCampaignFormFromCampaign(campaign)}
          slugLocked={slugLocked}
          pending={updateCampaign.isPending}
          onDirtyChange={setEditorDirty}
          onCopyUrl={() => void handleCopyUrl()}
          onCancel={() => void handleCloseEditor()}
          onSubmit={(form) => {
            updateCampaign.mutate(updateTournamentCampaignPayload(form, slugLocked), {
              onSuccess: () => {
                setEditorDirty(false);
                setEditorOpen(false);
                showToast('캠페인 내용을 저장했어요.', 'success');
              },
              onError: (error) => showToast(
                extractOperatorErrorMessage(error, '캠페인 내용을 저장하지 못했어요.'),
                'error',
              ),
            });
          }}
        />
      ) : null}

      <CampaignPreview query={previewQuery} />

      <TournamentCampaignStatusDialog
        target={statusTarget}
        targetLabel={statusTarget ? TOURNAMENT_CAMPAIGN_STATUS_LABEL[statusTarget] : ''}
        pending={changeStatus.isPending}
        onClose={() => setStatusTarget(null)}
        onSubmit={(status, reason) => {
          changeStatus.mutate({ status, reason }, {
            onSuccess: () => {
              setStatusTarget(null);
              showToast(`캠페인을 ${TOURNAMENT_CAMPAIGN_STATUS_LABEL[status]} 상태로 변경했어요.`, 'success');
            },
            onError: (error) => showToast(
              extractOperatorErrorMessage(error, '캠페인 상태를 변경하지 못했어요.'),
              'error',
            ),
          });
        }}
      />
      {ConfirmModal}
    </div>
  );
}

function CampaignPreview({ query }: { readonly query: ReturnType<typeof useV1AdminTournamentCampaignPreview> }) {
  if (query.isPending) return <CampaignSkeleton />;
  if (query.isError || !query.data) {
    return <CampaignError message={extractOperatorErrorMessage(query.error, '캠페인 미리보기를 불러오지 못했어요.')} onRetry={() => void query.refetch()} />;
  }
  return (
    <section aria-label="캠페인 미리보기" className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card-surface)]">
      <div className="flex items-center gap-2 border-b border-[var(--border)] px-5 py-4">
        <Eye size={16} className="text-[var(--blue500)]" aria-hidden="true" />
        <h2 className="text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">실제 화면 미리보기</h2>
      </div>
      <TournamentCampaignTemplate campaign={query.data} preview />
    </section>
  );
}

function CampaignError({ message, onRetry }: { readonly message: string; readonly onRetry: () => void }) {
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] px-5 py-10 text-center">
      <p className="text-[length:var(--font-size-body-sm)] font-medium text-[var(--red700)]">{message}</p>
      <AdminButton variant="accent" size="sm" onClick={onRetry} className="mt-3">다시 시도하기</AdminButton>
    </div>
  );
}

function CampaignSkeleton() {
  return <div className="h-48 animate-pulse rounded-2xl bg-[var(--surface-soft)]" aria-label="캠페인 불러오는 중" />;
}
