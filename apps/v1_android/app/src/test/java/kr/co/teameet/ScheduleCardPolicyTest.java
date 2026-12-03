package kr.co.teameet;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import java.time.Instant;
import java.util.Collections;
import org.json.JSONObject;
import org.junit.Test;

public final class ScheduleCardPolicyTest {
    private static final long NOW = 1_800_000_000_000L;
    private static final long HOUR = 3_600_000L;

    private static String schedule(String id, long startIn, long deadlineIn, boolean canRespond) {
        return "{\"scheduleId\":\"" + id + "\",\"startAt\":\"" + Instant.ofEpochMilli(NOW + startIn) + "\",\"rsvpDeadlineAt\":\""
            + Instant.ofEpochMilli(NOW + deadlineIn) + "\",\"canRespond\":" + canRespond + "}";
    }

    private static WidgetModel model(String pending, String schedules) throws Exception {
        return WidgetModel.parse("{\"pending\":[" + pending + "],\"schedules\":[" + schedules + "]}");
    }

    private static ScheduleCardPolicy.Card pick(WidgetModel model, ScheduleCardPolicy.Answer answer, String... dismissed) {
        return ScheduleCardPolicy.pick(model, answer, new java.util.HashSet<>(java.util.Arrays.asList(dismissed)), NOW);
    }

    @Test public void waitingCardOnlyWithinEightHoursOfDeadline() throws Exception {
        assertNull(pick(model(schedule("p", 20 * HOUR, 9 * HOUR, true), ""), null));
        assertEquals(ScheduleCardPolicy.Kind.PENDING, pick(model(schedule("p", 20 * HOUR, 7 * HOUR, true), ""), null).kind);
        assertNull(pick(model(schedule("p", 20 * HOUR, 7 * HOUR, true), ""), null, "rsvp:p"));
        // 그 시각이 되면 깨어난다.
        assertEquals(NOW + HOUR, ScheduleCardPolicy.nextWake(model(schedule("p", 20 * HOUR, 9 * HOUR, true), ""), null, NOW));
    }

    @Test public void nextCardOnlyWithinThreeHoursOfStart() throws Exception {
        assertNull(pick(model("", schedule("s", 4 * HOUR, 0, false)), null));
        assertEquals("next:s", pick(model("", schedule("s", 2 * HOUR, 0, false)), null).key());
    }

    @Test public void answerStaysFifteenMinutesAndCanBeReopened() throws Exception {
        WidgetModel.Schedule s = WidgetModel.readSchedule(new JSONObject(schedule("p", 20 * HOUR, 7 * HOUR, true)));
        WidgetModel empty = model("", "");
        assertEquals(ScheduleCardPolicy.Kind.ANSWERED, pick(empty, new ScheduleCardPolicy.Answer(s, "GOING", NOW)).kind);
        assertNull(pick(empty, new ScheduleCardPolicy.Answer(s, "GOING", NOW - ScheduleCardPolicy.ANSWERED_KEEP_MS)));
        assertEquals(ScheduleCardPolicy.Kind.PENDING, pick(empty, new ScheduleCardPolicy.Answer(s, null, NOW - HOUR)).kind);
    }

    @Test public void liveGameComesFirst() throws Exception {
        WidgetModel live = WidgetModel.parse("{\"live\":[{\"gameId\":\"g\",\"state\":\"LIVE\"}],\"pending\":[" + schedule("p", 5 * HOUR, 2 * HOUR, true) + "]}");
        assertNull(ScheduleCardPolicy.pick(live, null, Collections.emptySet(), NOW));
    }
}
