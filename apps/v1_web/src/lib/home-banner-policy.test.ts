import { describe, expect, it } from 'vitest';
import { decideHomeBanners, MAX_NUDGES, NUDGE_PRIORITY, type HomeBannerAvailability } from './home-banner-policy';

const none: HomeBannerAvailability = {
  phoneVerify: false,
  teamInvitation: false,
  joinRequests: false,
  recordConsent: false,
  pendingReviews: false,
};

describe('홈 배너 표시 정책 (A안)', () => {
  it('아무 조건도 안 맞으면 아무것도 안 보여준다', () => {
    const d = decideHomeBanners(none);
    expect(d.showPhoneVerify).toBe(false);
    expect(d.nudge).toBeNull();
    expect(d.deferred).toEqual([]);
  });

  // ── 이 스펙의 핵심 계약 ────────────────────────────────────────────────────
  // 차단성 배너(휴대폰 인증)가 유도 배너에 밀리면, 사용자는 매치 신청이 왜 거부되는지
  // 모른 채 이탈한다(조회는 되므로 화면상 정상으로 보인다). 상한을 도입하면서 이걸
  // 깨뜨리는 게 가장 쉬운 실수라 여기서 못 박는다.
  it('유도 배너가 전부 걸려 있어도 차단성 배너는 절대 밀리지 않는다', () => {
    const d = decideHomeBanners({ phoneVerify: true, teamInvitation: true, joinRequests: true, recordConsent: true, pendingReviews: true });
    expect(d.showPhoneVerify).toBe(true);
  });

  it('유도 배너가 여럿이면 우선순위 첫 번째 하나만 보여준다', () => {
    const d = decideHomeBanners({ ...none, recordConsent: true, pendingReviews: true });
    expect(d.nudge).toBe('recordConsent');
    expect(d.deferred).toEqual(['pendingReviews']);
  });

  it('우선순위 앞의 것이 없으면 다음 것이 자리를 가져간다', () => {
    expect(decideHomeBanners({ ...none, pendingReviews: true }).nudge).toBe('pendingReviews');
  });

  it('차단성 배너가 유도 배너의 자리를 빼앗지 않는다 (둘은 별개 예산)', () => {
    const d = decideHomeBanners({ ...none, phoneVerify: true, recordConsent: true });
    expect(d.showPhoneVerify).toBe(true);
    expect(d.nudge).toBe('recordConsent');
  });

  it('어떤 조합에서도 유도 배너는 MAX_NUDGES 를 넘지 않는다', () => {
    for (let mask = 0; mask < 32; mask += 1) {
      const a: HomeBannerAvailability = {
        phoneVerify: Boolean(mask & 1),
        teamInvitation: Boolean(mask & 2),
        joinRequests: Boolean(mask & 4),
        recordConsent: Boolean(mask & 8),
        pendingReviews: Boolean(mask & 16),
      };
      const d = decideHomeBanners(a);
      const shownCount = d.nudge === null ? 0 : 1;
      expect(shownCount).toBeLessThanOrEqual(MAX_NUDGES);
      // 보여준 것과 미룬 것을 합치면 조건이 맞는 유도 배너 전체와 같아야 한다 --
      // 어느 하나가 조용히 사라지면(=영영 안 뜨면) 여기서 잡힌다.
      const eligible = NUDGE_PRIORITY.filter((k) => a[k]);
      expect([...(d.nudge ? [d.nudge] : []), ...d.deferred]).toEqual(eligible);
    }
  });

  // Task 180 G7: 남이 내 응답을 기다리는 일(팀 초대 → 가입 신청)이 공개 동의·남은 후기보다 앞선다.
  it('우선순위는 팀 초대 → 가입 신청 → 공개 동의 → 남은 후기이고, 동시에 여럿이어도 하나만 보인다', () => {
    const all = decideHomeBanners({ ...none, teamInvitation: true, joinRequests: true, recordConsent: true, pendingReviews: true });
    expect(all.nudge).toBe('teamInvitation');
    expect(all.deferred).toEqual(['joinRequests', 'recordConsent', 'pendingReviews']);

    expect(decideHomeBanners({ ...none, joinRequests: true, recordConsent: true, pendingReviews: true }).nudge).toBe('joinRequests');
    expect(decideHomeBanners({ ...none, teamInvitation: true, pendingReviews: true }).nudge).toBe('teamInvitation');
  });

  it('앞선 후보의 답이 아직이면 고르지 않는다 — 먼저 온 뒤 순위 카드를 그렸다가 바꾸지 않게', () => {
    expect(decideHomeBanners({ ...none, recordConsent: 'unknown', pendingReviews: true })).toEqual({
      showPhoneVerify: false,
      nudge: 'undecided',
      deferred: ['pendingReviews'],
    });
    expect(decideHomeBanners({ ...none, pendingReviews: 'unknown' }).nudge).toBe('undecided');
    // 차단성 배너는 유도 배너의 답을 기다리지 않는다.
    expect(decideHomeBanners({ ...none, phoneVerify: true, pendingReviews: 'unknown' }).showPhoneVerify).toBe(true);
  });

  it('앞선 후보가 있다고 정해졌으면 뒤 순위의 답을 기다리지 않는다', () => {
    expect(decideHomeBanners({ ...none, joinRequests: true, recordConsent: 'unknown', pendingReviews: 'unknown' }).nudge).toBe('joinRequests');
    expect(decideHomeBanners({ ...none, recordConsent: true, pendingReviews: 'unknown' }).nudge).toBe('recordConsent');
  });

  it('밀린 배너는 조건이 유지되면 다음 방문에 자리를 얻는다 (앞의 것이 해소된 뒤)', () => {
    // 기록 공개를 켜서 조건이 사라진 다음 방문.
    const after = decideHomeBanners({ ...none, recordConsent: false, pendingReviews: true });
    expect(after.nudge).toBe('pendingReviews');
  });
});
