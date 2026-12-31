'use client';

import { useState } from 'react';
import { AdminButton, AdminEmpty } from '@/components/admin';
import { lengthLabel, won } from '@/components/rentals/rental-format';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useCreateCourt, useDeleteCourt, useUpdateCourt } from '@/hooks/use-v1-rental';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import type { RentalBookingMode, RentalCourt, RentalCourtInput, RentalVenue } from '@/types/rental';

const INPUT =
  'h-9 w-full rounded-lg border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-input)] md:text-[length:var(--font-size-label)] text-[var(--text-strong)]';
const CARD = 'rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)]';

interface CourtDraft {
  name: string;
  sizeLabel: string;
  format: RentalCourtInput['format'];
  indoor: boolean;
  floor: RentalCourtInput['floor'];
  slotMinutes: string;
  priceWon: string;
  bookingMode: RentalBookingMode;
  discountEnabled: boolean;
}

function defaultDraft(count: number): CourtDraft {
  const letter = String.fromCharCode(65 + Math.min(count, 25));
  return {
    name: `${letter}코트`,
    sizeLabel: '',
    format: '5vs5',
    indoor: false,
    floor: 'artificial_turf',
    slotMinutes: '120',
    priceWon: '100000',
    bookingMode: 'approval',
    discountEnabled: true,
  };
}

function draftFromCourt(court: RentalCourt): CourtDraft {
  return {
    name: court.name,
    sizeLabel: court.sizeLabel,
    format: court.format,
    indoor: court.indoor,
    floor: court.floor,
    slotMinutes: String(court.slotMinutes),
    priceWon: String(court.priceWon),
    bookingMode: court.bookingMode,
    discountEnabled: court.discountEnabled,
  };
}

function validateAndBuildPayload(draft: CourtDraft): { ok: true; body: RentalCourtInput } | { ok: false; message: string } {
  const name = draft.name.trim();
  const sizeLabel = draft.sizeLabel.trim();
  if (!name) return { ok: false, message: '코트 이름을 입력해 주세요.' };
  if (name.length > 30) return { ok: false, message: '코트 이름은 30자 이내로 입력해 주세요.' };
  if (!sizeLabel) return { ok: false, message: '코트 크기를 입력해 주세요. (예: 40×20m)' };
  if (sizeLabel.length > 30) return { ok: false, message: '코트 크기는 30자 이내로 입력해 주세요.' };

  const slotMinutes = Number(draft.slotMinutes);
  if (!Number.isInteger(slotMinutes) || slotMinutes < 30 || slotMinutes > 480) {
    return { ok: false, message: '이용 시간은 30분 이상 480분 이하 정수로 입력해 주세요.' };
  }

  const priceWon = Number(draft.priceWon);
  if (draft.priceWon.trim() === '' || !Number.isInteger(priceWon) || priceWon < 0 || priceWon > 10_000_000) {
    return { ok: false, message: '1회 대관료는 0원 이상 10,000,000원 이하로 입력해 주세요.' };
  }

  return {
    ok: true,
    body: {
      name,
      sizeLabel,
      format: draft.format,
      indoor: draft.indoor,
      floor: draft.floor,
      slotMinutes,
      priceWon,
      bookingMode: draft.bookingMode,
      discountEnabled: draft.discountEnabled,
    },
  };
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
      {label}
      {children}
      {hint ? <span className="font-normal text-[var(--text-caption)]">{hint}</span> : null}
    </label>
  );
}

function CourtEditorForm({
  draft,
  onChange,
  onSubmit,
  onCancel,
  submitLabel,
  pending,
  error,
  showSlotHint,
}: {
  draft: CourtDraft;
  onChange: (patch: Partial<CourtDraft>) => void;
  onSubmit: () => void;
  onCancel: () => void;
  submitLabel: string;
  pending: boolean;
  error: string | null;
  showSlotHint?: boolean;
}) {
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="코트 이름">
          <input
            className={INPUT}
            maxLength={30}
            value={draft.name}
            onChange={(e) => onChange({ name: e.target.value })}
            disabled={pending}
          />
        </Field>
        <Field label="크기">
          <input
            className={INPUT}
            maxLength={30}
            placeholder="40×20m"
            value={draft.sizeLabel}
            onChange={(e) => onChange({ sizeLabel: e.target.value })}
            disabled={pending}
          />
        </Field>
        <Field label="인원">
          <select
            className={INPUT}
            value={draft.format}
            onChange={(e) => onChange({ format: e.target.value as RentalCourtInput['format'] })}
            disabled={pending}
          >
            <option value="5vs5">5vs5</option>
            <option value="6vs6">6vs6</option>
          </select>
        </Field>
        <Field label="바닥">
          <select
            className={INPUT}
            value={draft.floor}
            onChange={(e) => onChange({ floor: e.target.value as RentalCourtInput['floor'] })}
            disabled={pending}
          >
            <option value="artificial_turf">인조잔디</option>
            <option value="urethane">우레탄</option>
          </select>
        </Field>
        <Field
          label="이용 시간(분)"
          hint={showSlotHint ? '진행 중인 예약이 있으면 이용 시간을 바꿀 수 없어요.' : '30~480분'}
        >
          <input
            className={INPUT}
            inputMode="numeric"
            value={draft.slotMinutes}
            onChange={(e) => onChange({ slotMinutes: e.target.value.replace(/\D/g, '') })}
            disabled={pending}
          />
        </Field>
        <Field label="기본 1회 대관료(원)">
          <input
            className={INPUT}
            inputMode="numeric"
            value={draft.priceWon}
            onChange={(e) => onChange({ priceWon: e.target.value.replace(/\D/g, '') })}
            disabled={pending}
          />
        </Field>
        <Field label="예약 방식">
          <select
            className={INPUT}
            value={draft.bookingMode}
            onChange={(e) => onChange({ bookingMode: e.target.value as RentalBookingMode })}
            disabled={pending}
          >
            <option value="approval">구장 확인 후 확정</option>
            <option value="instant">바로 예약</option>
          </select>
        </Field>
        <div className="flex flex-wrap items-center gap-4 pt-5 text-[length:var(--font-size-label)] text-[var(--text-strong)]">
          <label className="inline-flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={draft.indoor}
              onChange={(e) => onChange({ indoor: e.target.checked })}
              disabled={pending}
            />
            실내
          </label>
          <label className="inline-flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={draft.discountEnabled}
              onChange={(e) => onChange({ discountEnabled: e.target.checked })}
              disabled={pending}
            />
            임박 할인 적용
          </label>
        </div>
      </div>

      {error ? (
        <p role="alert" className="text-[length:var(--font-size-caption)] text-[var(--red700)]">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <AdminButton size="sm" variant="primary" disabled={pending} onClick={onSubmit}>
          {submitLabel}
        </AdminButton>
        <AdminButton size="sm" variant="ghost" disabled={pending} onClick={onCancel}>
          취소
        </AdminButton>
      </div>
    </div>
  );
}

export function VenueCourtsPanel({
  venue,
  onToast,
  onSelectCourtTimes,
}: {
  venue: RentalVenue;
  onToast: (message: string, variant?: 'success' | 'error') => void;
  onSelectCourtTimes: (courtId: string) => void;
}) {
  const canWrite = useAdminCanWrite();
  const createCourt = useCreateCourt();
  const updateCourt = useUpdateCourt();
  const deleteCourt = useDeleteCourt();
  const { confirm, ConfirmModal } = useConfirm();

  const [creating, setCreating] = useState(false);
  const [createDraft, setCreateDraft] = useState<CourtDraft>(() => defaultDraft(venue.courts.length));
  const [createError, setCreateError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<CourtDraft | null>(null);
  const [editError, setEditError] = useState<string | null>(null);

  const pending = createCourt.isPending || updateCourt.isPending || deleteCourt.isPending;

  function openCreate() {
    setEditingId(null);
    setEditDraft(null);
    setEditError(null);
    setCreateDraft(defaultDraft(venue.courts.length));
    setCreateError(null);
    setCreating(true);
  }

  function openEdit(court: RentalCourt) {
    setCreating(false);
    setCreateError(null);
    setEditingId(court.id);
    setEditDraft(draftFromCourt(court));
    setEditError(null);
  }

  async function submitCreate() {
    const parsed = validateAndBuildPayload(createDraft);
    if (!parsed.ok) {
      setCreateError(parsed.message);
      return;
    }
    setCreateError(null);
    try {
      await createCourt.mutateAsync({ venueId: venue.id, body: parsed.body });
      setCreating(false);
      onToast(`${parsed.body.name}을(를) 추가했어요.`);
    } catch (error) {
      const msg = extractOperatorErrorMessage(error, '코트를 추가하지 못했어요.');
      setCreateError(msg);
      onToast(msg, 'error');
    }
  }

  async function submitEdit(courtId: string) {
    if (!editDraft) return;
    const parsed = validateAndBuildPayload(editDraft);
    if (!parsed.ok) {
      setEditError(parsed.message);
      return;
    }
    setEditError(null);
    try {
      await updateCourt.mutateAsync({ id: courtId, body: parsed.body });
      setEditingId(null);
      setEditDraft(null);
      onToast(`${parsed.body.name} 정보를 저장했어요.`);
    } catch (error) {
      const msg = extractOperatorErrorMessage(error, '코트를 수정하지 못했어요.');
      setEditError(msg);
      onToast(msg, 'error');
    }
  }

  async function handleDelete(court: RentalCourt) {
    const ok = await confirm({
      title: '코트를 지울까요?',
      message: `${court.name}과(와) 연결된 여는 시간 ${court.openTimes.length}건이 함께 사라져요. 진행 중인 예약이 있으면 지울 수 없어요.`,
      confirmLabel: '지우기',
      cancelLabel: '취소',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await deleteCourt.mutateAsync(court.id);
      if (editingId === court.id) {
        setEditingId(null);
        setEditDraft(null);
      }
      onToast(`${court.name}을(를) 지웠어요.`);
    } catch (error) {
      onToast(extractOperatorErrorMessage(error, '코트를 지우지 못했어요.'), 'error');
    }
  }

  return (
    <div className="max-w-5xl space-y-3">
      <section className={CARD} aria-label="등록된 코트">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3.5 md:px-5">
          <div>
            <h2 className="text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">
              등록된 코트 ({venue.courts.length}개)
            </h2>
            <p className="mt-0.5 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
              코트 규격, 이용 시간, 기본 1회 대관료, 예약 방식을 관리해요.
            </p>
          </div>
          {canWrite ? (
            <AdminButton size="sm" variant="primary" disabled={pending || creating} onClick={openCreate}>
              코트 추가
            </AdminButton>
          ) : (
            <span className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
              조회만 가능한 계정이에요.
            </span>
          )}
        </div>

        {venue.courts.length === 0 && !creating ? (
          <AdminEmpty
            title="등록된 코트가 없어요"
            description="코트를 추가해야 구장을 공개하고 대관을 받을 수 있어요."
            action={
              canWrite ? (
                <AdminButton size="sm" variant="primary" onClick={openCreate}>
                  첫 코트 추가
                </AdminButton>
              ) : undefined
            }
          />
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {venue.courts.map((court) => {
              const isEditing = canWrite && editingId === court.id && editDraft !== null;
              return (
                <li key={court.id} className="px-4 py-3.5 md:px-5">
                  {isEditing ? (
                    <div role="region" aria-label={`${court.name} 수정`}>
                      <p className="mb-3 text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)]">
                        {court.name} 수정
                      </p>
                      <CourtEditorForm
                        draft={editDraft}
                        onChange={(patch) => setEditDraft((prev) => (prev ? { ...prev, ...patch } : prev))}
                        onSubmit={() => void submitEdit(court.id)}
                        onCancel={() => {
                          setEditingId(null);
                          setEditDraft(null);
                          setEditError(null);
                        }}
                        submitLabel="코트 저장"
                        pending={pending}
                        error={editError}
                        showSlotHint
                      />
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-baseline gap-2">
                          <span className="text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">
                            {court.name}
                          </span>
                          <span className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                            {court.sizeLabel || '크기 미입력'}
                          </span>
                        </div>
                        <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                          {court.format} · {court.indoor ? '실내' : '실외'} ·{' '}
                          {court.floor === 'artificial_turf' ? '인조잔디' : '우레탄'} ·{' '}
                          {lengthLabel(court.slotMinutes)} ·{' '}
                          <span className="font-semibold tabular-nums text-[var(--text-strong)]">
                            {won(court.priceWon)}
                          </span>{' '}
                          · {court.bookingMode === 'instant' ? '바로 예약' : '구장 확인 후 확정'} ·{' '}
                          {court.discountEnabled ? '임박 할인 적용' : '임박 할인 미적용'} · 여는 시간{' '}
                          <span className="tabular-nums">{court.openTimes.length}건</span>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <AdminButton size="sm" variant="ghost" onClick={() => onSelectCourtTimes(court.id)}>
                          영업시간
                        </AdminButton>
                        {canWrite ? (
                          <>
                            <AdminButton size="sm" variant="secondary" disabled={pending} onClick={() => openEdit(court)}>
                              수정
                            </AdminButton>
                            <AdminButton
                              size="sm"
                              variant="ghost"
                              disabled={pending}
                              onClick={() => void handleDelete(court)}
                            >
                              삭제
                            </AdminButton>
                          </>
                        ) : null}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {creating && canWrite ? (
          <div role="region" className="border-t border-[var(--border)] px-4 py-4 md:px-5" aria-label="새 코트 추가">
            <p className="mb-3 text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)]">
              새 코트 추가
            </p>
            <CourtEditorForm
              draft={createDraft}
              onChange={(patch) => setCreateDraft((prev) => ({ ...prev, ...patch }))}
              onSubmit={() => void submitCreate()}
              onCancel={() => {
                setCreating(false);
                setCreateError(null);
              }}
              submitLabel="코트 등록"
              pending={pending}
              error={createError}
            />
          </div>
        ) : null}
      </section>
      {ConfirmModal}
    </div>
  );
}
