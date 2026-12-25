'use client';

import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useV1UploadImages } from '@/hooks/use-v1-api';
import {
  useV1AdminTournamentSponsors,
  useV1CreateTournamentSponsor,
  useV1DeactivateTournamentSponsor,
  useV1UpdateTournamentSponsor,
} from '@/hooks/admin/use-v1-admin-tournaments';
import { AdminButton, AdminCardList, AdminEmpty, AdminRowMenu } from '@/components/admin';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { TournamentSponsorForm } from './tournament-sponsors-form';
import { TournamentSponsorsPreview } from './tournament-sponsors-preview';
import {
  emptySponsorForm,
  formFromSponsor,
  sponsorPayloadFromForm,
  type SponsorForm,
} from './tournament-sponsors-admin-model';
import type { V1AdminTournamentSponsor } from '@/types/api';

export function TournamentSponsorsTab({
  tournamentId,
  canWrite,
  showToast,
}: {
  tournamentId: string;
  canWrite: boolean;
  showToast: (msg: string, v?: 'success' | 'error') => void;
}) {
  const [form, setForm] = useState<SponsorForm>(emptySponsorForm);
  const [editingSponsorId, setEditingSponsorId] = useState<string | null>(null);
  const [logoUploadError, setLogoUploadError] = useState('');
  const { data, isPending, isError, error, refetch } = useV1AdminTournamentSponsors(tournamentId);
  const createSponsor = useV1CreateTournamentSponsor(tournamentId);
  const updateSponsor = useV1UpdateTournamentSponsor(tournamentId);
  const deactivateSponsor = useV1DeactivateTournamentSponsor(tournamentId);
  const uploadImages = useV1UploadImages();
  const { confirm: confirmDialog, ConfirmModal } = useConfirm();
  const formAnchorRef = useRef<HTMLDivElement>(null);
  const sponsors = data?.items ?? [];
  const formMode = editingSponsorId ? 'update' : 'create';
  const formPending = createSponsor.isPending || updateSponsor.isPending;
  const editingTarget = editingSponsorId ? sponsors.find((item) => item.id === editingSponsorId) : undefined;
  const baselineForm = editingTarget ? formFromSponsor(editingTarget) : emptySponsorForm;
  const formDirty = JSON.stringify(form) !== JSON.stringify(baselineForm);

  const setField = (field: keyof SponsorForm, value: string | boolean) => {
    setForm((current) => ({ ...current, [field]: value }));
  };

  const resetForm = () => {
    setForm(emptySponsorForm);
    setEditingSponsorId(null);
    setLogoUploadError('');
  };

  const handleSelectLogo = async (file: File) => {
    setLogoUploadError('');
    try {
      const result = await uploadImages.mutateAsync([file]);
      const uploadedUrl = result.urls[0];
      if (!uploadedUrl) throw new Error('업로드된 로고 주소를 받지 못했어요.');
      setField('logoUrl', uploadedUrl);
    } catch (err) {
      setLogoUploadError(extractOperatorErrorMessage(err, '로고 이미지를 업로드하지 못했어요.'));
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!form.name.trim()) return;

    if (editingSponsorId) {
      updateSponsor.mutate(
        {
          sponsorId: editingSponsorId,
          body: sponsorPayloadFromForm(form, 'update'),
        },
        {
          onSuccess: () => {
            resetForm();
            showToast('협찬 정보를 수정했어요.', 'success');
          },
          onError: (err) =>
            showToast(extractOperatorErrorMessage(err, '협찬 정보를 수정하지 못했어요.'), 'error'),
        },
      );
      return;
    }

    createSponsor.mutate(
      sponsorPayloadFromForm(form, 'create'),
      {
        onSuccess: () => {
          resetForm();
          showToast('협찬 정보를 추가했어요.', 'success');
        },
        onError: (err) =>
          showToast(extractOperatorErrorMessage(err, '협찬 정보를 추가하지 못했어요.'), 'error'),
      },
    );
  };

  const startEdit = async (sponsor: V1AdminTournamentSponsor) => {
    if (editingSponsorId !== sponsor.id && formDirty) {
      const ok = await confirmDialog({
        title: '작성 중인 내용을 버릴까요?',
        message: `저장하지 않은 변경사항이 있어요. ${sponsor.name} 수정으로 전환할까요?`,
        confirmLabel: '전환하기',
        tone: 'danger',
      });
      if (!ok) return;
    }
    setForm(formFromSponsor(sponsor));
    setEditingSponsorId(sponsor.id);
    setTimeout(() => {
      const container = formAnchorRef.current;
      container?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      const firstInput = container?.querySelector<HTMLInputElement>('input[type="text"]');
      firstInput?.focus();
    }, 0);
  };

  const handleCancelEdit = async () => {
    if (formDirty) {
      const ok = await confirmDialog({
        title: '수정을 취소할까요?',
        message: '저장하지 않은 변경사항이 사라져요.',
        confirmLabel: '수정 취소',
        tone: 'danger',
      });
      if (!ok) return;
    }
    resetForm();
  };

  const handleDeactivate = async (sponsor: V1AdminTournamentSponsor) => {
    const ok = await confirmDialog({
      title: '협찬 정보를 비공개로 전환할까요?',
      message: `${sponsor.name} 협찬이 대회 공개 화면과 캠페인에서 숨겨져요.`,
      confirmLabel: '비공개로 전환',
      tone: 'danger',
    });
    if (!ok) return;
    deactivateSponsor.mutate(sponsor.id, {
      onSuccess: () => {
        if (editingSponsorId === sponsor.id) resetForm();
        showToast('협찬 정보를 비공개로 전환했어요.', 'success');
      },
      onError: (err) =>
        showToast(extractOperatorErrorMessage(err, '협찬 정보를 비공개로 전환하지 못했어요.'), 'error'),
    });
  };

  const handleActivate = (sponsor: V1AdminTournamentSponsor) => {
    updateSponsor.mutate(
      { sponsorId: sponsor.id, body: { isActive: true } },
      {
        onSuccess: () => showToast('협찬 정보를 공개로 전환했어요.', 'success'),
        onError: (err) =>
          showToast(extractOperatorErrorMessage(err, '협찬 정보를 공개로 전환하지 못했어요.'), 'error'),
      },
    );
  };

  return (
    <div className={canWrite ? 'tm-content-enter grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)] lg:items-start' : 'tm-content-enter flex flex-col gap-6'}>
      {canWrite ? (
        <div ref={formAnchorRef} className="min-w-0">
          <TournamentSponsorForm
            form={form}
            mode={formMode}
            pending={formPending}
            uploadingLogo={uploadImages.isPending}
            logoUploadError={logoUploadError}
            onSelectLogo={(file) => void handleSelectLogo(file)}
            setField={setField}
            onSubmit={handleSubmit}
            onCancel={editingSponsorId ? () => void handleCancelEdit() : undefined}
          />
        </div>
      ) : (
        <p
          className="tm-on-tint rounded-xl bg-[var(--surface-soft)] px-4 py-3 text-[length:var(--font-size-caption)] text-[var(--text-muted)]"
          role="status"
        >
          조회 전용 권한으로 접속했어요. 협찬 정보를 추가하거나 변경하려면 운영 권한이 필요해요.
        </p>
      )}

      {/* 로딩/에러만 AdminDataTable([],[]) 로 빌려 쓰고 데이터 카드는 손으로 그리던 것을
          정확히 이 용도의 AdminCardList 하나로 — 로딩·에러·빈 상태·카드가 전부 표준. */}
      <div className="min-w-0 flex flex-col gap-6">
      <AdminCardList<V1AdminTournamentSponsor>
        rows={sponsors}
        keyExtractor={(sponsor) => sponsor.id}
        loading={isPending}
        error={isError ? extractOperatorErrorMessage(error, '협찬 목록을 불러오지 못했어요.') : undefined}
        onRetry={() => void refetch()}
        empty={<AdminEmpty title="협찬 정보가 없어요" />}
        minCardWidth="100%"
        actionLayout="compact"
        card={(sponsor) => ({
          title: sponsor.name,
          subtitle: `${sponsor.isActive ? '공개' : '비공개'} · 정렬 ${sponsor.sortOrder}`,
          statusNode: sponsor.eventTitle ? (
            <span className="shrink-0 rounded-full bg-[var(--blue50)] px-2 py-1 text-[length:var(--font-size-caption)] font-medium text-[var(--blue700)]">
              {sponsor.eventTitle}
            </span>
          ) : undefined,
          description: sponsor.benefitText ? (
            <span className="whitespace-pre-wrap">{sponsor.benefitText}</span>
          ) : undefined,
        })}
        renderActions={
          canWrite
            ? (sponsor) => (
                <div className="flex items-center gap-1">
                  <AdminButton
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void startEdit(sponsor)}
                  >
                    수정
                  </AdminButton>
                  <AdminRowMenu
                    label={sponsor.name}
                    actions={[
                      sponsor.isActive
                        ? {
                            key: 'deactivate',
                            label: '비공개',
                            destructive: true,
                            disabled: deactivateSponsor.isPending,
                            onSelect: () => void handleDeactivate(sponsor),
                          }
                        : {
                            key: 'activate',
                            label: '공개',
                            disabled: updateSponsor.isPending,
                            onSelect: () => handleActivate(sponsor),
                          },
                    ]}
                  />
                </div>
              )
            : undefined
        }
      />

      {!isPending && !isError ? <TournamentSponsorsPreview sponsors={sponsors} /> : null}
      </div>
      {ConfirmModal}
    </div>
  );
}
