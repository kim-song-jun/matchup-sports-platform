'use client';

import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { dropOverlappingLabels, niceScale, pickTickIndexes, splitSegments } from './chart-scale';
import styles from './metrics-chart.module.css';

export type SeriesTone = 'blue' | 'orange' | 'purple';

export interface LineSeries {
  key: string;
  label: string;
  tone: SeriesTone;
  /** 칸마다 값. null 은 기록 없음이라 선이 끊긴다. */
  values: ReadonlyArray<number | null>;
}

export interface MetricsLineChartProps {
  title: string;
  series: readonly LineSeries[];
  /** x 축 눈금에 쓸 칸별 짧은 글자(예: '12/18'). */
  xLabels: readonly string[];
  /** 툴팁·읽어 주는 글에 쓸 칸별 이름(예: '12월 18일 (금)'). */
  pointTitles: readonly string[];
  /** 툴팁·요약용(단위 포함). */
  formatValue: (value: number) => string;
  /** y 축 눈금·끝 라벨용(단위 없이 짧게). */
  formatTick?: (value: number) => string;
  /** 눈금 최대값이 이 값보다 작아지지 않게(예: 백분율 100). */
  minScaleMax?: number;
  /** 기간 평균 같은 기준선. */
  referenceLine?: { value: number; label: string } | null;
  /** 단일 계열일 때 선 아래 옅은 면. */
  area?: boolean;
  height?: number;
  /** 기간을 바꾸는 동안 직전 그림을 흐리게 둔다. */
  refreshing?: boolean;
}

const DEFAULT_WIDTH = 640;
const MARGIN = { top: 16, bottom: 28, left: 44 };
const TOOLTIP_WIDTH = 176;
const END_LABEL_MIN_GAP = 16;

const STROKE: Record<SeriesTone, string> = {
  blue: styles.strokeBlue,
  orange: styles.strokeOrange,
  purple: styles.strokePurple,
};
const FILL: Record<SeriesTone, string> = {
  blue: styles.fillBlue,
  orange: styles.fillOrange,
  purple: styles.fillPurple,
};
const KEY: Record<SeriesTone, string> = {
  blue: styles.keyBlue,
  orange: styles.keyOrange,
  purple: styles.keyPurple,
};

function defaultTick(value: number): string {
  return value.toLocaleString('ko-KR');
}

function useElementWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  // 그리기 전에 폭을 재야 좁은 화면에서 기본 폭(640)으로 한 번 그려졌다 잘리는 깜빡임이 없다.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      if (element.clientWidth > 0) setWidth(element.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

function lastKnownIndex(values: ReadonlyArray<number | null>): number {
  for (let index = values.length - 1; index >= 0; index -= 1) {
    if (values[index] !== null) return index;
  }
  return -1;
}

function summaryOf(
  series: readonly LineSeries[],
  pointTitles: readonly string[],
  formatValue: (value: number) => string,
): string {
  return series
    .map((line) => {
      let peak = -1;
      line.values.forEach((value, index) => {
        if (value !== null && (peak < 0 || value > (line.values[peak] as number))) peak = index;
      });
      const last = lastKnownIndex(line.values);
      if (peak < 0 || last < 0) return `${line.label}: 기록 없음`;
      return `${line.label}: 가장 높은 날 ${pointTitles[peak]} ${formatValue(line.values[peak] as number)}, 가장 최근 ${pointTitles[last]} ${formatValue(line.values[last] as number)}`;
    })
    .join('. ');
}

export function MetricsLineChart({
  title,
  series,
  xLabels,
  pointTitles,
  formatValue,
  formatTick = defaultTick,
  minScaleMax = 0,
  referenceLine = null,
  area = false,
  height = 224,
  refreshing = false,
}: MetricsLineChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const width = useElementWidth(containerRef);
  const [pointed, setActive] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);

  const count = pointTitles.length;
  // 터치로 연 툴팁은 손을 떼도 남는다. 기간이 짧아져 칸 수가 줄면 그 칸은 없는 날이다.
  const active = pointed !== null && pointed < count ? pointed : null;
  const hasValue = series.some((line) => line.values.some((value) => value !== null));
  const showEndLabels = series.length <= 3;
  const plotLeft = MARGIN.left;
  const plotRight = width - (showEndLabels ? 56 : 24);
  const plotTop = MARGIN.top;
  const plotBottom = height - MARGIN.bottom;

  if (!hasValue) {
    return (
      <div
        className="flex items-center justify-center rounded-container bg-[var(--surface-soft)] text-[length:var(--font-size-label)] text-[var(--text-muted)]"
        style={{ height }}
      >
        이 기간에는 기록이 없어요
      </div>
    );
  }

  const knownValues = series.flatMap((line) => line.values.filter((value): value is number => value !== null));
  const scale = niceScale(Math.max(minScaleMax, referenceLine?.value ?? 0, ...knownValues));
  const xAt = (index: number) =>
    count <= 1 ? (plotLeft + plotRight) / 2 : plotLeft + (index * (plotRight - plotLeft)) / (count - 1);
  const yAt = (value: number) => plotBottom - (value / scale.max) * (plotBottom - plotTop);
  const pathOf = (indexes: number[], values: ReadonlyArray<number | null>) =>
    indexes.map((index, step) => `${step === 0 ? 'M' : 'L'}${xAt(index).toFixed(1)},${yAt(values[index] as number).toFixed(1)}`).join(' ');

  const tickIndexes = pickTickIndexes(count, Math.max(2, Math.floor((plotRight - plotLeft) / 72)));
  const endLabels = showEndLabels
    ? dropOverlappingLabels(
        series.flatMap((line) => {
          const index = lastKnownIndex(line.values);
          return index < 0 ? [] : [{ key: line.key, index, y: yAt(line.values[index] as number), text: formatTick(line.values[index] as number) }];
        }),
        END_LABEL_MIN_GAP,
      )
    : [];

  const readout = (index: number) =>
    `${pointTitles[index]}. ${series
      .map((line) => `${line.label} ${line.values[index] === null ? '기록 없음' : formatValue(line.values[index] as number)}`)
      .join(', ')}`;

  function indexFromPointer(clientX: number): number {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || count <= 1) return 0;
    const ratio = (clientX - rect.left - plotLeft) / (plotRight - plotLeft);
    return Math.min(count - 1, Math.max(0, Math.round(ratio * (count - 1))));
  }

  function onPointer(event: PointerEvent<SVGRectElement>) {
    setActive(indexFromPointer(event.clientX));
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const next: Record<string, number> = {
      ArrowRight: Math.min(count - 1, (active ?? -1) + 1),
      ArrowLeft: Math.max(0, (active ?? count) - 1),
      Home: 0,
      End: count - 1,
    };
    if (event.key === 'Escape') {
      setActive(null);
      return;
    }
    if (event.key in next) {
      event.preventDefault();
      setActive(next[event.key]);
    }
  }

  const tooltipLeft =
    active === null ? 0 : Math.min(Math.max(xAt(active), TOOLTIP_WIDTH / 2), width - TOOLTIP_WIDTH / 2);

  return (
    <div>
      {series.length >= 2 && (
        <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1" aria-label="범례">
          {series.map((line) => (
            <li key={line.key} className="inline-flex items-center gap-2 text-[length:var(--font-size-caption)] text-[var(--text-body)]">
              <span className={`inline-block h-0.5 w-4 ${KEY[line.tone]}`} aria-hidden="true" />
              {line.label}
            </li>
          ))}
        </ul>
      )}
      <div ref={containerRef} className={`relative ${refreshing ? styles.refreshing : ''}`}>
        <div
          role="group"
          tabIndex={0}
          aria-label={`${title}. 왼쪽·오른쪽 화살표로 날짜를 옮기며 값을 볼 수 있어요`}
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            setActive(null);
          }}
          className="rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue500)]"
        >
          <svg
            ref={svgRef}
            role="img"
            aria-label={`${title}. ${summaryOf(series, pointTitles, formatValue)}`}
            width={width}
            height={height}
            className="block max-w-full"
          >
            {scale.ticks.map((tick) => (
              <g key={tick}>
                <line className={styles.grid} x1={plotLeft} x2={plotRight} y1={yAt(tick)} y2={yAt(tick)} />
                <text className={styles.axisText} x={plotLeft - 8} y={yAt(tick) + 4} textAnchor="end">
                  {formatTick(tick)}
                </text>
              </g>
            ))}
            {tickIndexes.map((index) => (
              <text key={index} className={styles.axisText} x={xAt(index)} y={height - 8} textAnchor="middle">
                {xLabels[index]}
              </text>
            ))}
            {area &&
              series.map((line) =>
                splitSegments(line.values)
                  .filter((indexes) => indexes.length > 1)
                  .map((indexes) => (
                    <path
                      key={`${line.key}-area-${indexes[0]}`}
                      className={`${styles.area} ${FILL[line.tone]}`}
                      d={`${pathOf(indexes, line.values)} L${xAt(indexes[indexes.length - 1]).toFixed(1)},${plotBottom} L${xAt(indexes[0]).toFixed(1)},${plotBottom} Z`}
                    />
                  )),
              )}
            {referenceLine && (
              <g>
                <line className={styles.reference} x1={plotLeft} x2={plotRight} y1={yAt(referenceLine.value)} y2={yAt(referenceLine.value)} />
                <text
                  className={styles.referenceText}
                  x={plotLeft + 4}
                  y={yAt(referenceLine.value) - 6 < plotTop ? yAt(referenceLine.value) + 14 : yAt(referenceLine.value) - 6}
                >
                  {referenceLine.label}
                </text>
              </g>
            )}
            {series.map((line) =>
              splitSegments(line.values).map((indexes) =>
                indexes.length === 1 ? (
                  <circle
                    key={`${line.key}-dot-${indexes[0]}`}
                    className={`${styles.dot} ${FILL[line.tone]}`}
                    cx={xAt(indexes[0])}
                    cy={yAt(line.values[indexes[0]] as number)}
                    r={4}
                  />
                ) : (
                  <path key={`${line.key}-line-${indexes[0]}`} className={`${styles.line} ${STROKE[line.tone]}`} d={pathOf(indexes, line.values)} />
                ),
              ),
            )}
            {series.map((line) => {
              const index = lastKnownIndex(line.values);
              return index < 0 ? null : (
                <circle
                  key={`${line.key}-end`}
                  className={`${styles.dot} ${FILL[line.tone]}`}
                  cx={xAt(index)}
                  cy={yAt(line.values[index] as number)}
                  r={4}
                />
              );
            })}
            {endLabels.map((label) => (
              <text key={label.key} className={styles.valueText} x={xAt(label.index) + 10} y={label.y + 4}>
                {label.text}
              </text>
            ))}
            {active !== null && (
              <g>
                <line className={styles.crosshair} x1={xAt(active)} x2={xAt(active)} y1={plotTop} y2={plotBottom} />
                {series.map((line) =>
                  line.values[active] === null ? null : (
                    <circle
                      key={`${line.key}-active`}
                      className={`${styles.dot} ${FILL[line.tone]}`}
                      cx={xAt(active)}
                      cy={yAt(line.values[active] as number)}
                      r={4}
                    />
                  ),
                )}
              </g>
            )}
            <rect
              x={plotLeft}
              y={plotTop}
              width={Math.max(0, plotRight - plotLeft)}
              height={plotBottom - plotTop}
              fill="transparent"
              onPointerMove={onPointer}
              onPointerDown={onPointer}
              onPointerLeave={(event) => {
                if (event.pointerType === 'mouse' && !focused) setActive(null);
              }}
            />
          </svg>
        </div>
        {active !== null && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-1 z-10 rounded-chip border border-[var(--border)] bg-[var(--card-surface)] px-3 py-2"
            style={{ left: tooltipLeft, width: TOOLTIP_WIDTH, transform: 'translateX(-50%)' }}
          >
            <p className="text-[length:var(--font-size-micro)] text-[var(--text-muted)]">{pointTitles[active]}</p>
            {series.map((line) => (
              <div key={line.key} className="mt-1 flex items-center gap-2">
                <span className={`inline-block h-0.5 w-3 shrink-0 ${KEY[line.tone]}`} />
                <span className="text-[length:var(--font-size-label)] font-semibold tabular-nums text-[var(--text-strong)]">
                  {line.values[active] === null ? '기록 없음' : formatValue(line.values[active] as number)}
                </span>
                <span className="truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)]">{line.label}</span>
              </div>
            ))}
          </div>
        )}
        <p className="sr-only" aria-live="polite">
          {focused && active !== null ? readout(active) : ''}
        </p>
      </div>
    </div>
  );
}
