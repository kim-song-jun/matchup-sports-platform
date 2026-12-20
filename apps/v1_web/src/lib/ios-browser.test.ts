import { describe, expect, it } from 'vitest';
import { detectIosBrowser, isIPadDesktopMode } from './ios-browser';

const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';

describe('detectIosBrowser', () => {
  it('아이폰·아이패드 사파리만 safari 로 본다', () => {
    expect(detectIosBrowser(`${IOS} Version/17.5 Mobile/15E148 Safari/604.1`, 5)).toBe('safari');
    expect(detectIosBrowser('Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1', 0)).toBe('safari');
  });

  it.each([
    ['크롬', `${IOS} CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1`],
    ['파이어폭스', `${IOS} FxiOS/127.0 Mobile/15E148 Safari/605.1.15`],
    ['엣지(Version 토큰을 같이 가진다)', `${IOS} Version/17.0 EdgiOS/126.2592.87 Mobile/15E148 Safari/605.1.15`],
    ['카카오톡 인앱', `${IOS} Mobile/15E148 KAKAOTALK 10.9.5`],
    ['카카오톡(Safari 토큰을 같이 가진 경우)', `${IOS} Version/17.5 Mobile/15E148 Safari/604.1 KAKAOTALK 10.9.5`],
    ['네이버 인앱', `${IOS} Mobile/15E148 NAVER(inapp; search; 1180; 12.4.2; 15PRO)`],
    ['인스타그램 인앱', `${IOS} Mobile/15E148 Instagram 330.0.0.20.103 (iPhone14,5; iOS 17_5; ko_KR; ko; scale=3.00)`],
    ['페이스북 인앱', `${IOS} Mobile/15E148 [FBAN/FBIOS;FBAV/450.0.0.0;FBDV/iPhone14,5]`],
    ['라인 인앱', `${IOS} Mobile/15E148 Safari Line/14.9.0`],
  ])('%s 은 other 다', (_name, userAgent) => {
    expect(detectIosBrowser(userAgent, 5)).toBe('other');
  });

  describe('데스크톱 UA 를 보내는 iPadOS (Macintosh + 멀티터치)', () => {
    const IPAD_DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';

    it('Safari 는 safari 로 본다', () => {
      expect(detectIosBrowser(`${IPAD_DESKTOP} Version/17.5 Safari/605.1.15`, 5)).toBe('safari');
    });

    it.each([
      ['크롬', `${IPAD_DESKTOP} CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1`],
      ['카카오톡 인앱', `${IPAD_DESKTOP} Version/17.5 Safari/605.1.15 KAKAOTALK 10.9.5`],
    ])('%s 은 other 다', (_label, userAgent) => {
      expect(detectIosBrowser(userAgent, 5)).toBe('other');
    });

    it('터치가 없는 진짜 Mac 은 iOS 가 아니다', () => {
      expect(detectIosBrowser(`${IPAD_DESKTOP} Version/17.5 Safari/605.1.15`, 0)).toBeNull();
      expect(isIPadDesktopMode(`${IPAD_DESKTOP} Version/17.5 Safari/605.1.15`, 0)).toBe(false);
    });
  });

  it('iOS 가 아니면 null 이다', () => {
    expect(detectIosBrowser('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36', 5)).toBeNull();
    expect(detectIosBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36', 10)).toBeNull();
  });
});
