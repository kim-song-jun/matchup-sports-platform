'use client';

import { PlacePicker } from '@/components/v1-ui/place-picker';
import { SCHEDULE_PLACE_NAME_MAX_LENGTH, type PlaceValue } from '@/lib/place';

/** 장소 검색 칸만 치고 고르지 않은 채 저장하면 그 글이 조용히 버려진다 — 그때 보이는 오류. */
export const PLACE_PENDING_MESSAGE = '검색 결과에서 고르거나 「이름만 직접 입력」을 눌러 주세요.';

/** 비운 채 만들 때 한 번만 확인한다. */
export const BLANK_PLACE_CONFIRM = {
  title: '장소 없이 만들까요?',
  message: '‘장소 미정’으로 저장돼요.',
  confirmLabel: '미정으로 만들기',
  cancelLabel: '장소 넣기',
};

export function SchedulePlaceField({ value, onChange, onPendingTextChange, error }: {
  value: PlaceValue | null;
  onChange: (value: PlaceValue | null) => void;
  onPendingTextChange?: (text: string) => void;
  error?: string;
}) {
  return (
    <div>
      <PlacePicker label="장소" value={value} onChange={onChange} onPendingTextChange={onPendingTextChange} error={error} maxLength={SCHEDULE_PLACE_NAME_MAX_LENGTH} />
      {value ? null : <div className="tm-text-caption" style={{ marginTop: 'var(--spacing-2)' }}>비워 두면 ‘장소 미정’으로 저장돼요.</div>}
    </div>
  );
}
