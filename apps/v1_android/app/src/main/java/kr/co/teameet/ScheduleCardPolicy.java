package kr.co.teameet;

import java.util.Set;

/**
 * 경기가 없을 때 잠금화면에 띄울 카드를 정한다(아이폰 {@code ScheduleCardPolicy} 와 같은 규칙).
 * 순서: 방금 한 응답(15분) → 응답 대기(마감 8시간 전부터) → 다음 일정(시작 3시간 전부터).
 */
final class ScheduleCardPolicy {
    static final long RSVP_WINDOW_MS = 8 * 60 * 60 * 1_000L;
    static final long NEXT_WINDOW_MS = 3 * 60 * 60 * 1_000L;
    static final long ANSWERED_KEEP_MS = 15 * 60 * 1_000L;
    private static final long TEXT_REFRESH_MS = 15 * 60 * 1_000L;

    enum Kind { PENDING, ANSWERED, NEXT }

    /** 카드에서 한 응답. {@code status} 가 null 이면 「다시 선택」을 누른 것. */
    static final class Answer {
        final WidgetModel.Schedule schedule;
        final String status;
        final long atMs;

        Answer(WidgetModel.Schedule schedule, String status, long atMs) {
            this.schedule = schedule;
            this.status = status;
            this.atMs = atMs;
        }
    }

    static final class Card {
        final Kind kind;
        final WidgetModel.Schedule schedule;
        final String status;
        /** 이 시각이 지나면 카드를 거둔다. */
        final long untilMs;

        Card(Kind kind, WidgetModel.Schedule schedule, String status, long untilMs) {
            this.kind = kind;
            this.schedule = schedule;
            this.status = status;
            this.untilMs = untilMs;
        }

        /** 밀어 닫은 카드를 기억하는 이름. */
        String key() {
            return (kind == Kind.NEXT ? "next:" : "rsvp:") + schedule.scheduleId;
        }
    }

    private ScheduleCardPolicy() {}

    /** 응답 마감. 마감이 없으면 시작 시각. */
    static long deadline(WidgetModel.Schedule s) {
        return s.rsvpDeadlineAtMs > 0 ? s.rsvpDeadlineAtMs : s.startAtMs;
    }

    static Card pick(WidgetModel model, Answer answer, Set<String> dismissed, long now) {
        for (WidgetModel.Live live : model.live) {
            if (!"ENDED".equals(live.state) || LiveCardPolicy.endedRemainingMs(live, now) > 0) return null;
        }
        if (answer != null && deadline(answer.schedule) > now && !dismissed.contains("rsvp:" + answer.schedule.scheduleId)) {
            if (answer.status == null) return new Card(Kind.PENDING, answer.schedule, null, deadline(answer.schedule));
            long until = Math.min(deadline(answer.schedule), answer.atMs + ANSWERED_KEEP_MS);
            if (until > now) return new Card(Kind.ANSWERED, answer.schedule, answer.status, until);
        }
        for (WidgetModel.Schedule s : model.pending) {
            long left = deadline(s) - now;
            if (s.canRespond && left > 0 && left <= RSVP_WINDOW_MS && !dismissed.contains("rsvp:" + s.scheduleId)) {
                return new Card(Kind.PENDING, s, null, deadline(s));
            }
        }
        for (WidgetModel.Schedule s : model.schedules) {
            long left = s.startAtMs - now;
            if (left > 0 && left <= NEXT_WINDOW_MS && !"NOT_GOING".equals(s.myResponse) && !dismissed.contains("next:" + s.scheduleId)) {
                return new Card(Kind.NEXT, s, null, s.startAtMs);
            }
        }
        return null;
    }

    /** 앱을 열지 않아도 카드를 띄우고 글자를 바꾸려면 다음에 언제 깨어나야 하는지. 필요 없으면 -1. */
    static long nextWake(WidgetModel model, Card card, long now) {
        long wake = card == null ? Long.MAX_VALUE : Math.min(card.untilMs, now + TEXT_REFRESH_MS);
        for (WidgetModel.Schedule s : model.pending) wake = earlier(wake, deadline(s) - RSVP_WINDOW_MS, now);
        for (WidgetModel.Schedule s : model.schedules) wake = earlier(wake, s.startAtMs - NEXT_WINDOW_MS, now);
        return wake == Long.MAX_VALUE ? -1 : wake;
    }

    private static long earlier(long wake, long candidate, long now) {
        return candidate > now ? Math.min(wake, candidate) : wake;
    }
}
