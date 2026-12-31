'use client';

import type { FormEvent } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { Pencil, Trash2, X } from 'lucide-react';
import {
  AdminButton,
  AdminDataTable,
  AdminEmpty,
  AdminFilterBar,
  AdminSelect,
  AdminStatusPill,
  AdminToasts,
  useAdminToast,
} from '@/components/admin';
import { AdminContentPreview } from '@/components/admin/admin-content-preview';
import { RichTextEditor } from '@/components/content/rich-text-editor';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useUnsavedChangesGuard } from '@/components/v1-ui/use-unsaved-changes-guard';
import {
  useV1AdminNotices,
  useV1CreateAdminNotice,
  useV1DeleteAdminNotice,
  useV1UpdateAdminNotice,
} from '@/hooks/admin/use-v1-admin-console';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useTemporaryContentAssets } from '@/hooks/use-temporary-content-assets';
import { useAdminListQuery } from '@/hooks/use-admin-list-query';
import { formatAdminDateTimeShort } from '@/lib/date-utils';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { EMPTY_RICH_CONTENT, isRichContentEmpty, resolveRichContent, richContentPlainText } from '@/lib/rich-content';
import type {
  AdminListFilters,
  V1AdminNoticeAudience,
  V1AdminNoticeCategory,
  V1AdminNoticeCreatePayload,
  V1AdminNoticeRow,
  V1AdminNoticeStatus,
} from '@/types/api';
import { noticeSummary } from './notice-summary';

const STATUS_OPTIONS = [
  { value: '', label: '전체' },
  { value: 'published', label: '발행' },
  { value: 'draft', label: '초안' },
  { value: 'archived', label: '보관' },
];

const CATEGORY_OPTIONS: Array<{ value: V1AdminNoticeCategory; label: string }> = [
  { value: '안내', label: '안내' },
  { value: '업데이트', label: '업데이트' },
];

const AUDIENCE_OPTIONS: Array<{ value: V1AdminNoticeAudience; label: string }> = [
  { value: 'public', label: '전체 공개' },
  { value: 'users', label: '회원' },
  { value: 'admins', label: '관리자' },
];

const CREATE_STATUS_OPTIONS: Array<{ value: Extract<V1AdminNoticeStatus, 'draft' | 'published'>; label: string }> = [
  { value: 'published', label: '바로 발행' },
  { value: 'draft', label: '초안 저장' },
];

const statusLabel: Record<V1AdminNoticeStatus, string> = {
  published: '발행',
  draft: '초안',
  archived: '보관',
};

const audienceLabel: Record<V1AdminNoticeAudience, string> = {
  public: '전체 공개',
  users: '회원',
  admins: '관리자',
};

// '미발행' 은 이 화면 전용 폴백 문구라(공용 함수의 '—' 와 다름) 한 줄 래퍼로 보존한다.
const formatPublishedAt = (value: string | null | undefined) =>
  value ? formatAdminDateTimeShort(value) : '미발행';

function normalizeDocForDirty(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeDocForDirty);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v === null || v === undefined) continue;
      if (k === 'attrs' && v && typeof v === 'object') {
        const cleaned = normalizeDocForDirty(v) as Record<string, unknown>;
        if (Object.keys(cleaned).length > 0) out[k] = cleaned;
        continue;
      }
      out[k] = normalizeDocForDirty(v);
    }
    return out;
  }
  return value;
}

const PAGE_SIZE = 20;

/**
 * 공지사항 본문. /admin/notices 전용 페이지였다가 콘텐츠 허브(/admin/content)의
 * 탭 본문으로 이식됐다(A안, 2026-08-25) — 페이지 헤더는 허브 소유.
 */
export function NoticesView() {
  // 검색 debounce·상태 필터·page 리셋은 공용 훅이 담당 (M1 표준) — 이 페이지가
  // 손으로 재구현하던 바로 그 로직이다(훅 자체 주석이 경고하는 5벌 복제).
  const {
    search,
    setSearch,
    activeStatus,
    setActiveStatus,
    page,
    setPage,
    resetToFirstPage,
    filters: listFilters,
    buildPagination,
  } = useAdminListQuery({ pageSize: PAGE_SIZE });
  // audience 는 훅 범위 밖의 추가 필터 — 훅과 같은 이유로 바뀌면 첫 페이지로.
  const [activeAudience, setActiveAudience] = useState('');
  useEffect(() => {
    resetToFirstPage();
  }, [activeAudience, resetToFirstPage]);

  const [title, setTitle] = useState('');
  const [content, setContent] = useState(EMPTY_RICH_CONTENT);
  const [audience, setAudience] = useState<V1AdminNoticeAudience>('public');
  const [category, setCategory] = useState<V1AdminNoticeCategory>('안내');
  const [createStatus, setCreateStatus] = useState<Extract<V1AdminNoticeStatus, 'draft' | 'published'>>('published');
  const [editingNotice, setEditingNotice] = useState<V1AdminNoticeRow | null>(null);

  const { toasts, showToast } = useAdminToast();
  const canWrite = useAdminCanWrite();

  const filters: AdminListFilters = {
    ...listFilters,
    ...(activeAudience ? { audience: activeAudience } : {}),
  };

  const { data: firstPage, isPending, isFetching, isError, error, refetch } =
    useV1AdminNotices(filters);
  const createNotice = useV1CreateAdminNotice();
  const updateNotice = useV1UpdateAdminNotice();
  const deleteNotice = useV1DeleteAdminNotice();
  const { confirm: confirmDelete, ConfirmModal: DeleteConfirmModal } = useConfirm();
  const contentAssets = useTemporaryContentAssets();
  const isSaving = createNotice.isPending || updateNotice.isPending;
  const isMutating = isSaving || deleteNotice.isPending;

  const isDirty = useMemo(() => {
    const baseTitle = editingNotice ? editingNotice.title : '';
    const baseContent = editingNotice
      ? resolveRichContent(editingNotice.content, editingNotice.body)
      : EMPTY_RICH_CONTENT;
    const baseAudience: V1AdminNoticeAudience = editingNotice ? editingNotice.audience : 'public';
    const baseCategory: V1AdminNoticeCategory = editingNotice ? editingNotice.category : '안내';
    const baseStatus: Extract<V1AdminNoticeStatus, 'draft' | 'published'> = editingNotice
      ? editingNotice.status === 'published'
        ? 'published'
        : 'draft'
      : 'published';

    return (
      title !== baseTitle ||
      audience !== baseAudience ||
      category !== baseCategory ||
      createStatus !== baseStatus ||
      JSON.stringify(normalizeDocForDirty(content)) !== JSON.stringify(normalizeDocForDirty(baseContent))
    );
  }, [editingNotice, title, audience, category, createStatus, content]);

  const { UnsavedChangesModal, confirmLeave } = useUnsavedChangesGuard(isDirty);

  useEffect(() => {
    if (!contentAssets.cleanupError) return;
    showToast(contentAssets.cleanupError, 'error');
    contentAssets.clearCleanupError();
  }, [contentAssets.cleanupError]);


  const rows = firstPage?.items ?? [];
  const pageInfo = firstPage?.pageInfo;
  const statusOptions = STATUS_OPTIONS.map((option) => ({
    ...option,
    count: option.value ? firstPage?.summary.byStatus[option.value] : firstPage?.summary.total,
  }));

  function clearForm() {
    setTitle('');
    setContent(EMPTY_RICH_CONTENT);
    setAudience('public');
    setCategory('안내');
    setCreateStatus('published');
    setEditingNotice(null);
  }

  async function cancelForm() {
    if (isDirty && !(await confirmLeave())) return;
    await contentAssets.discard();
    clearForm();
  }

  async function startEdit(row: V1AdminNoticeRow) {
    if (editingNotice?.noticeId === row.noticeId) return;
    if (isDirty && !(await confirmLeave())) return;
    void contentAssets.discard();
    setEditingNotice(row);
    setTitle(row.title);
    setContent(resolveRichContent(row.content, row.body));
    setAudience(row.audience);
    setCategory(row.category);
    setCreateStatus(row.status === 'published' ? 'published' : 'draft');
  }

  async function removeNotice(row: V1AdminNoticeRow) {
    const confirmed = await confirmDelete({
      title: '공지를 삭제할까요?',
      message: `“${row.title}” 공지를 삭제해요. 삭제한 공지는 되살릴 수 없어요.`,
      confirmLabel: '삭제',
      tone: 'danger',
    });
    if (!confirmed) return;

    deleteNotice.mutate(row.noticeId, {
      onSuccess: () => {
        if (editingNotice?.noticeId === row.noticeId) {
          void contentAssets.discard();
          clearForm();
        }
        setPage(1);
        showToast('공지를 삭제했어요.', 'success');
      },
      onError: (err) => {
        showToast(extractOperatorErrorMessage(err, '공지 삭제에 실패했어요.'), 'error');
      },
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const payload: V1AdminNoticeCreatePayload = {
      audience,
      category,
      title: title.trim(),
      content,
      status: createStatus,
    };

    if (!payload.title || isRichContentEmpty(content)) {
      showToast('제목과 본문을 입력해 주세요.', 'error');
      return;
    }

    if (editingNotice) {
      updateNotice.mutate({ noticeId: editingNotice.noticeId, body: payload }, {
        onSuccess: () => {
          void contentAssets.commit(content);
          clearForm();
          setPage(1);
          showToast(payload.status === 'published' ? '공지를 수정하고 발행 상태로 저장했어요.' : '공지 수정사항을 초안으로 저장했어요.', 'success');
        },
        onError: (err) => {
          showToast(extractOperatorErrorMessage(err, '공지 수정에 실패했어요.'), 'error');
        },
      });
      return;
    }

    createNotice.mutate(payload, {
      onSuccess: () => {
        void contentAssets.commit(content);
        clearForm();
        setPage(1);
        showToast(payload.status === 'published' ? '공지를 발행했어요.' : '공지 초안을 저장했어요.', 'success');
      },
      onError: (err) => {
        showToast(extractOperatorErrorMessage(err, '공지 저장에 실패했어요.'), 'error');
      },
    });
  }

  const audienceCounts = firstPage?.summary.byAudience;
  const audienceTotal = audienceCounts
    ? Object.values(audienceCounts).reduce((sum, count) => sum + count, 0)
    : undefined;
  const audienceOptions = [
    { value: '', label: '전체 대상' },
    ...AUDIENCE_OPTIONS,
  ].map((option) => ({
    ...option,
    count: option.value ? audienceCounts?.[option.value] : audienceTotal,
  }));

  const errorMessage = isError ? extractOperatorErrorMessage(error, '공지 목록을 불러오지 못했어요.') : undefined;

  return (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 xl:grid-cols-[minmax(0,1fr)_480px]">
        <section className="flex flex-col gap-4 min-w-0" aria-label="공지 목록">
          <AdminFilterBar
            searchLabel="공지 검색"
            searchPlaceholder="제목·본문 검색"
            searchValue={search}
            onSearchChange={setSearch}
            statusOptions={statusOptions}
            activeStatus={activeStatus}
            onStatusChange={setActiveStatus}
            rightSlot={
              <AdminSelect
                hideLabel
                ariaLabel="공지 대상 필터"
                value={activeAudience}
                onChange={setActiveAudience}
                options={audienceOptions.map((option) => ({
                  value: option.value,
                  label: `${option.label} ${typeof option.count === 'number' ? option.count.toLocaleString('ko-KR') : '—'}`,
                }))}
              />
            }
          />

          <AdminDataTable<V1AdminNoticeRow>
            rows={rows}
            keyExtractor={(row) => row.noticeId}
            loading={isPending && rows.length === 0}
            error={errorMessage}
            onRetry={() => void refetch()}
            empty={<AdminEmpty title="공지사항이 없어요" description="조건에 맞는 공지가 없어요." />}
            skeletonRows={8}
            pagination={buildPagination(pageInfo, isFetching)}
            fitContainer
            stickyActions={false}
            renderMobileCard={(row) => (
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <AdminStatusPill status={row.status} label={statusLabel[row.status]} />
                    <span className="truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                      {audienceLabel[row.audience]} · {row.category}
                    </span>
                  </div>
                  <span className="shrink-0 text-[length:var(--font-size-micro)] tabular-nums text-[var(--text-muted)]">
                    {formatPublishedAt(row.publishedAt)}
                  </span>
                </div>
                <p className="truncate text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">
                  {row.title}
                </p>
                <p className="truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                  {noticeSummary(row.body, row.content)}
                </p>
              </div>
            )}
            renderActions={(row) => (
              <div className="flex items-center justify-end gap-1.5">
                <AdminButton
                  variant="secondary"
                  size="sm"
                  icon={<Pencil size={13} aria-hidden="true" />}
                  onClick={() => void startEdit(row)}
                  disabled={!canWrite || isMutating}
                >
                  수정
                </AdminButton>
                <AdminButton
                  variant="ghost"
                  size="sm"
                  icon={<Trash2 size={13} aria-hidden="true" />}
                  onClick={() => void removeNotice(row)}
                  disabled={!canWrite || isMutating}
                  aria-label={`${row.title} 삭제`}
                >
                  삭제
                </AdminButton>
              </div>
            )}
            tableMaxWidth="max-w-none"
            rowTone={(row) => (row.status === 'archived' ? 'warning' : undefined)}
            columns={[
              {
                key: 'publishedAt',
                header: '게시',
                width: 'w-[132px]',
                render: (row) => (
                  <span className="whitespace-nowrap text-[var(--text-muted)]">
                    {formatPublishedAt(row.publishedAt)}
                  </span>
                ),
              },
              {
                key: 'status',
                header: '상태',
                width: 'w-[96px]',
                render: (row) => (
                  <AdminStatusPill status={row.status} label={statusLabel[row.status]} />
                ),
              },
              {
                key: 'title',
                header: '제목',
                render: (row) => (
                  <div className="min-w-0">
                    <span className="block truncate font-medium text-[var(--text-strong)]" title={row.title}>
                      {row.title}
                    </span>
                    <span className="block truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                      {noticeSummary(row.body, row.content)}
                    </span>
                  </div>
                ),
              },
              {
                key: 'audience',
                header: '대상',
                width: 'w-[104px]',
                render: (row) => (
                  <span className="text-[var(--text-muted)]">{audienceLabel[row.audience]}</span>
                ),
              },
              {
                key: 'category',
                header: '분류',
                width: 'w-[104px]',
                render: (row) => (
                  <span className="block truncate text-[var(--text-muted)]">{row.category}</span>
                ),
              },
            ]}
          />
        </section>

        <section className="rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-5 h-fit xl:sticky xl:top-6" aria-label={editingNotice ? '공지 수정' : '공지 작성'}>
          <div className="mb-4">
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">{editingNotice ? '공지 수정' : '공지 작성'}</h2>
              {editingNotice ? (
                <AdminButton
                  variant="ghost"
                  size="sm"
                  icon={<X size={14} aria-hidden="true" />}
                  onClick={() => void cancelForm()}
                  disabled={isSaving}
                >
                  취소
                </AdminButton>
              ) : null}
            </div>
            {editingNotice ? (
              <p className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">선택한 공지의 내용과 발행 상태를 수정해요.</p>
            ) : null}
          </div>

          <form className="flex flex-col gap-3" onSubmit={handleSubmit}>
            <label className="flex flex-col gap-2">
              <span className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]">제목</span>
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={120}
                disabled={!canWrite || isSaving}
                className="h-[44px] rounded-xl bg-[var(--surface-soft)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] focus:bg-[var(--card-surface)] focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-50"
                placeholder="공지 제목"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <AdminSelect
                fullWidth
                label="대상"
                value={audience}
                onChange={(val) => setAudience(val as V1AdminNoticeAudience)}
                disabled={!canWrite || isSaving}
                options={AUDIENCE_OPTIONS}
              />

              <AdminSelect
                fullWidth
                label="상태"
                value={createStatus}
                onChange={(val) => setCreateStatus(val as Extract<V1AdminNoticeStatus, 'draft' | 'published'>)}
                disabled={!canWrite || isSaving}
                options={CREATE_STATUS_OPTIONS}
              />

              <AdminSelect
                fullWidth
                label="분류"
                value={category}
                onChange={(val) => setCategory(val as V1AdminNoticeCategory)}
                disabled={!canWrite || isSaving}
                options={CATEGORY_OPTIONS}
              />
            </div>


            <RichTextEditor
              value={content}
              onChange={(document) => {
                setContent(document);
              }}
              onUploadImage={contentAssets.uploadImage}
              disabled={!canWrite || isSaving}
            />

            {!canWrite ? (
              <p className="rounded-xl border border-[var(--list-row-border)] px-3 py-2 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                지원 역할은 공지를 조회할 수 있지만 작성할 수 없어요.
              </p>
            ) : null}

            <AdminButton
              type="submit"
              variant="primary"
              disabled={!canWrite || isSaving}
              className="mt-1 w-full"
            >
              {isSaving ? '저장 중...' : editingNotice ? '수정 저장' : '공지 저장'}
            </AdminButton>
          </form>
        </section>
      </div>

      <AdminContentPreview
        payload={{
          kind: 'notice',
          title,
          category,
          content,
          body: richContentPlainText(content),
        }}
      />

      <AdminToasts toasts={toasts} />
      {DeleteConfirmModal}
      {UnsavedChangesModal}
    </>
  );
}
