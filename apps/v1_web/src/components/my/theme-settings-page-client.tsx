'use client';

import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { ChevronLeftIcon } from '@/components/v1-ui/icons';
import { Card } from '@/components/v1-ui/primitives';
import { onRadioGroupKeyDown, rovingTabIndexes } from '@/components/v1-ui/roving-focus';
import { Check } from 'lucide-react';
import { useTheme } from '@/components/providers/theme-provider';
import type { ThemePreference } from '@/lib/theme';

const THEME_OPTIONS: { key: ThemePreference; label: string; sub: string }[] = [
  { key: 'light', label: '라이트', sub: '항상 밝은 화면으로 봐요' },
  { key: 'dark', label: '다크', sub: '항상 어두운 화면으로 봐요' },
  { key: 'system', label: '기기 설정', sub: '내 기기의 화면 모드를 따라가요' },
];

export function ThemeSettingsPageClient() {
  const { preference, setPreference, isSaving, saveError } = useTheme();
  const themeStops = rovingTabIndexes(THEME_OPTIONS.map((option) => ({ selected: preference === option.key })));

  return (
      <div className="tm-my-shell tm-content-enter">
        <div className="tm-my-settings-desktop">
          <div className="tm-desktop-page-head tm-show-desktop">
            <AppBackLink className="tm-desktop-back" fallbackHref={"/my/settings"}>
              <ChevronLeftIcon size={22} strokeWidth={2.5} />
            </AppBackLink>
            <h1 className="tm-text-heading">화면 테마</h1>
          </div>
          <section>
            <div className="tm-my-section-label">화면 밝기</div>
            {saveError ? (
              <Card pad={16} className="tm-auth-soft-card-warning" style={{ marginBottom: 8 }}>
                <div className="tm-text-label" style={{ color: 'var(--orange700)' }}>저장하지 못했어요</div>
                <div className="tm-text-caption" style={{ marginTop: 4 }}>잠시 후 다시 시도해 주세요. 이 화면에서는 그대로 적용돼요.</div>
              </Card>
            ) : null}
            <div className="tm-card" style={{ padding: 0 }} role="radiogroup" aria-label="화면 테마 선택" onKeyDown={onRadioGroupKeyDown}>
              {THEME_OPTIONS.map((option, index) => {
                const selected = preference === option.key;
                return (
                  <button
                    key={option.key}
                    className="tm-my-menu-row tm-pressable"
                    onClick={() => {
                      if (!isSaving) setPreference(option.key);
                    }}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    tabIndex={themeStops[index]}
                    // 저장 중엔 다른 옵션도 함께 막는다 — 선택된 행만 막으면 저장 대기 중에
                    // 다른 옵션을 눌러 PATCH 두 개가 동시에 날아갈 수 있고, 응답이 뒤바뀌어
                    // 도착하면 서버에 최종 저장되는 값이 마지막 클릭과 달라질 수 있다.
                    // `disabled` 는 쓰지 않는다 — 방향키로 고른 직후 포커스 중인 버튼이 비활성이 되면 포커스가 body 로 떨어진다.
                    aria-disabled={isSaving || undefined}
                    style={{
                      width: '100%',
                      border: 'none',
                      cursor: isSaving ? 'default' : 'pointer',
                      textAlign: 'left',
                      background: selected ? 'var(--tint-blue)' : 'none',
                      opacity: isSaving && !selected ? 0.6 : 1,
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="tm-text-body" style={{ color: selected ? 'var(--blue700)' : undefined }}>{option.label}</div>
                      <div className="tm-text-caption" style={{ marginTop: 3 }}>{option.sub}</div>
                    </div>
                    {/* 컬러만으로 선택 상태를 전달하지 않도록 체크 아이콘 + 배경색을 함께 사용 */}
                    {selected ? <Check size={18} strokeWidth={2.5} color="var(--blue500)" aria-hidden="true" /> : null}
                  </button>
                );
              })}
            </div>
            <div className="tm-text-caption tm-my-settings-footnote">
              로그인하면 다른 기기에도 같이 적용돼요.
            </div>
          </section>
        </div>
      </div>
  );
}
