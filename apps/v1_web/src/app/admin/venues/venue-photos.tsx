'use client';

import { ImagePlus } from 'lucide-react';
import { useRef } from 'react';
import { useV1UploadImages } from '@/hooks/use-v1-api';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { publicAssetPath } from '@/lib/assets';

const MAX_PHOTOS = 10;

/** 구장 사진. 올리면 주소만 폼에 담고, 저장 버튼을 눌러야 구장에 반영된다. */
export function VenuePhotos({ urls, onChange, onError }: { urls: string[]; onChange: (urls: string[]) => void; onError: (message: string) => void }) {
  const upload = useV1UploadImages();
  const input = useRef<HTMLInputElement>(null);

  async function add(files: File[]) {
    try {
      const result = await upload.mutateAsync(files.slice(0, MAX_PHOTOS - urls.length));
      onChange([...urls, ...result.urls]);
    } catch (error) {
      onError(extractOperatorErrorMessage(error, '사진을 올리지 못했어요.'));
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <span className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">사진 ({urls.length}/{MAX_PHOTOS}) · 첫 장이 목록에 보여요</span>
      <div className="flex flex-wrap gap-2">
        {urls.map((url, index) => (
          <figure key={url} className="relative m-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={publicAssetPath(url)} alt={`구장 사진 ${index + 1}`} className="h-24 w-24 rounded-xl object-cover" />
            <button type="button" aria-label={`구장 사진 ${index + 1} 빼기`} className="absolute right-0 top-0 grid h-11 w-11 place-items-center rounded-full text-white [text-shadow:0_0_4px_rgb(0_0_0/0.8)]" onClick={() => onChange(urls.filter((u) => u !== url))}>✕</button>
          </figure>
        ))}
        {urls.length < MAX_PHOTOS ? (
          <button type="button" className="flex h-24 w-24 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-[var(--list-row-border)] text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)]" disabled={upload.isPending} onClick={() => input.current?.click()}>
            <ImagePlus size={18} aria-hidden="true" />
            {upload.isPending ? '올리는 중…' : '사진 추가'}
          </button>
        ) : null}
      </div>
      <input
        ref={input}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp"
        aria-label="구장 사진 파일"
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = '';
          if (files.length) void add(files);
        }}
      />
    </div>
  );
}
