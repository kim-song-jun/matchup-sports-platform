package kr.co.teameet;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import org.junit.Test;

public final class LiveCardPolicyTest {
    private static final long NOW = 1_800_000_000_000L;
    private static final long MIN = 60_000L;

    private static WidgetModel.Live game(String id, String state, long endedAtMs) throws Exception {
        // 서버의 REST 시각은 ISO 문자열이다(Date 직렬화).
        String ended = endedAtMs < 0 ? "" : ",\"endedAt\":\"" + java.time.Instant.ofEpochMilli(endedAtMs) + "\"";
        String json = "{\"data\":{\"live\":[{\"gameId\":\"" + id + "\",\"teamName\":\"a\",\"state\":\"" + state + "\",\"scorers\":[]" + ended + "}],\"pending\":[],\"schedules\":[]}}";
        return WidgetModel.parse(json).live.get(0);
    }

    @Test public void runningGameShowsUnlessTheUserClosedIt() throws Exception {
        assertTrue(LiveCardPolicy.shouldShow(game("g1", "LIVE", -1), null, NOW));
        assertTrue(LiveCardPolicy.shouldShow(game("g1", "PAUSED", -1), "other", NOW));
        assertFalse(LiveCardPolicy.shouldShow(game("g1", "LIVE", -1), "g1", NOW)); // 닫은 경기는 다시 안 띄운다
    }

    @Test public void noGameNoCard() {
        assertFalse(LiveCardPolicy.shouldShow(null, null, NOW));
    }

    @Test public void endedGameStaysFifteenMinutesFromTheServerTime() throws Exception {
        assertTrue(LiveCardPolicy.shouldShow(game("g1", "ENDED", NOW - 14 * MIN), null, NOW));
        assertFalse(LiveCardPolicy.shouldShow(game("g1", "ENDED", NOW - 16 * MIN), null, NOW));
        assertEquals(5 * MIN, LiveCardPolicy.endedRemainingMs(game("g1", "ENDED", NOW - 10 * MIN), NOW));
    }

    @Test public void endedGameWithoutServerTimeKeepsFifteenMinutesFromNow() throws Exception {
        assertEquals(15 * MIN, LiveCardPolicy.endedRemainingMs(game("g1", "ENDED", -1), NOW));
    }
}
