import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_V1_SCOREBOARD_DISPLAY_OPTIONS,
  ScoreboardDisplayOptionsField,
  isDefaultScoreboardDisplayOptions,
  summarizeScoreboardDisplayOptions,
  toScoreboardDisplayOptionsDraft,
} from './scoreboard-display-options-field';

describe('scoreboard-display-options-field helpers', () => {
  it('null·undefined·부분 객체를 기본값(5항목 모두 true)으로 정규화한다', () => {
    expect(toScoreboardDisplayOptionsDraft(null)).toEqual(DEFAULT_V1_SCOREBOARD_DISPLAY_OPTIONS);
    expect(toScoreboardDisplayOptionsDraft(undefined)).toEqual(DEFAULT_V1_SCOREBOARD_DISPLAY_OPTIONS);
    expect(toScoreboardDisplayOptionsDraft({ fouls: false, clock: false })).toEqual({
      standing: true,
      fouls: false,
      cards: true,
      scorers: true,
      clock: false,
    });
  });

  it('기본값 여부와 요약 문자열을 올바르게 계산한다', () => {
    expect(isDefaultScoreboardDisplayOptions(null)).toBe(true);
    expect(isDefaultScoreboardDisplayOptions(DEFAULT_V1_SCOREBOARD_DISPLAY_OPTIONS)).toBe(true);
    expect(isDefaultScoreboardDisplayOptions({ standing: false })).toBe(false);

    expect(summarizeScoreboardDisplayOptions(null)).toBe('전체 허용');
    expect(summarizeScoreboardDisplayOptions(DEFAULT_V1_SCOREBOARD_DISPLAY_OPTIONS)).toBe('전체 허용');
    expect(
      summarizeScoreboardDisplayOptions({
        standing: true,
        fouls: false,
        cards: true,
        scorers: false,
        clock: true,
      }),
    ).toBe('순위 · 골득실 · 경고 · 퇴장 · 경기 시계');
    expect(
      summarizeScoreboardDisplayOptions({
        standing: false,
        fouls: false,
        cards: false,
        scorers: false,
        clock: false,
      }),
    ).toBe('모두 숨김');
  });
});

describe('ScoreboardDisplayOptionsField', () => {
  it('5개 스위치를 렌더링하고 클릭 시 해당 항목만 토글한 새 객체를 전달한다', () => {
    const onChange = vi.fn();
    render(
      <ScoreboardDisplayOptionsField
        value={DEFAULT_V1_SCOREBOARD_DISPLAY_OPTIONS}
        onChange={onChange}
      />,
    );

    const labels = ['순위 · 골득실', '팀 파울', '경고 · 퇴장', '득점자', '경기 시계'];
    for (const label of labels) {
      const toggle = screen.getByRole('switch', { name: label });
      expect(toggle).toHaveAttribute('aria-checked', 'true');
      expect(toggle).toBeChecked();
    }
    expect(
      screen.getByText('전광판(전체 화면 보기)에서 관전자에게 허용할 표시 항목을 정해요. 여기서 끈 항목은 전광판과 표시 설정에서 숨겨져요.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('switch', { name: '팀 파울' }));
    expect(onChange).toHaveBeenCalledWith({
      ...DEFAULT_V1_SCOREBOARD_DISPLAY_OPTIONS,
      fouls: false,
    });
  });

  it('단판 토너먼트와 비공개·풋살 외 종목일 때 맥락 힌트를 표시하고 accessible name은 유지한다', () => {
    render(
      <ScoreboardDisplayOptionsField
        value={{ ...DEFAULT_V1_SCOREBOARD_DISPLAY_OPTIONS, standing: false }}
        onChange={vi.fn()}
        isKnockoutOnly
        sportCode="football"
        showTeamFouls
      />,
    );

    expect(screen.getByText('(단판 토너먼트 미지원)')).toBeInTheDocument();
    expect(screen.getByText('(비공개·풋살 외 미사용)')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: '순위 · 골득실' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('switch', { name: '순위 · 골득실' })).toHaveAccessibleDescription('(단판 토너먼트 미지원)');
    expect(screen.getByRole('switch', { name: '팀 파울' })).toHaveAccessibleDescription('(비공개·풋살 외 미사용)');
  });

  it('풋살이고 팀 파울 공개가 꺼져 있어도 (비공개·풋살 외 미사용) 안내를 표시한다', () => {
    render(
      <ScoreboardDisplayOptionsField
        value={DEFAULT_V1_SCOREBOARD_DISPLAY_OPTIONS}
        onChange={vi.fn()}
        sportCode="futsal"
        showTeamFouls={false}
      />,
    );

    expect(screen.queryByText('(단판 토너먼트 미지원)')).toBeNull();
    expect(screen.getByText('(비공개·풋살 외 미사용)')).toBeInTheDocument();
  });

  it('disabled 이면 5개 스위치가 모두 비활성화되고 label=null 로 중복 제목을 숨길 수 있다', () => {
    const onChange = vi.fn();
    render(
      <ScoreboardDisplayOptionsField
        value={DEFAULT_V1_SCOREBOARD_DISPLAY_OPTIONS}
        onChange={onChange}
        disabled
        label={null}
      />,
    );

    expect(screen.getByRole('group', { name: '전광판 표시 항목' })).toBeInTheDocument();
    for (const toggle of screen.getAllByRole('switch')) {
      expect(toggle).toBeDisabled();
    }
    fireEvent.click(screen.getByRole('switch', { name: '득점자' }));
    expect(onChange).not.toHaveBeenCalled();
  });
});
