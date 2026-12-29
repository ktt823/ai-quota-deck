package io.github.ktt823.aiquota;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.widget.RemoteViews;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;

public final class QuotaWidget extends AppWidgetProvider {
    private static final String REFRESH = "io.github.ktt823.aiquota.REFRESH";
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("HH:mm");
    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("M/d");

    @Override
    public void onEnabled(Context context) {
        RefreshJob.schedule(context);
    }

    @Override
    public void onDisabled(Context context) {
        RefreshJob.cancel(context);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        // Also runs after an update of the app, which clears its scheduled jobs.
        RefreshJob.schedule(context);
        refresh(context);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (REFRESH.equals(intent.getAction())) refresh(context);
        else super.onReceive(context, intent);
    }

    private void refresh(Context context) {
        show(context);
        PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                Hub.refresh(context);
                show(context);
            } finally {
                if (pending != null) pending.finish();
            }
        }).start();
    }

    /** Draws every placed widget from the last answer. */
    static void show(Context context) {
        AppWidgetManager.getInstance(context).updateAppWidget(
                new ComponentName(context, QuotaWidget.class),
                views(context, Instant.now().getEpochSecond()));
    }

    static RemoteViews views(Context context, long now) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget);
        views.setOnClickPendingIntent(android.R.id.background, PendingIntent.getActivity(
                context, 0, new Intent(context, MainActivity.class), PendingIntent.FLAG_IMMUTABLE));
        views.setOnClickPendingIntent(R.id.refresh, PendingIntent.getBroadcast(
                context, 0, new Intent(context, QuotaWidget.class).setAction(REFRESH),
                PendingIntent.FLAG_IMMUTABLE));

        List<Quota> quotas = Quota.parse(Hub.last(context), now);
        views.setTextViewText(R.id.title, title(context, quotas));
        views.removeAllViews(R.id.rows);
        for (Quota quota : quotas) views.addView(R.id.rows, row(context, quota, now));

        boolean empty = quotas.isEmpty();
        views.setViewVisibility(R.id.rows, empty ? View.GONE : View.VISIBLE);
        views.setViewVisibility(R.id.message, empty ? View.VISIBLE : View.GONE);
        views.setTextViewText(R.id.message, context.getString(
                Hub.address(context) == null ? R.string.tap_to_set_up : R.string.no_data));
        return views;
    }

    private static String title(Context context, List<Quota> quotas) {
        String title = context.getString(R.string.widget_name);
        long latest = quotas.stream().mapToLong(quota -> quota.observedAt).max().orElse(0);
        if (latest > 0) title += " · " + at(latest).format(TIME) + " 更新";
        if (Hub.address(context) != null && !Hub.reachable(context)) title += " · 連不到 Mac";
        return title;
    }

    private static RemoteViews row(Context context, Quota quota, long now) {
        RemoteViews row = new RemoteViews(context.getPackageName(), R.layout.widget_row);
        row.setImageViewResource(R.id.logo, logo(quota.provider));
        row.setContentDescription(R.id.logo, quota.provider);
        row.setFloat(R.id.row, "setAlpha", quota.isOld(now) ? 0.5f : 1f);
        fill(row, quota.session, R.id.session_value, R.id.session_reset, now);
        fill(row, quota.weekly, R.id.weekly_value, R.id.weekly_reset, now);
        return row;
    }

    private static void fill(RemoteViews row, Quota.Window window, int value, int reset, long now) {
        row.setTextViewText(value, window == null ? "—" : window.left() + "%");
        row.setColor(value, "setTextColor", window == null ? R.color.sub : color(window.tone(now)));
        // An unused window has no meaningful reset time yet.
        boolean timed = window != null && window.resetsAt > 0 && window.used > 0;
        row.setTextViewText(reset, timed ? when(window.resetsAt, now) : "");
    }

    /** A time today, a date otherwise. */
    static String when(long moment, long now) {
        LocalDate today = at(now).toLocalDate();
        ZonedDateTime time = at(moment);
        return time.format(time.toLocalDate().equals(today) || moment - now < 43_200 ? TIME : DAY);
    }

    private static ZonedDateTime at(long moment) {
        return Instant.ofEpochSecond(moment).atZone(ZoneId.systemDefault());
    }

    private static int color(Quota.Tone tone) {
        switch (tone) {
            case CRITICAL: return R.color.critical;
            case WARNING: return R.color.warning;
            default: return R.color.ok;
        }
    }

    private static int logo(String provider) {
        switch (provider) {
            case "claude": return R.drawable.claude;
            case "codex": return R.drawable.codex;
            case "antigravity": return R.drawable.antigravity;
            default: return R.drawable.gemini;
        }
    }
}
