package kr.co.teameet;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.SystemClock;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.text.style.RelativeSizeSpan;
import android.text.style.StyleSpan;
import android.view.View;
import android.widget.RemoteViews;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** {@link WidgetPlan} 을 RemoteViews 로 그린다. 화면 판단은 Plan, 글자는 {@link WidgetFormat} 이 이미 정했다. */
final class WidgetRenderer {
    static final String ACTION_RESPOND = "kr.co.teameet.widget.RESPOND";
    static final String EXTRA_SCHEDULE_ID = "scheduleId";
    static final String EXTRA_STATUS = "status";
    static final String EXTRA_FROM_CARD = "fromCard";
    /** 한 띠에 넣는 최근 골 수 — 넘기면 오래된 골부터 빠진다(위젯은 가볍게). */
    private static final int MAX_BELT_ITEMS = 12;

    private WidgetRenderer() {}

    static RemoteViews message(Context context, String title, String sub) {
        RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.widget_message);
        rv.setTextViewText(R.id.msg_title, title);
        rv.setTextViewText(R.id.msg_sub, sub);
        rv.setOnClickPendingIntent(R.id.w_root, openApp(context, null, 1));
        return rv;
    }

    static RemoteViews medium(Context context, WidgetPlan plan, long now, Map<String, Bitmap> logos) {
        switch (plan.kind) {
            case LIVE: return mediumLive(context, plan.live, now, logos);
            case PENDING: return mediumPending(context, plan.schedule, now);
            case SCHEDULE: return mediumSchedule(context, plan, now);
            default: return mediumEmpty(context, plan);
        }
    }

    static RemoteViews square(Context context, WidgetPlan plan, long now, Map<String, Bitmap> logos) {
        switch (plan.kind) {
            case LIVE: return squareLive(context, plan.live, now, logos);
            case PENDING: return squarePending(context, plan.schedule, now);
            case SCHEDULE: return squareSchedule(context, plan.schedule, now);
            default: return squareEmpty(context, plan);
        }
    }

    // ── 경기 중 ────────────────────────────────────────────────────────────────

    private static RemoteViews mediumLive(Context context, WidgetModel.Live live, long now, Map<String, Bitmap> logos) {
        RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.widget_medium_live);
        Header header = header(live, now);
        rv.setImageViewResource(R.id.m_dot, dot(header));
        rv.setTextViewText(R.id.m_head, header.text);
        clock(rv, R.id.m_clock, header);
        rv.setViewVisibility(R.id.m_place, live.venueName == null ? View.GONE : View.VISIBLE);
        if (live.venueName != null) rv.setTextViewText(R.id.m_place, live.venueName);
        rv.setTextViewText(R.id.m_score, live.scoreVisible() ? fadedColon(live.mine, live.opponent) : "vs");
        logo(rv, R.id.m_logo1, logos.get(live.teamLogoUrl));
        logo(rv, R.id.m_logo2, logos.get(live.opponentLogoUrl));
        rv.setTextViewText(R.id.m_name1, live.teamName);
        rv.setTextViewText(R.id.m_name2, live.opponentName == null ? "상대팀" : live.opponentName);

        List<String> mine = new ArrayList<>();
        List<String> theirs = new ArrayList<>();
        for (WidgetModel.Scorer s : live.scorers) (s.mine ? mine : theirs).add(WidgetFormat.scorerLine(s));
        if (mine.isEmpty() && theirs.isEmpty()) {
            fillBelt(context, rv, R.id.m_flip1, R.id.m_text1, java.util.Collections.singletonList("아직 득점이 없어요"), false);
            rv.setViewVisibility(R.id.m_belt2, View.GONE);
        } else {
            rv.setViewVisibility(R.id.m_belt2, View.VISIBLE);
            fillBelt(context, rv, R.id.m_flip1, R.id.m_text1, mine, true);
            fillBelt(context, rv, R.id.m_flip2, R.id.m_text2, theirs, true);
            rv.setViewVisibility(R.id.m_belt1, mine.isEmpty() ? View.INVISIBLE : View.VISIBLE);
            rv.setViewVisibility(R.id.m_belt2, theirs.isEmpty() ? View.INVISIBLE : View.VISIBLE);
        }
        rv.setOnClickPendingIntent(R.id.w_root, openApp(context, null, 10));
        return rv;
    }

    /** 시안처럼 점수 사이의 ':' 만 흐리게(55%). */
    private static CharSequence fadedColon(int mine, int opponent) {
        SpannableString score = new SpannableString(mine + ":" + opponent);
        int at = String.valueOf(mine).length();
        score.setSpan(new ForegroundColorSpan(0x8CFFFFFF), at, at + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return score;
    }

    private static RemoteViews squareLive(Context context, WidgetModel.Live live, long now, Map<String, Bitmap> logos) {
        RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.widget_square_live);
        Header header = header(live, now);
        rv.setImageViewResource(R.id.s_dot, dot(header));
        rv.setTextViewText(R.id.s_head, header.shortText);
        clock(rv, R.id.s_clock, header);
        logo(rv, R.id.s_logo1, logos.get(live.teamLogoUrl));
        logo(rv, R.id.s_logo2, logos.get(live.opponentLogoUrl));
        rv.setTextViewText(R.id.s_name1, live.teamName);
        rv.setTextViewText(R.id.s_name2, live.opponentName == null ? "상대팀" : live.opponentName);
        rv.setTextViewText(R.id.s_score1, live.scoreVisible() ? String.valueOf(live.mine) : "–");
        rv.setTextViewText(R.id.s_score2, live.scoreVisible() ? String.valueOf(live.opponent) : "–");
        // 작은 위젯은 득점 띠를 두지 않는다(두 팀 득점이 한 줄에 섞여 어느 팀인지 알 수 없다) — 그 자리에 장소를 보여 준다.
        rv.setViewVisibility(R.id.s_place, live.venueName == null ? View.GONE : View.VISIBLE);
        if (live.venueName != null) rv.setTextViewText(R.id.s_place, live.venueName);
        rv.setOnClickPendingIntent(R.id.w_root, openApp(context, null, 11));
        return rv;
    }

    /** 윗줄 글자와 시계. 시계(Chronometer)는 위젯이 갱신 사이에도 스스로 올라간다. */
    private static final class Header {
        String text;
        String shortText;
        boolean amber;
        /** 시계를 켜면 그 기준 시각(SystemClock.elapsedRealtime 기준), 아니면 -1. */
        long clockBase = -1;
    }

    private static Header header(WidgetModel.Live live, long now) {
        Header h = new Header();
        // 리그·대회 경기가 아니면(팀 매치) 이름이 없어서 "팀 매치"로 채운다.
        boolean teamMatch = live.competitionName == null || live.competitionName.isEmpty();
        String league = " " + (teamMatch ? "팀 매치" : live.competitionName);
        WidgetModel.Period p = live.period;
        if ("ENDED".equals(live.state)) {
            String penalties = live.hasPenalties ? "승부차기 " + live.penaltyMine + ":" + live.penaltyOpponent : null;
            h.text = "종료" + league + (penalties == null ? "" : " · " + penalties);
            h.shortText = penalties == null ? "종료 · 경기 종료" : "종료 · PK " + live.penaltyMine + ":" + live.penaltyOpponent;
        } else if (p != null && "HALFTIME".equals(p.phase)) {
            h.amber = true;
            h.text = "하프타임" + league + " · 휴식";
            h.shortText = "하프타임";
            if (p.restStartedAtMs >= 0) h.clockBase = SystemClock.elapsedRealtime() - Math.max(0, now - p.restStartedAtMs);
        } else if ("PAUSED".equals(live.state) || (p != null && "PAUSED".equals(p.phase))) {
            h.amber = true;
            long elapsed = WidgetFormat.elapsedMs(p, now);
            String when = p == null ? "" : " · " + WidgetFormat.periodName(p.number) + (elapsed >= 0 ? " " + WidgetFormat.minuteMark(elapsed) : "");
            h.text = "일시정지" + league + when;
            h.shortText = "일시정지";
        } else {
            long elapsed = WidgetFormat.elapsedMs(p, now);
            // 팀 매치는 경기 시계가 없어서 구간·시간 대신 시작 시각을 보여 준다.
            String start = p == null && teamMatch && live.startedAtMs >= 0 ? WidgetFormat.clock(live.startedAtMs) + " 시작" : null;
            h.text = "LIVE" + league + (p != null ? " · " + WidgetFormat.periodName(p.number) : start != null ? " · " + start : "");
            h.shortText = "LIVE" + (p != null ? " · " + WidgetFormat.periodName(p.number) : start != null ? " · " + start : "");
            if (elapsed >= 0) h.clockBase = SystemClock.elapsedRealtime() - elapsed;
        }
        return h;
    }

    /** 진행 중과 끝난 경기는 빨강, 하프타임·일시정지는 주황 점(시안). */
    private static int dot(Header h) {
        return h.amber ? R.drawable.widget_dot_amber : R.drawable.widget_dot_live;
    }

    private static void clock(RemoteViews rv, int id, Header h) {
        if (h.clockBase < 0) {
            rv.setViewVisibility(id, View.GONE);
            return;
        }
        rv.setViewVisibility(id, View.VISIBLE);
        rv.setChronometer(id, h.clockBase, "%s", true);
    }

    /**
     * 득점 띠(중간 위젯)에 채운다. 두 줄 이상일 때만 ViewFlipper 로 넘기고, 한 줄이면 가만히 고정된 글자로 보여 준다
     * (ViewFlipper 는 자식이 하나여도 주기마다 같은 칸을 다시 밀어 넣어서 혼자 움직이는 것처럼 보였다).
     */
    private static void fillBelt(Context context, RemoteViews rv, int flipperId, int textId, List<String> lines, boolean withBall) {
        rv.removeAllViews(flipperId);
        int from = Math.max(0, lines.size() - MAX_BELT_ITEMS);
        List<String> shown = lines.subList(from, lines.size());
        boolean scroll = shown.size() >= 2;
        rv.setViewVisibility(flipperId, scroll ? View.VISIBLE : View.GONE);
        rv.setViewVisibility(textId, scroll || shown.isEmpty() ? View.GONE : View.VISIBLE);
        if (scroll) {
            for (String line : shown) rv.addView(flipperId, beltItem(context, withBall ? "⚽ " + line : line));
        } else if (!shown.isEmpty()) {
            rv.setTextViewText(textId, withBall ? "⚽ " + shown.get(0) : shown.get(0));
        }
    }

    private static RemoteViews beltItem(Context context, String text) {
        RemoteViews item = new RemoteViews(context.getPackageName(), R.layout.widget_belt_item);
        item.setTextViewText(R.id.belt_text, text);
        return item;
    }

    // ── 응답 대기 ───────────────────────────────────────────────────────────────

    private static RemoteViews mediumPending(Context context, WidgetModel.Schedule s, long now) {
        RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.widget_medium_pending);
        rv.setTextViewText(R.id.p_head, "응답 대기 · " + (s.rsvpDeadlineAtMs > 0 ? WidgetFormat.remaining(s.rsvpDeadlineAtMs, now) : "마감 없음"));
        place(context, rv, R.id.p_place_box, R.id.p_place, s.placeName);
        rv.setTextViewText(R.id.p_title, whenAndTitle(s, now));
        // 정원(팀원 수)을 모르면 원을 숨긴다 — 0/0 을 보이지 않게.
        rv.setViewVisibility(R.id.p_ring_box, s.capacity > 0 ? View.VISIBLE : View.GONE);
        rv.setProgressBar(R.id.p_ring, 100, s.capacity > 0 ? Math.min(100, s.goingCount * 100 / s.capacity) : 0, false);
        SpannableString count = new SpannableString(s.goingCount + "/" + s.capacity);
        count.setSpan(new RelativeSizeSpan(0.65f), String.valueOf(s.goingCount).length(), count.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        rv.setTextViewText(R.id.p_count, count);
        rv.setOnClickPendingIntent(R.id.p_yes, respond(context, s.scheduleId, "GOING"));
        rv.setOnClickPendingIntent(R.id.p_no, respond(context, s.scheduleId, "NOT_GOING"));
        rv.setOnClickPendingIntent(R.id.w_root, openApp(context, null, 20));
        return rv;
    }

    private static RemoteViews squarePending(Context context, WidgetModel.Schedule s, long now) {
        RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.widget_square_pending);
        rv.setTextViewText(R.id.sp_title, whenAndTitle(s, now));
        rv.setTextViewText(R.id.sp_sub, s.rsvpDeadlineAtMs > 0 ? WidgetFormat.remaining(s.rsvpDeadlineAtMs, now) : "마감 없음");
        rv.setOnClickPendingIntent(R.id.sp_yes, respond(context, s.scheduleId, "GOING"));
        rv.setOnClickPendingIntent(R.id.sp_no, respond(context, s.scheduleId, "NOT_GOING"));
        rv.setOnClickPendingIntent(R.id.w_root, openApp(context, null, 21));
        return rv;
    }

    // ── 일정 ───────────────────────────────────────────────────────────────────

    private static RemoteViews mediumSchedule(Context context, WidgetPlan plan, long now) {
        WidgetModel.Schedule s = plan.schedule;
        RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.widget_medium_schedule);
        rv.setTextViewText(R.id.c_day, WidgetFormat.dayWord(s.startAtMs, now));
        place(context, rv, R.id.c_place_box, R.id.c_place, s.placeName);
        rv.setTextViewText(R.id.c_time, WidgetFormat.clock(s.startAtMs));
        rv.setTextViewText(R.id.c_title, s.opponentName != null ? "vs " + s.opponentName : s.title);
        String sub = scheduleSub(s);
        rv.setTextViewText(R.id.c_sub, sub == null ? "" : sub);
        rv.setViewVisibility(R.id.c_sub, sub == null ? View.GONE : View.VISIBLE);
        WidgetModel.Schedule next = plan.tomorrow;
        rv.setViewVisibility(R.id.c_divider, next == null ? View.GONE : View.VISIBLE);
        rv.setViewVisibility(R.id.c_next, next == null ? View.GONE : View.VISIBLE);
        if (next != null) {
            String day = WidgetFormat.dayWord(next.startAtMs, now);
            SpannableString line = new SpannableString(day + " " + WidgetFormat.clock(next.startAtMs) + " " + (next.opponentName != null ? "vs " + next.opponentName : next.title));
            line.setSpan(new StyleSpan(Typeface.BOLD), 0, day.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            rv.setTextViewText(R.id.c_next, line);
        }
        rv.setOnClickPendingIntent(R.id.w_root, openApp(context, null, 30));
        return rv;
    }

    private static RemoteViews squareSchedule(Context context, WidgetModel.Schedule s, long now) {
        RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.widget_square_schedule);
        rv.setTextViewText(R.id.sc_day, WidgetFormat.dayWord(s.startAtMs, now));
        rv.setTextViewText(R.id.sc_time, WidgetFormat.clock(s.startAtMs));
        rv.setTextViewText(R.id.sc_title, s.opponentName != null ? "vs " + s.opponentName : s.title);
        String sub = scheduleSub(s);
        rv.setTextViewText(R.id.sc_league, sub == null ? "" : sub);
        place(context, rv, R.id.sc_place_box, R.id.sc_place, s.placeName);
        rv.setOnClickPendingIntent(R.id.w_root, openApp(context, null, 31));
        return rv;
    }

    /** 경기는 리그·대회 이름, 훈련·모임은 참석 인원. */
    private static String scheduleSub(WidgetModel.Schedule s) {
        if (s.competitionName != null) return s.competitionName;
        return s.capacity > 0 ? s.goingCount + "/" + s.capacity + "명 참석" : null;
    }

    // ── 아무것도 없음 ───────────────────────────────────────────────────────────

    private static RemoteViews mediumEmpty(Context context, WidgetPlan plan) {
        RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.widget_medium_empty);
        WidgetModel.LastResult r = plan.lastResult;
        rv.setTextViewText(R.id.e_head, r == null ? "팀밋" : r.teamName);
        rv.setViewVisibility(R.id.e_last_box, r == null ? View.GONE : View.VISIBLE);
        if (r != null) {
            rv.setTextViewText(R.id.e_last, r.teamName + " " + r.mine + ":" + r.opponent);
            rv.setTextViewText(R.id.e_word, WidgetFormat.resultWord(r.result));
        }
        rv.setOnClickPendingIntent(R.id.e_find, openApp(context, "/matches", 41));
        rv.setOnClickPendingIntent(R.id.w_root, openApp(context, null, 40));
        return rv;
    }

    private static RemoteViews squareEmpty(Context context, WidgetPlan plan) {
        RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.widget_square_empty);
        WidgetModel.LastResult r = plan.lastResult;
        rv.setTextViewText(R.id.se_head, r == null ? "팀밋" : r.teamName);
        rv.setViewVisibility(R.id.se_last_box, r == null ? View.GONE : View.VISIBLE);
        if (r != null) {
            rv.setTextViewText(R.id.se_last, "지난 경기 " + r.mine + ":" + r.opponent);
            rv.setTextViewText(R.id.se_word, WidgetFormat.resultWord(r.result));
        }
        rv.setOnClickPendingIntent(R.id.w_root, openApp(context, null, 42));
        return rv;
    }

    // ── 알림 카드(잠금화면·알림창) ──────────────────────────────────────────────

    /** 경기 실시간 카드. 접힌 모양은 두 줄, 펼친 모양은 위젯처럼 마크·큰 점수·장소. 윗줄 글자·시계는 위젯과 같다. */
    static RemoteViews card(Context context, WidgetModel.Live live, long now, Map<String, Bitmap> logos, boolean expanded) {
        RemoteViews rv = new RemoteViews(context.getPackageName(), expanded ? R.layout.notification_live_big : R.layout.notification_live_small);
        Header header = header(live, now);
        rv.setImageViewResource(R.id.n_dot, dot(header));
        clock(rv, R.id.n_clock, header);
        String opponent = live.opponentName == null ? "상대팀" : live.opponentName;
        if (!expanded) {
            // 시안의 실시간 카드는 끝난 경기에 점을 두지 않는다.
            rv.setViewVisibility(R.id.n_dot, "ENDED".equals(live.state) ? View.GONE : View.VISIBLE);
            rv.setTextViewText(R.id.n_head, header.text);
            String score = live.scoreVisible() ? live.mine + " : " + live.opponent : "vs";
            rv.setTextViewText(R.id.n_line, live.teamName + "  " + score + "  " + opponent);
            return rv;
        }
        // 펼친 카드(시안): 상태만 색을 입히고, 리그·장소는 오른쪽, 구간·시간은 아랫줄.
        boolean ended = "ENDED".equals(live.state);
        rv.setViewVisibility(R.id.n_dot, header.amber || ended ? View.GONE : View.VISIBLE);
        rv.setTextViewText(R.id.n_head, ended ? "종료" : header.amber ? header.shortText : "LIVE");
        rv.setTextColor(R.id.n_head, ended ? 0xFFFFFFFF : header.amber ? 0xFFFFC266 : 0xFFFF8A82);
        String league = live.competitionName == null || live.competitionName.isEmpty() ? "팀 매치" : live.competitionName;
        rv.setTextViewText(R.id.n_meta, live.venueName == null ? league : league + " · " + live.venueName);
        rv.setViewVisibility(R.id.n_bar, ended ? View.VISIBLE : View.GONE);
        rv.setTextViewText(R.id.n_foot, cardFoot(live, now));
        rv.setTextViewText(R.id.n_score, live.scoreVisible() ? fadedColon(live.mine, live.opponent) : "vs");
        logo(rv, R.id.n_logo1, logos.get(live.teamLogoUrl));
        logo(rv, R.id.n_logo2, logos.get(live.opponentLogoUrl));
        rv.setTextViewText(R.id.n_name1, live.teamName);
        rv.setTextViewText(R.id.n_name2, opponent);
        return rv;
    }

    /** 실시간 카드 아랫줄 글자. 흐르는 시계는 옆의 Chronometer 가 맡고, 멈춘 시간은 여기 붙인다. */
    private static String cardFoot(WidgetModel.Live live, long now) {
        WidgetModel.Period p = live.period;
        if ("ENDED".equals(live.state)) return live.hasPenalties ? "승부차기 " + live.penaltyMine + " : " + live.penaltyOpponent : "경기 종료";
        if (p != null && "HALFTIME".equals(p.phase)) return "휴식";
        if (p == null) return live.startedAtMs >= 0 ? WidgetFormat.clock(live.startedAtMs) + " 시작" : "경기 중";
        long elapsed = WidgetFormat.elapsedMs(p, now);
        boolean paused = "PAUSED".equals(live.state) || "PAUSED".equals(p.phase);
        return WidgetFormat.periodName(p.number) + (paused && elapsed >= 0 ? " " + WidgetFormat.minuteMark(elapsed) : "");
    }

    /** 응답 대기·응답 완료·다음 일정 카드. 접힌 모양은 경기 카드와 같은 두 줄. */
    static RemoteViews scheduleCard(Context context, ScheduleCardPolicy.Card card, long now, boolean expanded) {
        WidgetModel.Schedule s = card.schedule;
        boolean pending = card.kind == ScheduleCardPolicy.Kind.PENDING;
        boolean next = card.kind == ScheduleCardPolicy.Kind.NEXT;
        String head = pending ? "응답 대기" : next ? "다음 일정" : "응답 완료";
        String remaining = pending ? WidgetFormat.remaining(ScheduleCardPolicy.deadline(s), now) : "";
        String title = whenAndTitle(s, now);
        if (next && s.opponentName != null) title = WidgetFormat.clock(s.startAtMs) + " vs " + s.opponentName;
        String saved = card.status == null ? "" : "✓ " + WidgetFormat.savedMessage(card.status);
        if (!expanded) {
            RemoteViews small = new RemoteViews(context.getPackageName(), R.layout.notification_live_small);
            small.setViewVisibility(R.id.n_dot, View.GONE);
            small.setViewVisibility(R.id.n_clock, View.GONE);
            small.setTextViewText(R.id.n_head, pending ? head + " · " + remaining : next ? head + " · " + WidgetFormat.dayWord(s.startAtMs, now) : head);
            small.setTextViewText(R.id.n_line, saved.isEmpty() ? title + (s.placeName == null ? "" : " · " + s.placeName) : saved);
            return small;
        }
        RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.notification_schedule_big);
        rv.setTextViewText(R.id.sn_head, head);
        rv.setTextColor(R.id.sn_head, pending ? 0xFFFFC266 : next ? 0xFF9CC4FF : 0xFF6FE0A8);
        rv.setTextViewText(R.id.sn_right, remaining);
        rv.setTextViewText(R.id.sn_title, pending && s.placeName != null ? title + " · " + s.placeName : title);
        show(rv, R.id.sn_ring_box, pending && s.capacity > 0);
        if (pending && s.capacity > 0) {
            rv.setProgressBar(R.id.sn_ring, 100, Math.min(100, s.goingCount * 100 / s.capacity), false);
            SpannableString count = new SpannableString(s.goingCount + "/" + s.capacity);
            count.setSpan(new RelativeSizeSpan(0.7f), String.valueOf(s.goingCount).length(), count.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            rv.setTextViewText(R.id.sn_count, count);
        }
        show(rv, R.id.sn_dday, next);
        if (next) rv.setTextViewText(R.id.sn_dday, WidgetFormat.dDay(s.startAtMs, now));
        StringBuilder foot = new StringBuilder();
        if (next) {
            if (s.competitionName != null) foot.append(s.competitionName);
            if (s.placeName != null) foot.append(foot.length() > 0 ? " · " : "").append(s.placeName);
        }
        show(rv, R.id.sn_foot, foot.length() > 0);
        rv.setTextViewText(R.id.sn_foot, foot);
        show(rv, R.id.sn_buttons, pending);
        if (pending) {
            rv.setOnClickPendingIntent(R.id.sn_yes, cardRespond(context, s.scheduleId, "GOING"));
            rv.setOnClickPendingIntent(R.id.sn_no, cardRespond(context, s.scheduleId, "NOT_GOING"));
        }
        boolean answered = card.kind == ScheduleCardPolicy.Kind.ANSWERED;
        show(rv, R.id.sn_title, !answered);
        show(rv, R.id.sn_saved, answered);
        show(rv, R.id.sn_again, answered);
        if (answered) {
            rv.setTextViewText(R.id.sn_saved, saved);
            Intent again = new Intent(context, WidgetActionReceiver.class).setAction(ScheduleCard.ACTION_REOPEN).putExtra(EXTRA_SCHEDULE_ID, s.scheduleId);
            rv.setOnClickPendingIntent(R.id.sn_again, PendingIntent.getBroadcast(context, ("again" + s.scheduleId).hashCode(), again,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        }
        return rv;
    }

    private static void show(RemoteViews rv, int id, boolean visible) {
        rv.setViewVisibility(id, visible ? View.VISIBLE : View.GONE);
    }

    /** 위젯 버튼과 요청 번호를 나눠, 카드에서 누른 것만 「응답 완료」 카드로 이어지게 한다. */
    private static PendingIntent cardRespond(Context context, String scheduleId, String status) {
        Intent intent = new Intent(context, WidgetActionReceiver.class).setAction(ACTION_RESPOND).putExtra(EXTRA_SCHEDULE_ID, scheduleId)
            .putExtra(EXTRA_STATUS, status).putExtra(EXTRA_FROM_CARD, true);
        return PendingIntent.getBroadcast(context, ("card" + scheduleId + status).hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    // ── 공통 ───────────────────────────────────────────────────────────────────

    private static String whenAndTitle(WidgetModel.Schedule s, long now) {
        String day = WidgetFormat.dayWord(s.startAtMs, now);
        return ("오늘".equals(day) ? "" : day + " ") + WidgetFormat.clock(s.startAtMs) + " " + s.title;
    }

    private static void logo(RemoteViews rv, int id, Bitmap bitmap) {
        if (bitmap == null) {
            rv.setViewVisibility(id, View.INVISIBLE);
            return;
        }
        rv.setViewVisibility(id, View.VISIBLE);
        rv.setImageViewBitmap(id, bitmap);
    }

    /** 장소가 있으면 📍 장소를 보이고, 누르면 지도 앱으로 연결한다. 없으면 통째로 숨긴다. */
    private static void place(Context context, RemoteViews rv, int boxId, int textId, String placeName) {
        if (placeName == null) {
            rv.setViewVisibility(boxId, View.GONE);
            return;
        }
        rv.setViewVisibility(boxId, View.VISIBLE);
        rv.setTextViewText(textId, placeName);
        Intent map = new Intent(Intent.ACTION_VIEW, Uri.parse("geo:0,0?q=" + Uri.encode(placeName)));
        rv.setOnClickPendingIntent(boxId, PendingIntent.getActivity(context, placeName.hashCode(), map, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
    }

    static PendingIntent openApp(Context context, String route, int requestCode) {
        Intent intent = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (route != null) intent.putExtra(TeameetMessagingService.EXTRA_ROUTE, route);
        return PendingIntent.getActivity(context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent respond(Context context, String scheduleId, String status) {
        Intent intent = new Intent(context, WidgetActionReceiver.class).setAction(ACTION_RESPOND).putExtra(EXTRA_SCHEDULE_ID, scheduleId).putExtra(EXTRA_STATUS, status);
        return PendingIntent.getBroadcast(context, (scheduleId + status).hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
