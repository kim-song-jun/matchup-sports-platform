'use client';

import Image from 'next/image';
import Link from 'next/link';
import type { CSSProperties, InputHTMLAttributes, PointerEvent, ReactNode, TextareaHTMLAttributes } from 'react';
import { useRef } from 'react';
import { ChevronRightIcon, InfoCircleIcon } from './icons';
import { InfoDisclosure } from './info-disclosure';
import {
  CalendarIcon,
  CloudDrizzleIcon,
  CloudFogIcon,
  CloudIcon,
  CloudLightningIcon,
  CloudRainIcon,
  CloudSnowIcon,
  CloudSunIcon,
  InboxIcon,
  SunIcon,
} from 'lucide-react';

/* ── TextField ── */
/* Carbon/Ant 표준 error a11y 패턴:
 *   (a) aria-invalid="true"       — input이 잘못된 상태임을 AT에 전달
 *   (b) aria-describedby={errorId} — error 메시지 노드 id를 input에 연결
 *   (c) id={errorId} role="alert"  — error 메시지가 자동으로 읽힘
 */

type TextFieldBaseProps = {
  /** 레이블 텍스트 */
  label: string;
  /** 선택 항목임을 표시할 때 true */
  optional?: boolean;
  /** 에러 메시지. 있으면 aria-invalid + role="alert" 자동 적용 */
  error?: string | null;
  /** 성공 메시지. error가 없을 때만 표시됨 */
  success?: string | null;
  /** 외부에서 고정 id를 주입할 때 사용 (기본값: label 기반 자동 생성) */
  fieldId?: string;
  /** label + input + helper를 묶는 컨테이너 className */
  className?: string;
};

type TextFieldInputProps = TextFieldBaseProps & InputHTMLAttributes<HTMLInputElement> & {
  multiline?: false;
  /** label 옆에 렌더할 추가 노드 (중복 확인 버튼 등) */
  action?: ReactNode;
};

type TextFieldTextareaProps = TextFieldBaseProps & TextareaHTMLAttributes<HTMLTextAreaElement> & {
  multiline: true;
  action?: never;
};

export type TextFieldProps = TextFieldInputProps | TextFieldTextareaProps;

/**
 * TextField — 레이블 + 입력 + 에러/성공 헬퍼를 하나로 묶은 a11y 표준 필드 컴포넌트.
 *
 * 에러가 있을 때:
 *  - input/textarea에 aria-invalid="true" 자동 적용
 *  - input/textarea에 aria-describedby="{fieldId}-error" 자동 적용
 *  - 에러 메시지 span에 id="{fieldId}-error" role="alert" 자동 적용
 */
export function TextField(props: TextFieldProps) {
  const { label, optional, error, success, fieldId: externalId, className, multiline, ...rest } = props;
  // id 생성: 외부 주입 > label 기반 slug
  const fieldId = externalId ?? `tf-${label.replace(/[^a-zA-Z0-9가-힣]/g, '-')}`;
  const errorId = `${fieldId}-error`;
  const successId = `${fieldId}-success`;
  const hasError = Boolean(error);
  const hasSuccess = !hasError && Boolean(success);

  const sharedAriaProps = {
    id: fieldId,
    'aria-invalid': hasError ? (true as const) : undefined,
    'aria-describedby': hasError ? errorId : hasSuccess ? successId : undefined,
  };

  return (
    <div className={`tm-create-field ${className ?? ''}`.trim()}>
      <label className="tm-text-label" htmlFor={fieldId}>
        {label}
        {optional ? <em className="tm-auth-optional" style={{ marginLeft: 4 }}>선택</em> : null}
      </label>
      {!multiline && 'action' in props && props.action ? (
        <span className="tm-auth-field-with-action">
          <input
            className={`tm-input ${hasError ? 'tm-auth-input-error' : hasSuccess ? 'tm-auth-input-success' : ''}`}
            {...sharedAriaProps}
            {...(rest as InputHTMLAttributes<HTMLInputElement>)}
          />
          {props.action}
        </span>
      ) : multiline ? (
        <textarea
          className={`tm-input tm-create-input-multiline ${hasError ? 'tm-auth-input-error' : ''}`}
          {...sharedAriaProps}
          {...(rest as TextareaHTMLAttributes<HTMLTextAreaElement>)}
        />
      ) : (
        <input
          className={`tm-input ${hasError ? 'tm-auth-input-error' : hasSuccess ? 'tm-auth-input-success' : ''}`}
          {...sharedAriaProps}
          {...(rest as InputHTMLAttributes<HTMLInputElement>)}
        />
      )}
      {hasError ? (
        <span id={errorId} role="alert" className="tm-text-caption tm-auth-field-helper tm-auth-field-helper-error">
          {error}
        </span>
      ) : hasSuccess ? (
        <span id={successId} className="tm-text-caption tm-auth-field-helper tm-auth-field-helper-success">
          {success}
        </span>
      ) : null}
    </div>
  );
}

type DatePickerTextInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'type' | 'value'> & {
  value: string;
  dateValue: string;
  onTextChange: (value: string) => void;
  onDateChange: (value: string) => void;
  inputClassName?: string;
  pickerLabel?: string;
};

export function DatePickerTextInput({
  value,
  dateValue,
  onTextChange,
  onDateChange,
  inputClassName = '',
  pickerLabel = '날짜 선택',
  ...inputProps
}: DatePickerTextInputProps) {
  const normalizedDateValue = /^\d{4}-\d{2}-\d{2}$/.test(dateValue) ? dateValue : '';
  const nativeRef = useRef<HTMLInputElement>(null);

  function openPicker() {
    const input = nativeRef.current;
    if (!input) return;
    // showPicker()는 Chromium 99+, Safari 16+ 지원. 미지원 브라우저는 fallback으로 focus.
    if (typeof input.showPicker === 'function') {
      try { input.showPicker(); } catch { input.focus(); }
    } else {
      input.focus();
    }
  }

  return (
    <span className="tm-date-picker-text-input">
      <input
        {...inputProps}
        className={`tm-input ${inputClassName}`.trim()}
        inputMode={inputProps.inputMode ?? 'numeric'}
        type="text"
        value={value}
        onChange={(event) => onTextChange(event.target.value)}
      />
      <button
        type="button"
        className="tm-date-picker-trigger"
        aria-label={pickerLabel}
        onClick={openPicker}
      >
        <CalendarIcon size={19} strokeWidth={2} aria-hidden="true" />
        <input
          ref={nativeRef}
          aria-hidden="true"
          tabIndex={-1}
          className="tm-date-picker-native"
          lang="ko"
          type="date"
          value={normalizedDateValue}
          onChange={(event) => onDateChange(event.target.value)}
        />
      </button>
    </span>
  );
}

/* ── AlertBanner ── */

type AlertBannerTone = 'error' | 'info' | 'warning' | 'neutral';

// 2026-08-11: 각 tone의 50계열 배경 위에 500계열 텍스트를 얹으면 라이트 모드에서
// WCAG AA 4.5:1을 전부 미달한다(실측: error 3.24:1, info 3.31:1, warning 1.97:1 —
// globals.css의 .tm-badge-* 와 동일 근본원인·동일 수치). 13개 파일·23곳에서 쓰이는
// 공유 컴포넌트라 여기 하나만 고치면 전체가 함께 고쳐진다. 700계열은 각 tone 배경
// 위에서 4.5:1 이상(라이트·다크 양쪽, :root.dark가 이미 700 토큰을 재오버라이드해둠).
const ALERT_BANNER_STYLES: Record<AlertBannerTone, { bg: string; color: string }> = {
  error:   { bg: 'var(--red50)',    color: 'var(--red700)'    },
  info:    { bg: 'var(--blue50)',   color: 'var(--blue700)'   },
  warning: { bg: 'var(--orange50)', color: 'var(--orange700)' },
  // 참고 안내 — 상자 없이 아이콘 + 본문 회색 글자 한 줄(아래 분기). 흰 카드와 회색 지면 어디에 놓여도 4.5:1 을 넘는다.
  neutral: { bg: 'transparent', color: 'var(--text-body)' },
};

export function AlertBanner({
  message,
  tone = 'error',
  assertive = false,
}: {
  message: string;
  tone?: AlertBannerTone;
  /** error 가 아닌 tone 도 바로 읽혀야 할 때(사용자가 하던 일이 되돌려진 안내 등) 켠다. 글자 모양은 tone 그대로다. */
  assertive?: boolean;
}) {
  const s = ALERT_BANNER_STYLES[tone];
  // error만 즉시 공지(assertive), info/warning은 비긴급이라 polite 공지로 스크린리더를 끊지 않음
  const isError = tone === 'error';
  const announceNow = isError || assertive;
  if (tone === 'neutral') {
    return (
      <div
        role={announceNow ? 'alert' : 'status'}
        aria-live={announceNow ? 'assertive' : 'polite'}
        style={{ display: 'flex', alignItems: 'flex-start', gap: 6, color: s.color, lineHeight: 1.55 }}
        className="tm-text-label"
      >
        <InfoCircleIcon size={16} style={{ flex: 'none', marginTop: 2 }} />
        <span>{message}</span>
      </div>
    );
  }
  return (
    <div
      role={announceNow ? 'alert' : 'status'}
      aria-live={announceNow ? 'assertive' : 'polite'}
      style={{
        padding: '12px 16px',
        borderRadius: 'var(--radius-control)',
        background: s.bg,
        color: s.color,
        lineHeight: 1.55,
        /* #6: error tone은 weight 700으로 시각 강도 격상 */
        fontWeight: isError ? 700 : undefined,
      }}
      className="tm-text-label"
    >
      {message}
    </div>
  );
}

type CardProps = {
  children: ReactNode;
  pad?: number;
  className?: string;
  style?: CSSProperties;
  /** 카드를 드래그 손잡이로 쓰는 화면(라인업 명단 → 피치)에서만 넘긴다. 카드는 기본적으로
   * 표시용 컨테이너라 클릭 핸들러를 두지 않는다 — 누를 수 있는 것은 카드 안 버튼·링크가
   * 맡는다. 포인터 제스처는 그 규칙을 깨지 않으면서 필요한 최소 확장이다. */
  onPointerDown?: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerUp?: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerCancel?: (event: PointerEvent<HTMLDivElement>) => void;
  /** 로딩 중인 영역임을 보조기기에 알린다. **명시적으로 받아서 넘겨야 한다** —
   * JSX 는 하이픈이 든 속성명(aria-, data- 계열)을 초과 프로퍼티 검사에서 면제하므로,
   * 이 선언이 없으면 `<Card aria-busy>` 가 tsc 를 통과하고도 DOM 에 닿지 않는다.
   * 실제로 두 곳(홈 채팅 로딩 카드·대회 히어로 스켈레톤)이 그렇게 죽어 있었다. */
  'aria-busy'?: boolean | 'true' | 'false';
};

export function Card({
  children,
  pad = 20,
  className = '',
  style,
  onPointerDown,
  onPointerUp,
  onPointerCancel,
  'aria-busy': ariaBusy,
}: CardProps) {
  return (
    <div
      className={`tm-card ${className}`.trim()}
      style={{ padding: pad, ...style }}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      aria-busy={ariaBusy}
    >
      {children}
    </div>
  );
}

type NumberDisplayProps = {
  value: number | string;
  unit?: string;
  size?: number;
  sub?: ReactNode;
};

export function NumberDisplay({ value, unit = '원', size = 32, sub }: NumberDisplayProps) {
  return (
    <div>
      <div
        className="tab-num"
        style={{
          fontSize: size,
          fontWeight: 700,
          letterSpacing: 0,
          color: 'var(--text-strong)',
          lineHeight: 1.1,
          display: 'flex',
          alignItems: 'baseline',
          gap: 4,
        }}
      >
        {typeof value === 'number' ? value.toLocaleString('ko-KR') : value}
        {/* #20: unit은 토큰 고정 15px(--font-size-body) — size 비율 대신 고정값으로 일관성 확보 */}
        <span className="tm-text-body" style={{ fontWeight: 600, color: 'var(--text-muted)' }}>{unit}</span>
      </div>
      {sub ? <div className="tm-text-caption" style={{ marginTop: 4 }}>{sub}</div> : null}
    </div>
  );
}

type KPIStatProps = {
  label: string;
  value: number | string;
  unit?: string;
};

export function KPIStat({ label, value, unit }: KPIStatProps) {
  return (
    <div>
      {/* #1: 라벨은 micro/muted로 recede — 값이 상대적으로 pop */}
      <div className="tm-text-micro" style={{ color: 'var(--text-caption)' }}>{label}</div>
      <div className="tab-num" style={{ fontSize: 22, fontWeight: 700, color: 'var(--text-strong)', marginTop: 4 }}>
        {typeof value === 'number' ? value.toLocaleString('ko-KR') : value}
        {/* #16: unit을 tm-text-micro(11px)로 낮춰 값 숫자 단독 prominence 확보 */}
        {unit ? <span className="tm-text-micro" style={{ fontWeight: 500, color: 'var(--text-muted)', marginLeft: 2 }}>{unit}</span> : null}
      </div>
    </div>
  );
}

type SectionTitleProps = {
  title: string;
  sub?: string;
  action?: string;
  actionHref?: string;
  compact?: boolean;
  /** Optional id placed on the title element so aria-labelledby references resolve. */
  id?: string;
};

export function SectionTitle({ title, sub, action, actionHref, compact = false, id }: SectionTitleProps) {
  const actionContent = (
    <>
      {action}
      <ChevronRightIcon size={14} strokeWidth={2.2} />
    </>
  );

  return (
    <div className={`tm-section-title${compact ? ' tm-section-title-compact' : ''}`} style={{ alignItems: sub ? 'flex-start' : 'center' }}>
      <div>
        <div id={id} className="tm-text-body-lg">{title}</div>
        {sub ? <div className="tm-text-caption" style={{ marginTop: 4 }}>{sub}</div> : null}
      </div>
      {action && actionHref ? (
        <Link className="tm-section-action" href={actionHref}>
          {actionContent}
        </Link>
      ) : action ? (
        <button className="tm-section-action" type="button">{actionContent}</button>
      ) : null}
    </div>
  );
}

type ListItemProps = {
  title: string;
  sub?: string;
  /** 문자열 외에 배지 등 ReactNode도 허용(상태 표시는 컬러만이 아니라 배지 형태로도 구분) */
  trailing?: ReactNode;
  chev?: boolean;
  href?: string;
  /**
   * "덜 강조" 처리(예: 가확정 매치 카드의 반투명)를 위한 선택적 style 전달 — 기본값 없음, 넘기지
   * 않으면 기존 렌더링과 완전히 동일하다. 색/투명도만으로 정보를 전달하면 안 되므로 항상 trailing
   * 배지 텍스트와 함께 쓴다(호출부 책임).
   */
  style?: CSSProperties;
  /** 제목만 한 단계 흐린 글자색(취소된 일정). 이것만으로 뜻을 전하지 않게 trailing 배지 글자와 함께 쓴다. */
  muted?: boolean;
  /** `href` 로 이동하기 직전에 부른다. 이동을 막지 않는다. */
  onNavigate?: () => void;
};

export function ListItem({ title, sub, trailing, chev, href, style, muted, onNavigate }: ListItemProps) {
  const content = (
    <>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="tm-text-body" style={{ color: muted ? 'var(--text-caption)' : 'var(--text-strong)', lineHeight: 1.35 }}>
          {title}
        </div>
        {sub ? <div className="tm-text-caption" style={{ marginTop: 2 }}>{sub}</div> : null}
      </div>
      {/* #1: trailing(상태/수치)은 text-strong으로 — 라벨 muted와 대비 */}
      {trailing ? <div className="tm-text-label" style={{ color: 'var(--text-strong)', flexShrink: 0 }}>{trailing}</div> : null}
      {chev ? <ChevronRightIcon size={18} stroke="var(--text-caption)" strokeWidth={2} /> : null}
    </>
  );

  return href ? (
    <Link className="tm-list-row tm-pressable" href={href} style={style} onClick={onNavigate}>
      {content}
    </Link>
  ) : (
    <div className="tm-list-row" style={style}>
      {content}
    </div>
  );
}

type EmptyStateProps = {
  title: string;
  sub: string;
  cta?: string;
  onCta?: () => void;
  /**
   * 링크형 CTA. 서버 컴포넌트에서도 렌더되는 빈 상태(매치 목록 SSR 등)는 useRouter 를 쓸 수 없어
   * 이동은 href 로 준다. onCta 와 함께 오면 href 가 우선(링크로 그린다).
   */
  ctaHref?: string;
  /** Analytics data attributes from `gaClick()`, spread onto the CTA. */
  ctaTracking?: Record<string, string>;
  /** Lucide icon node rendered inside the blue circle. Defaults to InboxIcon. */
  icon?: ReactNode;
  /**
   * 이 빈 상태가 화면을 혼자 차지할 때 켠다 — 흐름대로 놓여 상단에 붙는 대신 남은 세로
   * 공간의 중앙에 놓인다. 부모 컨테이너에 `tm-list-empty` 를 함께 붙여야 한다(globals.css).
   * 카드·탭 안에 다른 내용과 섞여 나오는 빈 상태에는 쓰지 않는다.
   */
  fill?: boolean;
  /**
   * `agy-3d-graphic` 스킬로 만든 그래픽(`public/illustrations/<name>-640.webp`)을 아이콘 원
   * 대신 보여준다. 그래픽은 장식이라 alt 없이 aria-hidden — 의미는 title/sub 가 전달한다.
   * 표시 크기는 `.tm-empty-illustration`(globals.css) 한 곳에서 정한다.
   */
  illustration?: { name: string };
};

export function EmptyState({ title, sub, cta, onCta, ctaHref, ctaTracking, icon, fill, illustration }: EmptyStateProps) {
  return (
    <div className={`tm-empty-state${fill ? ' tm-empty-state-fill' : ''}`}>
      {illustration ? (
        <Image
          className="tm-empty-illustration"
          src={`/illustrations/${illustration.name}-640.webp`}
          alt=""
          aria-hidden="true"
          width={640}
          height={640}
          sizes="(max-width: 360px) 136px, 160px"
        />
      ) : (
        <div className="tm-empty-icon" aria-hidden="true">
          {icon ?? <InboxIcon size={36} strokeWidth={1.5} />}
        </div>
      )}
      <div className="tm-text-body-lg">{title}</div>
      <div className="tm-text-label" style={{ color: 'var(--text-muted)', marginTop: 8, lineHeight: 1.5 }}>
        {sub}
      </div>
      {cta && ctaHref ? (
        <Link className="tm-btn tm-btn-sm tm-btn-primary" href={ctaHref} style={{ marginTop: 24 }} {...ctaTracking}>
          {cta}
        </Link>
      ) : cta ? (
        <button className="tm-btn tm-btn-sm tm-btn-primary" type="button" style={{ marginTop: 24 }} onClick={onCta} {...ctaTracking}>
          {cta}
        </button>
      ) : null}
    </div>
  );
}

type ErrorStateProps = {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  compact?: boolean;
  retryPending?: boolean;
  /** 다시 해도 소용없는 막힘(권한 없음 등)에서 돌아갈 곳. `onRetry` 와 함께 쓰지 않는다. */
  back?: { href: string; label: string };
};

export function ErrorState({
  title = '오류가 발생했어요',
  message,
  onRetry,
  retryLabel = '다시 시도하기',
  compact = false,
  retryPending = false,
  back,
}: ErrorStateProps) {
  const retryButton = onRetry ? (
    <button
      className={`tm-btn tm-btn-sm tm-btn-outline${retryPending ? ' tm-btn-disabled' : ''}`}
      type="button"
      style={compact ? undefined : { marginTop: 24 }}
      aria-disabled={retryPending || undefined}
      onClick={() => { if (!retryPending) onRetry(); }}
    >
      {retryPending ? '조회 중...' : retryLabel}
    </button>
  ) : null;
  const backLink = back ? (
    <Link className="tm-btn tm-btn-sm tm-btn-neutral" href={back.href} style={compact ? undefined : { marginTop: 24 }}>
      {back.label}
    </Link>
  ) : null;

  if (compact) {
    return (
      <div className="tm-card" role="alert" style={{ padding: 'var(--spacing-4)', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--spacing-3)' }}>
        <div style={{ flex: '1 1 0', minWidth: 0 }}>
          <div className="tm-text-label">{title}</div>
          <div className="tm-text-caption" style={{ color: 'var(--text-muted)', marginTop: 'var(--spacing-1)', lineHeight: 1.5 }}>
            {message}
          </div>
        </div>
        {retryButton}
        {backLink}
      </div>
    );
  }

  return (
    <div className="tm-empty-state" role="alert">
      <div className="tm-empty-icon" aria-hidden="true" style={{ background: 'var(--red50)', color: 'var(--red700)' }}>
        <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="8" x2="12" y2="12" />
          <line x1="12" y1="16" x2="12.01" y2="16" />
        </svg>
      </div>
      <div className="tm-text-body-lg">{title}</div>
      <div className="tm-text-label" style={{ color: 'var(--text-muted)', marginTop: 8, lineHeight: 1.5 }}>
        {message}
      </div>
      {retryButton}
      {backLink}
    </div>
  );
}

type WeatherStripProps = {
  city: string;
  temp: number | string;
  cond: string;
  wind: number | string;
  feelsLike?: number | string;
  status?: string;
  icon?: 'sun' | 'cloud-sun' | 'cloud' | 'fog' | 'drizzle' | 'rain' | 'snow' | 'thunderstorm';
  /** 주면 첫 줄 끝에 ⓘ 버튼이 붙고, 누르면 이 고지 문장이 줄 아래에 펼쳐진다. */
  notice?: string;
};

type InfoRowProps = {
  label: string;
  value: string;
  valueColor?: string;
  /** Pass true on the final row of a card to remove the redundant bottom hairline. */
  isLast?: boolean;
  /** Optional sub-text rendered below the value in micro/caption style. (#13: matches-page InfoRow 통합) */
  sub?: string;
  /** Optional inline badge node rendered after the value. (#2: 희소성 배지) */
  badge?: React.ReactNode;
  /** 라벨 위·값 아래로 쌓고 값을 왼쪽 정렬한다. 좁은 폭에서 긴 값이 라벨 옆에서 꺾이는 것을 막는다. */
  stacked?: boolean;
};

/**
 * **라벨이 있는 자리에서 "모른다"는 말로 해야 한다.**
 *
 * 예전엔 `{value}` 를 그대로 그려서, 값이 빈 문자열이면 **라벨만 남고 값 칸이 통째로
 * 비었다** — 사용자는 그걸 "정보가 없다"가 아니라 **화면이 깨졌다**로 읽는다. 실제로
 * 개인 매치 상세의 "성별 조건" 이 그렇게 비어 나갔다.
 *
 * 소비처 24곳을 전수로 봤을 때 **값 없음이 정상 상태인 자리는 하나도 없었다** — 없어도
 * 되는 값들은 이미 소스에서 자기 어휘로 채워져 있고(`'지역 미정'`·`'레벨 미설정'`),
 * 남는 자리는 없으면 **사용자가 행동할 수 없는** 값이다(장소·은행·예금주). 그래서
 * 폴백이 덮어쓸 "의도된 빈칸"이 없다.
 *
 * 어휘는 `'미정'` — `team-matches-page` 의 로컬 `InfoRow` 가 이미 쓰는 말이라 새로 만들지
 * 않는다. **다른 어휘를 쓰는 화면은 호출부에서 폴백을 명시한다**(대회 신청 화면은 `'—'`).
 *
 * 공백만 있는 값도 빈 값으로 본다 — 서버가 `' '` 를 주면 `''` 만 보는 판정은 반만 막는다.
 *
 * ⚠️ **소비처는 클래스가 아니라 import 로 세라.** `.tm-info-row` 는 이 컴포넌트 말고
 * 손조립 행도 쓴다(예: 매치 상세의 `인원` — 배지·서브텍스트를 직접 붙인다). 클래스로
 * 세면 이 컴포넌트의 영향권보다 큰 수가 나온다.
 */
export function InfoRow({ label, value, valueColor, isLast, sub, badge, stacked }: InfoRowProps) {
  // 판정한 값과 그리는 값을 **같게** 둔다 — `trim()` 으로 판정하고 원본을 그리면
  // 서버가 `"  값  "` 을 줬을 때 화면에 공백이 그대로 남는다.
  const trimmed = value.trim();
  return (
    <div
      className="tm-info-row"
      style={{
        ...(isLast ? { borderBottom: 'none' } : {}),
        ...(stacked ? { flexDirection: 'column', alignItems: 'flex-start', gap: 4, padding: '12px 0' } : {}),
      }}
    >
      {/* #1: 라벨은 caption/muted로 recede */}
      <div className="tm-text-caption" style={{ color: 'var(--text-caption)', flexShrink: 0 }}>
        {label}
      </div>
      {/* #1: 값 슬롯 — body(15px)+weight600+strong으로 라벨 대비 명확한 위계 */}
      <div style={{ textAlign: stacked ? 'left' : 'right', minWidth: 0 }}>
        <div
          className="tm-text-body"
          style={{ fontWeight: 600, color: valueColor ?? 'var(--text-strong)', display: 'flex', alignItems: 'center', justifyContent: stacked ? 'flex-start' : 'flex-end', gap: 8 }}
        >
          {trimmed.length > 0 ? trimmed : '미정'}
          {/* #2: 희소성/마감 인라인 배지 */}
          {badge}
        </div>
        {/* #13: sub-text 지원 — matches-page 로컬 InfoRow 통합 */}
        {sub ? <div className="tm-text-micro" style={{ marginTop: 3, color: 'var(--text-caption)' }}>{sub}</div> : null}
      </div>
    </div>
  );
}

/** '-' 또는 빈 값은 "정보 없음"으로 간주한다. */
function isMissing(v: number | string | undefined): boolean {
  return v === undefined || v === null || String(v).trim() === '-' || String(v).trim() === '';
}

const WEATHER_ICONS = {
  sun: SunIcon,
  'cloud-sun': CloudSunIcon,
  cloud: CloudIcon,
  fog: CloudFogIcon,
  drizzle: CloudDrizzleIcon,
  rain: CloudRainIcon,
  snow: CloudSnowIcon,
  thunderstorm: CloudLightningIcon,
} satisfies Record<NonNullable<WeatherStripProps['icon']>, typeof SunIcon>;

export function WeatherStrip({ city, temp, cond, wind, feelsLike, status, icon = 'sun', notice }: WeatherStripProps) {
  const feelsLikeVal = feelsLike ?? temp;
  // 값이 없는 칸은 "정보 없음"으로 채우지 않고 뺀다. 기온이 없으면 `-°` 를 그리지 않고 상태 문장만 둔다.
  const headline = isMissing(temp) ? cond : `${city} ${temp}° · ${cond}`;
  const details = [
    isMissing(feelsLikeVal) ? null : `체감 ${feelsLikeVal}°`,
    isMissing(wind) ? null : `바람 ${wind}m/s`,
    status || null,
  ].filter((part): part is string => part !== null);

  const WeatherIcon = WEATHER_ICONS[icon] ?? SunIcon;

  return (
    <div className="tm-weather-strip">
      <div className={`tm-weather-icon tm-weather-icon-${icon}`} aria-hidden="true">
        <WeatherIcon size={20} strokeWidth={2.2} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="tab-num" style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-strong)' }}>
          {notice ? <InfoDisclosure lead={headline}>{notice}</InfoDisclosure> : headline}
        </div>
        {details.length > 0 ? (
          <div className="tm-text-micro" style={{ color: 'var(--text-muted)', marginTop: 1 }}>
            {details.join(' · ')}
          </div>
        ) : null}
      </div>
    </div>
  );
}
