package kr.co.teameet;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * `GET /api/v1/widget/home` 응답을 읽은 값. 화면 판단은 {@link WidgetPlan}, 글자 만들기는 {@link WidgetFormat} 이 한다.
 * 읽을 수 없는 항목은 건너뛰고(위젯은 일부가 비어도 그려야 한다), 응답 전체가 깨졌을 때만 {@link JSONException}.
 */
final class WidgetModel {
    static final class Period {
        final int number;
        /** RUNNING · HALFTIME · PAUSED */
        final String phase;
        final long startedAtMs;
        final long pausedMs;
        final long pausedAtMs;
        final long restStartedAtMs;

        Period(int number, String phase, long startedAtMs, long pausedMs, long pausedAtMs, long restStartedAtMs) {
            this.number = number;
            this.phase = phase;
            this.startedAtMs = startedAtMs;
            this.pausedMs = pausedMs;
            this.pausedAtMs = pausedAtMs;
            this.restStartedAtMs = restStartedAtMs;
        }
    }

    /** 팀 파울(지금 구간)과 카드 장수. 우리 팀 기준, 점수를 가린 경기·옛 서버는 Live.stats 가 null. */
    static final class Stats {
        final int foulsMine, foulsOpponent, yellowMine, yellowOpponent, redMine, redOpponent;

        Stats(int foulsMine, int foulsOpponent, int yellowMine, int yellowOpponent, int redMine, int redOpponent) {
            this.foulsMine = foulsMine;
            this.foulsOpponent = foulsOpponent;
            this.yellowMine = yellowMine;
            this.yellowOpponent = yellowOpponent;
            this.redMine = redMine;
            this.redOpponent = redOpponent;
        }
    }

    static final class Live {
        final String gameId;
        final String teamName;
        final String teamLogoUrl;
        final String opponentName;
        final String opponentLogoUrl;
        final String competitionName;
        final String venueName;
        /** LIVE · PAUSED · ENDED(방금 끝남) */
        final String state;
        /** 점수를 가린 경기는 -1. */
        final int mine;
        final int opponent;
        final boolean hasPenalties;
        final int penaltyMine;
        final int penaltyOpponent;
        final Period period;
        final Stats stats;
        /** 끝난 경기(ENDED)의 공식 결과 확정 시각(ms), 모르면 -1. 알림 카드를 거두는 기준이다. */
        final long endedAtMs;
        /** 경기 시작(예정) 시각(ms), 모르면 -1. 경기 시계가 없는 팀 매치에서 시작 시각을 보여 주는 데 쓴다. */
        final long startedAtMs;

        Live(String gameId, String teamName, String teamLogoUrl, String opponentName, String opponentLogoUrl, String competitionName,
             String venueName, String state, int mine, int opponent, boolean hasPenalties, int penaltyMine, int penaltyOpponent,
             Period period, Stats stats) {
            this(gameId, teamName, teamLogoUrl, opponentName, opponentLogoUrl, competitionName, venueName, state, mine, opponent,
                hasPenalties, penaltyMine, penaltyOpponent, period, stats, -1, -1);
        }

        Live(String gameId, String teamName, String teamLogoUrl, String opponentName, String opponentLogoUrl, String competitionName,
             String venueName, String state, int mine, int opponent, boolean hasPenalties, int penaltyMine, int penaltyOpponent,
             Period period, Stats stats, long endedAtMs, long startedAtMs) {
            this.gameId = gameId;
            this.teamName = teamName;
            this.teamLogoUrl = teamLogoUrl;
            this.opponentName = opponentName;
            this.opponentLogoUrl = opponentLogoUrl;
            this.competitionName = competitionName;
            this.venueName = venueName;
            this.state = state;
            this.mine = mine;
            this.opponent = opponent;
            this.hasPenalties = hasPenalties;
            this.penaltyMine = penaltyMine;
            this.penaltyOpponent = penaltyOpponent;
            this.period = period;
            this.stats = stats;
            this.endedAtMs = endedAtMs;
            this.startedAtMs = startedAtMs;
        }

        boolean scoreVisible() {
            return mine >= 0 && opponent >= 0;
        }
    }

    static final class Schedule {
        final String scheduleId;
        final String teamName;
        final String teamLogoUrl;
        final String title;
        /** TRAINING · MATCH · EVENT … */
        final String type;
        final long startAtMs;
        final long rsvpDeadlineAtMs;
        final String placeName;
        final String opponentName;
        final String opponentLogoUrl;
        final String competitionName;
        final int goingCount;
        final int capacity;
        final boolean canRespond;
        /** 내 응답(GOING·NOT_GOING·MAYBE·WAITLISTED), 아직이면 null. */
        String myResponse;

        Schedule(String scheduleId, String teamName, String teamLogoUrl, String title, String type, long startAtMs, long rsvpDeadlineAtMs,
                 String placeName, String opponentName, String opponentLogoUrl, String competitionName, int goingCount, int capacity,
                 boolean canRespond) {
            this.scheduleId = scheduleId;
            this.teamName = teamName;
            this.teamLogoUrl = teamLogoUrl;
            this.title = title;
            this.type = type;
            this.startAtMs = startAtMs;
            this.rsvpDeadlineAtMs = rsvpDeadlineAtMs;
            this.placeName = placeName;
            this.opponentName = opponentName;
            this.opponentLogoUrl = opponentLogoUrl;
            this.competitionName = competitionName;
            this.goingCount = goingCount;
            this.capacity = capacity;
            this.canRespond = canRespond;
        }
    }

    static final class LastResult {
        final String teamName;
        final String opponentName;
        final int mine;
        final int opponent;
        /** WIN · DRAW · LOSE */
        final String result;

        LastResult(String teamName, String opponentName, int mine, int opponent, String result) {
            this.teamName = teamName;
            this.opponentName = opponentName;
            this.mine = mine;
            this.opponent = opponent;
            this.result = result;
        }
    }

    final long generatedAtMs;
    final List<Live> live;
    final LastResult lastResult;
    final int pendingCount;
    final List<Schedule> pending;
    final List<Schedule> schedules;

    private WidgetModel(long generatedAtMs, List<Live> live, LastResult lastResult, int pendingCount, List<Schedule> pending, List<Schedule> schedules) {
        this.generatedAtMs = generatedAtMs;
        this.live = live;
        this.lastResult = lastResult;
        this.pendingCount = pendingCount;
        this.pending = pending;
        this.schedules = schedules;
    }

    static WidgetModel empty(long nowMs) {
        return new WidgetModel(nowMs, Collections.emptyList(), null, 0, Collections.emptyList(), Collections.emptyList());
    }

    static WidgetModel parse(String json) throws JSONException {
        JSONObject root = new JSONObject(json);
        JSONObject data = root.has("data") && !root.isNull("data") ? root.getJSONObject("data") : root;
        List<Live> live = new ArrayList<>();
        JSONArray liveArray = data.optJSONArray("live");
        for (int i = 0; liveArray != null && i < liveArray.length(); i++) {
            JSONObject o = liveArray.optJSONObject(i);
            if (o != null) live.add(readLive(o));
        }
        JSONObject last = data.optJSONObject("lastResult");
        return new WidgetModel(
            millis(data, "generatedAt", System.currentTimeMillis()),
            live,
            last == null ? null : readLastResult(last),
            data.optInt("pendingCount", 0),
            readSchedules(data.optJSONArray("pending")),
            readSchedules(data.optJSONArray("schedules")));
    }

    private static Live readLive(JSONObject o) {
        JSONObject score = o.optJSONObject("score");
        JSONObject penalties = o.optJSONObject("penalties");
        return new Live(
            o.optString("gameId"),
            o.optString("teamName"),
            str(o, "teamLogoUrl"),
            str(o, "opponentName"),
            str(o, "opponentLogoUrl"),
            str(o, "competitionName"),
            str(o, "venueName"),
            o.optString("state", "LIVE"),
            score == null ? -1 : score.optInt("mine", -1),
            score == null ? -1 : score.optInt("opponent", -1),
            penalties != null,
            penalties == null ? 0 : penalties.optInt("mine", 0),
            penalties == null ? 0 : penalties.optInt("opponent", 0),
            readPeriod(o.optJSONObject("period")),
            readStats(o.optJSONObject("stats")),
            millis(o, "endedAt", -1),
            millis(o, "startedAt", -1));
    }

    private static Stats readStats(JSONObject o) {
        if (o == null) return null;
        JSONObject fouls = o.optJSONObject("fouls"), yellow = o.optJSONObject("yellow"), red = o.optJSONObject("red");
        if (fouls == null || yellow == null || red == null) return null;
        return new Stats(fouls.optInt("mine", 0), fouls.optInt("opponent", 0), yellow.optInt("mine", 0), yellow.optInt("opponent", 0), red.optInt("mine", 0), red.optInt("opponent", 0));
    }

    private static Period readPeriod(JSONObject p) {
        if (p == null) return null;
        return new Period(p.optInt("number", 1), p.optString("phase", "RUNNING"), millis(p, "startedAt", -1), p.optLong("pausedMs", 0), millis(p, "pausedAt", -1), millis(p, "restStartedAt", -1));
    }

    private static List<Schedule> readSchedules(JSONArray array) {
        List<Schedule> list = new ArrayList<>();
        for (int i = 0; array != null && i < array.length(); i++) {
            JSONObject o = array.optJSONObject(i);
            if (o != null) list.add(readSchedule(o));
        }
        return list;
    }

    static Schedule readSchedule(JSONObject o) {
        Schedule schedule = new Schedule(
            o.optString("scheduleId"), o.optString("teamName"), str(o, "teamLogoUrl"), o.optString("title"), o.optString("type"),
            millis(o, "startAt", -1), millis(o, "rsvpDeadlineAt", -1), str(o, "placeName"), str(o, "opponentName"), str(o, "opponentLogoUrl"),
            str(o, "competitionName"), o.optInt("goingCount", 0), o.optInt("capacity", 0), o.optBoolean("canRespond", false));
        schedule.myResponse = str(o, "myResponse");
        return schedule;
    }

    /** 응답 목록·일정 목록에서 그 일정의 원본 JSON. 없으면 null. */
    static JSONObject findSchedule(String json, String scheduleId) throws JSONException {
        JSONObject root = new JSONObject(json);
        JSONObject data = root.has("data") && !root.isNull("data") ? root.getJSONObject("data") : root;
        for (String list : new String[] {"pending", "schedules"}) {
            JSONArray array = data.optJSONArray(list);
            for (int i = 0; array != null && i < array.length(); i++) {
                JSONObject o = array.optJSONObject(i);
                if (o != null && scheduleId.equals(o.optString("scheduleId"))) return o;
            }
        }
        return null;
    }

    private static LastResult readLastResult(JSONObject o) {
        JSONObject score = o.optJSONObject("score");
        return new LastResult(o.optString("teamName"), str(o, "opponentName"), score == null ? 0 : score.optInt("mine", 0), score == null ? 0 : score.optInt("opponent", 0), o.optString("result", "DRAW"));
    }

    private static String str(JSONObject o, String key) {
        if (!o.has(key) || o.isNull(key)) return null;
        String value = o.optString(key, "").trim();
        return value.isEmpty() ? null : value;
    }

    private static long millis(JSONObject o, String key, long fallback) {
        String value = str(o, key);
        if (value == null) return fallback;
        try {
            return Instant.parse(value).toEpochMilli();
        } catch (RuntimeException ignored) {
            return fallback;
        }
    }
}
