'use client';

import { X } from 'lucide-react';
import { useId, useRef } from 'react';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { optimizedCssUrl } from '@/lib/assets';
import type { TeamCoverEditorModel } from './teams.types';

/** 시트 미리보기 폭 — 시트 안 한 칸이라 배너 원본(600)보다 작게 받는다. */
const COVER_PREVIEW_WIDTH = 480;

/**
 * 팀 상세 헤더 왼쪽 위의 "상단 이미지" 알약 버튼 — 팀장·매니저에게만 보인다.
 * 눈에 보이는 높이는 32px 이고, 눌리는 영역은 CSS(::after)로 44px 를 채운다.
 */
export function TeamCoverPill({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="tm-team-cover-pill" aria-label="상단 이미지 변경" onClick={onClick}>
      상단 이미지
    </button>
  );
}

/** 팀을 막 만든 팀장에게 한 줄 — 상단 이미지가 아직 없을 때만, ×로 닫는다. */
export function TeamCoverNudge({ onOpen, onDismiss }: { onOpen: () => void; onDismiss: () => void }) {
  return (
    <div className="tm-team-cover-nudge tm-on-tint">
      <span className="tm-team-cover-nudge-text">팀의 첫인상을 사진으로 채워요</span>
      <button type="button" className="tm-team-cover-nudge-action" onClick={onOpen}>
        올리기
      </button>
      <button type="button" className="tm-team-cover-nudge-close" aria-label="안내 닫기" onClick={onDismiss}>
        <X size={14} strokeWidth={2.4} aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * 상단 이미지 시트 — 올리기·바꾸기·기본(로고 배경)으로 되돌리기. 저장은 올리는 즉시 한다.
 * 헤더 안이 아니라 화면 맨 바깥에 그린다(헤더 안에 두면 쌓임 맥락에 갇힌다 — .tm-team-profile-corner 주석).
 */
export function TeamCoverSheet({ open, editor, onClose, pendingLabel = '저장하는 중…' }: { open: boolean; editor: TeamCoverEditorModel; onClose: () => void; /** 수정 화면은 올리기만 하고 저장은 따로 한다. */ pendingLabel?: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const { coverImageUrl, pending, error } = editor;

  const pick = async (file: File | undefined) => {
    if (!file) return;
    const saved = await editor.onUpload(file);
    if (inputRef.current) inputRef.current.value = '';
    if (saved) onClose();
  };
  const remove = async () => {
    if (await editor.onRemove()) onClose();
  };

  return (
    <BottomSheet open={open} title="상단 이미지" onClose={onClose} pending={pending}>
      <p className="tm-text-caption tm-team-cover-sheet-desc">팀 상세 위쪽에 보이는 대표 이미지예요. 없으면 팀 로고가 흐리게 깔려요.</p>
      <div
        className="tm-team-cover-sheet-preview"
        aria-hidden="true"
        style={coverImageUrl ? { backgroundImage: optimizedCssUrl(coverImageUrl, COVER_PREVIEW_WIDTH) } : undefined}
      >
        {coverImageUrl ? null : <span className="tm-text-caption">아직 상단 이미지가 없어요</span>}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        hidden
        aria-label="상단 이미지 파일 선택"
        onChange={(event) => void pick(event.target.files?.[0])}
      />
      <button
        type="button"
        className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block"
        disabled={pending}
        onClick={() => inputRef.current?.click()}
      >
        {pending ? pendingLabel : coverImageUrl ? '다른 사진 고르기' : '사진 올리기'}
      </button>
      {coverImageUrl ? (
        <button type="button" className="tm-btn tm-btn-lg tm-btn-ghost tm-btn-block" disabled={pending} onClick={() => void remove()}>
          기본(로고 배경)으로 되돌리기
        </button>
      ) : null}
      <p className="tm-text-caption tm-team-cover-sheet-hint">JPG, PNG, WebP</p>
      {error ? (
        <p id={errorId} className="tm-text-caption tm-team-cover-sheet-error" role="alert">
          {error}
        </p>
      ) : null}
    </BottomSheet>
  );
}
