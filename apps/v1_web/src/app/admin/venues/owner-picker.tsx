'use client';

import { useState } from 'react';
import { AdminButton } from '@/components/admin';
import { useV1AdminUsers } from '@/hooks/admin/use-v1-admin-moderation';

const INPUT = 'h-10 w-full rounded-lg border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-input)] md:text-[length:var(--font-size-label)] text-[var(--text-strong)]';

/** 구장주를 회원 검색으로 고른다. 운영자가 회원 ID 를 옮겨 적지 않는다. */
export function OwnerPicker({ value, connectedId, connectedName, onChange }: { value: string; connectedId: string | null; connectedName: string | null; onChange: (userId: string) => void }) {
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<{ id: string; label: string } | null>(null);
  const label = !value ? null : picked?.id === value ? picked.label : connectedId === value ? connectedName : value;

  return (
    <div className="flex flex-col gap-2">
      {label ? (
        <div className="flex flex-wrap items-center gap-2 text-[length:var(--font-size-label)] text-[var(--text-strong)]">
          <span>구장주: <b>{label}</b></span>
          <AdminButton size="sm" variant="subtle" onClick={() => onChange('')}>연결 끊기</AdminButton>
        </div>
      ) : (
        <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">연결된 구장주가 없어요.</p>
      )}
      <label className="flex flex-col gap-1.5 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
        회원 검색 (닉네임·이메일)
        <input className={INPUT} value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {query.trim().length >= 2 ? (
        <Results
          q={query.trim()}
          onPick={(user) => {
            setPicked(user);
            onChange(user.id);
            setQuery('');
          }}
        />
      ) : null}
    </div>
  );
}

function Results({ q, onPick }: { q: string; onPick: (user: { id: string; label: string }) => void }) {
  const users = useV1AdminUsers({ q, limit: 8 });
  if (users.isError) return <p className="text-[length:var(--font-size-caption)] text-[var(--red700)]">회원을 찾지 못했어요. 잠시 후 다시 시도해 주세요.</p>;
  if (!users.data) return <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">찾는 중…</p>;
  if (!users.data.items.length) return <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">일치하는 회원이 없어요.</p>;
  return (
    <ul className="flex flex-col divide-y divide-[var(--list-row-border)] rounded-lg border border-[var(--list-row-border)]">
      {users.data.items.map((user) => {
        const label = [user.nickname ?? user.displayName ?? '이름 없음', user.email].filter(Boolean).join(' · ');
        return (
          <li key={user.userId} className="flex items-center justify-between gap-2 px-3 py-2 text-[length:var(--font-size-label)]">
            <span className="min-w-0 truncate">{label}</span>
            <AdminButton size="sm" variant="accent" onClick={() => onPick({ id: user.userId, label })}>선택</AdminButton>
          </li>
        );
      })}
    </ul>
  );
}
