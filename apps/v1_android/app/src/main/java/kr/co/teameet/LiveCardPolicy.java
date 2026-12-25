package kr.co.teameet;

/** 경기 실시간 카드를 띄울지 정한다 — 아이폰 실시간 카드와 같은 규칙(닫은 경기는 다시 안 띄우고, 끝난 뒤 15분에 거둔다). */
final class LiveCardPolicy {
    static final long ENDED_KEEP_MS = 15 * 60 * 1_000L;

    private LiveCardPolicy() {}

    static boolean shouldShow(WidgetModel.Live live, String dismissedGameId, long nowMs) {
        if (live == null || live.gameId.isEmpty() || live.gameId.equals(dismissedGameId)) return false;
        return !"ENDED".equals(live.state) || endedRemainingMs(live, nowMs) > 0;
    }

    /** 끝난 경기를 앞으로 얼마나 더 보일지. 종료 시각을 모르면 지금부터 15분. */
    static long endedRemainingMs(WidgetModel.Live live, long nowMs) {
        long endedAt = live.endedAtMs >= 0 ? live.endedAtMs : nowMs;
        return endedAt + ENDED_KEEP_MS - nowMs;
    }
}
