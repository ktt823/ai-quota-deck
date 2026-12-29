package io.github.ktt823.aiquota;

import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/** What the hub's quota.json says about one provider, reduced to what the widget shows. */
final class Quota {
    static final String[] PROVIDERS = {"claude", "codex", "antigravity", "gemini"};

    private static final long SESSION = 18_000;
    private static final long WEEK = 604_800;
    /** Points of slack before a window counts as ahead of pace, as on the phone page. */
    private static final double PACE_TOLERANCE = 4;
    private static final long OLD_AFTER = 1_800;

    enum Tone { OK, WARNING, CRITICAL }

    static final class Window {
        final double used;
        /** Unix seconds; 0 when the provider gave none. */
        final long resetsAt;
        final long length;

        Window(double used, long resetsAt, long length) {
            this.used = Math.min(100, Math.max(0, used));
            this.resetsAt = resetsAt;
            this.length = length;
        }

        int left() {
            return (int) Math.round(100 - used);
        }

        Tone tone(long now) {
            if (used >= 90) return Tone.CRITICAL;
            boolean ahead = resetsAt > 0
                    && used > (1 - (resetsAt - now) / (double) length) * 100 + PACE_TOLERANCE;
            return used >= 70 || ahead ? Tone.WARNING : Tone.OK;
        }
    }

    final String provider;
    final long observedAt;
    /** Null when the provider reports none, or its period ended since the reading. */
    final Window session;
    final Window weekly;

    private Quota(String provider, long observedAt, Window session, Window weekly) {
        this.provider = provider;
        this.observedAt = observedAt;
        this.session = session;
        this.weekly = weekly;
    }

    boolean isOld(long now) {
        return now - observedAt > OLD_AFTER;
    }

    static List<Quota> parse(JSONObject snapshot, long now) {
        List<Quota> found = new ArrayList<>();
        JSONObject providers = snapshot.optJSONObject("providers");
        if (providers == null) return found;
        for (String id : PROVIDERS) {
            JSONObject entry = providers.optJSONObject(id);
            JSONObject payload = entry == null ? null : entry.optJSONObject("payload");
            if (payload == null) continue;
            found.add(new Quota(id, entry.optLong("observed_at"),
                    current(window(id, payload, SESSION), now), current(window(id, payload, WEEK), now)));
        }
        return found;
    }

    private static Window current(Window window, long now) {
        return window == null || (window.resetsAt > 0 && window.resetsAt <= now) ? null : window;
    }

    private static Window window(String id, JSONObject payload, long length) {
        boolean session = length == SESSION;
        switch (id) {
            case "claude":
                return claude(payload.optJSONArray("limits"), session ? "session" : "weekly_all", length);
            case "gemini":
                String suffix = session ? "5h" : "7d";
                double ratio = payload.optDouble("ratio" + suffix);
                return Double.isNaN(ratio)
                        ? null : new Window(ratio * 100, payload.optLong("resetTime" + suffix), length);
            default:
                return listed(payload.optJSONArray("windows"), length);
        }
    }

    private static Window claude(JSONArray limits, String kind, long length) {
        for (int i = 0; limits != null && i < limits.length(); i++) {
            JSONObject limit = limits.optJSONObject(i);
            if (limit == null || !kind.equals(limit.optString("kind"))) continue;
            double used = limit.optDouble("percent");
            if (!Double.isNaN(used)) return new Window(used, time(limit.optString("resets_at")), length);
        }
        return null;
    }

    /** Antigravity has two pools; like the desktop widget, this shows Gemini's. */
    private static Window listed(JSONArray windows, long length) {
        Window first = null;
        for (int i = 0; windows != null && i < windows.length(); i++) {
            JSONObject item = windows.optJSONObject(i);
            if (item == null || item.optLong("window_seconds") != length) continue;
            double used = item.optDouble("percent");
            if (Double.isNaN(used)) continue;
            Window window = new Window(used, item.optLong("resets_at"), length);
            if (item.optString("label").endsWith("Gemini")) return window;
            if (first == null) first = window;
        }
        return first;
    }

    private static long time(String text) {
        try {
            return OffsetDateTime.parse(text).toEpochSecond();
        } catch (DateTimeParseException error) {
            return 0;
        }
    }
}
