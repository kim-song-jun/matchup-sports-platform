'use client';

import { useRef, useState } from 'react';
import { Megaphone, Send, Pencil, Ellipsis } from 'lucide-react';
import { ActionMenu } from '@/components/v1-ui/action-menu';
import { useV1AdminAnnouncements, useV1CreateAnnouncement, useV1DeleteAnnouncement, useV1PublishAnnouncement, useV1UpdateAnnouncement } from '@/hooks/use-v1-api';
import type { V1AdminTournamentAnnouncement, V1AnnouncementAudience, V1AnnouncementCategory } from '@/types/api';
import { extractErrorMessage } from '@/lib/error-message';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useUnsavedChangesGuard } from '@/components/v1-ui/use-unsaved-changes-guard';
import { getTournamentAnnouncementCategoryLabel } from '@/components/tournaments/tournament-announcement-category';
import { AdminCardList, AdminEmpty, AdminSelect } from '@/components/admin';
import { formatDate } from './tournament-admin-shared';
import {
  inputCls,
  submitBtnCls,
  textareaCls,
} from './tournament-detail-shared';


// ── Tab: Announcements ────────────────────────────────────────────────────

export function AnnouncementsTab({
  tournamentId,
  canWrite,
  showToast,
}: {
  tournamentId: string;
  canWrite: boolean;
  showToast: (msg: string, v?: 'success' | 'error') => void;
}) {
  const { data: annData, isPending: annPending, isError: annError, error: annErr, refetch: annRefetch } = useV1AdminAnnouncements(tournamentId);
  const announcements = annData?.items ?? [];
  const createAnnouncement = useV1CreateAnnouncement(tournamentId);
  const updateAnnouncement = useV1UpdateAnnouncement(tournamentId);
  const publishAnnouncement = useV1PublishAnnouncement(tournamentId);
  const deleteAnnouncement = useV1DeleteAnnouncement(tournamentId);
  const { confirm: confirmModal, ConfirmModal } = useConfirm();

  const [editingAnnouncement, setEditingAnnouncement] = useState<V1AdminTournamentAnnouncement | null>(null);
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annCategory, setAnnCategory] = useState<V1AnnouncementCategory>('general');
  // 감사 finding(D-small-ux-consistency #2): 기본 대상을 'all_registered'(모든 신청팀)로
  // 두면 운영자가 대상 선택란을 건드리지 않고 저장할 때 의도치 않게 좁은 대상으로 나간다 —
  // all_registered는 신청팀에게 알림은 가지만(tournament-announcements.service.ts
  // registrationStatusesForAudience) 대회 공개 상세 페이지에는 노출되지 않는다
  // (tournaments-read.query.ts: `where: { audience: 'public' }`만 그 프로젝션에 들어간다).
  // 'public'이 가장 넓은 범위(공개 페이지 노출 + 신청팀 알림 모두 포함)이므로 안전한 기본값이다.
  const [annAudience, setAnnAudience] = useState<V1AnnouncementAudience>('public');
  const [annPublish, setAnnPublish] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const isSavingAnnouncement = createAnnouncement.isPending || updateAnnouncement.isPending;
  const dirty = editingAnnouncement
    ? annTitle !== editingAnnouncement.title ||
      annBody !== editingAnnouncement.body ||
      annCategory !== editingAnnouncement.category ||
      annAudience !== editingAnnouncement.audience ||
      annPublish !== Boolean(editingAnnouncement.publishedAt)
    : Boolean(annTitle.trim() || annBody.trim());
  const { UnsavedChangesModal } = useUnsavedChangesGuard(dirty);

  const resetAnnouncementForm = () => {
    setEditingAnnouncement(null);
    setAnnTitle('');
    setAnnBody('');
    setAnnCategory('general');
    setAnnAudience('public');
    setAnnPublish(false);
  };

  const startEditAnnouncement = (ann: V1AdminTournamentAnnouncement) => {
    setEditingAnnouncement(ann);
    setAnnTitle(ann.title);
    setAnnBody(ann.body);
    setAnnCategory(ann.category);
    setAnnAudience(ann.audience as V1AnnouncementAudience);
    setAnnPublish(Boolean(ann.publishedAt));
    setTimeout(() => {
      titleInputRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      titleInputRef.current?.focus();
    }, 0);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!annTitle.trim() || !annBody.trim()) return;
    const willPublishNow = annPublish && !editingAnnouncement?.publishedAt;
    if (willPublishNow) {
      const ok = await confirmModal({
        title: '공지를 발행할까요?',
        message: '저장 즉시 참가자와 공개 화면에 안내가 표시돼요.',
        confirmLabel: '발행',
      });
      if (!ok) return;
    }
    const payload = {
      title: annTitle.trim(),
      body: annBody.trim(),
      category: annCategory,
      audience: annAudience,
      publish: annPublish,
    };
    if (editingAnnouncement) {
      updateAnnouncement.mutate(
        {
          announcementId: editingAnnouncement.id,
          body: payload,
        },
        {
          onSuccess: () => {
            resetAnnouncementForm();
            showToast('공지를 수정했어요.', 'success');
          },
          onError: (err) =>
            showToast(extractErrorMessage(err, '공지 수정에 실패했어요.'), 'error'),
        },
      );
      return;
    }
    createAnnouncement.mutate(
      {
        title: annTitle.trim(),
        body: annBody.trim(),
        category: annCategory,
        audience: annAudience,
        publish: annPublish,
      },
      {
        onSuccess: () => {
          resetAnnouncementForm();
          showToast('공지를 작성했어요.', 'success');
        },
        onError: (err) =>
          showToast(extractErrorMessage(err, '공지 작성에 실패했어요.'), 'error'),
      },
    );
  };

  const handlePublish = async (ann: V1AdminTournamentAnnouncement) => {
    const ok = await confirmModal({
      title: '공지를 발행할까요?',
      message: `"${ann.title}" 공지를 지금 발행해요.`,
      confirmLabel: '발행',
    });
    if (!ok) return;
    publishAnnouncement.mutate(ann.id, {
      onSuccess: (res) => {
        if (res.alreadyPublished) {
          showToast('이미 발행된 공지예요.', 'success');
        } else {
          showToast('공지를 발행했어요.', 'success');
        }
      },
      onError: (err) =>
        showToast(extractErrorMessage(err, '공지 발행에 실패했어요.'), 'error'),
    });
  };

  const handleDelete = async (ann: V1AdminTournamentAnnouncement) => {
    const confirmed = await confirmModal({
      title: '공지를 삭제할까요?',
      message: `"${ann.title}" 공지를 삭제해요. 삭제한 공지는 복구할 수 없어요.`,
      confirmLabel: '삭제',
      tone: 'danger',
    });
    if (!confirmed) return;
    deleteAnnouncement.mutate(ann.id, {
      onSuccess: () => {
        if (editingAnnouncement?.id === ann.id) resetAnnouncementForm();
        showToast('공지를 삭제했어요.', 'success');
      },
      onError: (err) =>
        showToast(extractErrorMessage(err, '공지 삭제에 실패했어요.'), 'error'),
    });
  };

  return (
    <div className={canWrite ? 'tm-content-enter grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)] lg:items-start' : 'tm-content-enter flex flex-col gap-6'}>
      {UnsavedChangesModal}
      {/* ── 공지 작성 폼 ─────────────────────────────────────────────── */}
      {!canWrite && (
        <p
          className="tm-on-tint rounded-xl bg-[var(--surface-soft)] px-4 py-3 text-xs text-[var(--text-muted)]"
          role="status"
        >
          조회 전용 권한으로 접속했어요. 공지를 작성하거나 변경하려면 운영 권한이 필요해요.
        </p>
      )}
      {canWrite && (
      <div className="min-w-0 bg-[var(--card-surface)] rounded-2xl border border-[var(--list-row-border)] px-5 py-5">
        <h3 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)] mb-4">
          {editingAnnouncement ? '공지 수정' : '공지 작성'}
        </h3>
        {editingAnnouncement && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--blue50)] px-3 py-2 text-xs text-[var(--blue700)]">
            <span className="font-medium">선택한 공지를 수정 중이에요.</span>
            <button
              type="button"
              onClick={resetAnnouncementForm}
              disabled={isSavingAnnouncement}
              className="inline-flex items-center min-h-[44px] rounded-lg bg-[var(--card-surface)] px-3 font-medium text-[var(--blue700)] hover:bg-[var(--blue100)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
            >
              취소
            </button>
          </div>
        )}
        <form onSubmit={(e) => void handleSave(e)} noValidate className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <label htmlFor="ann-title" className="text-[length:var(--font-size-label)] text-[var(--text-strong)]">
              제목 <span className="text-red-500" aria-hidden="true">*</span>
              <span className="sr-only">(필수)</span>
            </label>
            <input
              ref={titleInputRef}
              id="ann-title"
              type="text"
              value={annTitle}
              onChange={(e) => setAnnTitle(e.target.value)}
              disabled={isSavingAnnouncement}
              placeholder="공지 제목"
              maxLength={100}
              required
              aria-required="true"
              className={inputCls}
            />
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor="ann-body" className="text-[length:var(--font-size-label)] text-[var(--text-strong)]">
              내용 <span className="text-red-500" aria-hidden="true">*</span>
              <span className="sr-only">(필수)</span>
            </label>
            <textarea
              id="ann-body"
              value={annBody}
              onChange={(e) => setAnnBody(e.target.value)}
              disabled={isSavingAnnouncement}
              rows={4}
              placeholder="공지 내용을 입력해 주세요."
              required
              aria-required="true"
              className={textareaCls}
            />
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <div className="flex flex-col gap-2 flex-1">
              <label htmlFor="ann-category" className="text-[length:var(--font-size-label)] text-[var(--text-strong)]">
                분류
              </label>
              <AdminSelect
                id="ann-category"
                fullWidth
                value={annCategory}
                onChange={(val) => setAnnCategory(val as V1AnnouncementCategory)}
                disabled={isSavingAnnouncement}
                options={[
                  { value: 'general', label: '일반' },
                  { value: 'venue', label: '장소·준비' },
                  { value: 'sponsor', label: '협찬·이벤트' },
                  { value: 'media', label: '미디어' },
                  { value: 'results', label: '결과' },
                  { value: 'review', label: '리뷰' },
                ]}
              />
            </div>

            <div className="flex flex-col gap-2 flex-1">
              <label htmlFor="ann-audience" className="text-[length:var(--font-size-label)] text-[var(--text-strong)]">
                대상
              </label>
              <AdminSelect
                id="ann-audience"
                fullWidth
                value={annAudience}
                onChange={(val) => setAnnAudience(val as V1AnnouncementAudience)}
                disabled={isSavingAnnouncement}
                options={[
                  { value: 'public', label: '전체 공개' },
                  { value: 'all_registered', label: '모든 신청팀' },
                  { value: 'confirmed_only', label: '확정팀만' },
                  { value: 'waitlist', label: '대기팀만' },
                ]}
              />
            </div>

            <label className="flex items-center gap-2 text-[length:var(--font-size-label)] text-[var(--text-strong)] cursor-pointer min-h-[44px] self-end sm:pb-0.5">
              <input
                type="checkbox"
                checked={annPublish}
                onChange={(e) => setAnnPublish(e.target.checked)}
                disabled={isSavingAnnouncement}
                className="w-4 h-4 rounded accent-blue-500"
              />
              {editingAnnouncement ? '발행 유지 (끄면 초안으로 내려가요)' : '즉시 발행'}
            </label>
          </div>

          <div
            className={
              dirty
                ? 'sticky bottom-4 z-[var(--z-raised)] flex flex-col gap-2 rounded-2xl border border-[var(--blue500)]/30 bg-[var(--card-surface)]/95 p-3 backdrop-blur-sm'
                : 'flex flex-col gap-2 sm:items-end'
            }
          >
            {dirty ? (
              <p role="status" className="text-[length:var(--font-size-caption)] font-medium text-[var(--blue700)]">
                작성 중인 변경사항이 있어요.
              </p>
            ) : null}
            <button
              type="submit"
              disabled={!annTitle.trim() || !annBody.trim() || isSavingAnnouncement}
              className={`${submitBtnCls} sm:w-auto sm:self-end sm:px-5`}
            >
              <Megaphone size={15} aria-hidden="true" />
              {isSavingAnnouncement ? '저장 중…' : editingAnnouncement ? '공지 수정' : '공지 작성'}
            </button>
          </div>
        </form>
      </div>
      )}

      {/* ── 공지 목록 — 로딩/에러만 표를 빌려 쓰고 카드를 손으로 그리던 것을
          AdminCardList 하나로(로딩·에러·빈 상태·카드 전부 표준). ── */}
      <div className="min-w-0">
      <AdminCardList<V1AdminTournamentAnnouncement>
        rows={announcements}
        keyExtractor={(ann) => ann.id}
        loading={annPending}
        error={annError ? extractErrorMessage(annErr, '공지 목록을 불러오지 못했어요.') : undefined}
        onRetry={() => void annRefetch()}
        empty={<AdminEmpty title="공지가 없어요" description="아직 작성된 공지가 없어요." />}
        minCardWidth="100%"
        actionLayout="compact"
        card={(ann) => ({
          title: ann.title,
          subtitle: [
            getTournamentAnnouncementCategoryLabel(ann.category),
            ann.publishedAt ? `발행됨 · ${formatDate(ann.publishedAt)}` : '미발행',
            ann.audience === 'public'
              ? '전체 공개'
              : ann.audience === 'all_registered'
                ? '모든 신청팀'
                : ann.audience === 'confirmed_only'
                  ? '확정팀만'
                  : '대기팀만',
          ].join(' · '),
          description: <span className="whitespace-pre-wrap">{ann.body}</span>,
        })}
        renderActions={
          canWrite
            ? (ann) => (
                <div className="flex items-center gap-1">
                  {!ann.publishedAt ? (
                    <button
                      type="button"
                      onClick={() => void handlePublish(ann)}
                      disabled={publishAnnouncement.isPending}
                      aria-label={`"${ann.title}" 발행`}
                      className="inline-flex items-center gap-1 min-h-[44px] px-3 rounded-lg text-xs font-medium text-[var(--blue700)] bg-[var(--blue50)] hover:bg-[var(--blue100)] transition-colors disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
                    >
                      <Send size={12} aria-hidden="true" />
                      발행
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => startEditAnnouncement(ann)}
                      disabled={isSavingAnnouncement || deleteAnnouncement.isPending}
                      aria-label={`"${ann.title}" 수정`}
                      className="inline-flex items-center gap-1 min-h-[44px] px-3 rounded-lg text-xs font-medium text-[var(--text-body)] bg-[var(--surface-soft)] hover:bg-[var(--grey300)] transition-colors disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
                    >
                      <Pencil size={12} aria-hidden="true" />
                      수정
                    </button>
                  )}
                  <ActionMenu
                    label={`"${ann.title}" 작업`}
                    align="end"
                    actions={[
                      ...(!ann.publishedAt
                        ? [
                            {
                              key: 'edit',
                              label: '수정',
                              disabled: isSavingAnnouncement || deleteAnnouncement.isPending,
                              onSelect: () => startEditAnnouncement(ann),
                            },
                          ]
                        : []),
                      {
                        key: 'delete',
                        label: '삭제',
                        destructive: true,
                        disabled: deleteAnnouncement.isPending,
                        onSelect: () => void handleDelete(ann),
                      },
                    ]}
                    trigger={({ onToggle, 'aria-expanded': expanded, 'aria-haspopup': haspopup }) => (
                      <button
                        type="button"
                        aria-label={`"${ann.title}" 더보기`}
                        aria-expanded={expanded}
                        aria-haspopup={haspopup}
                        onClick={onToggle}
                        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
                      >
                        <Ellipsis size={18} aria-hidden="true" />
                      </button>
                    )}
                  />
                </div>
              )
            : undefined
        }
      />
      </div>
      {ConfirmModal}
    </div>
  );
}
