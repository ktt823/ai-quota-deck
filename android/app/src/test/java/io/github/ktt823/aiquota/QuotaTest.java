package io.github.ktt823.aiquota;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.TimeZone;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;

@RunWith(RobolectricTestRunner.class)
public class QuotaTest {
    /** 2026-12-30 03:25 in Taipei. */
    private static final long NOW = 1_798_572_300;
    private static final String SNAPSHOT = """
            {"version":1,"problems":{},"providers":{
              "claude":{"version":1,"provider":"claude","observed_at":1798572162,"payload":{"plan_type":"claude_pro","limits":[
                {"kind":"session","percent":7,"resets_at":"2026-12-29T20:00:00+00:00","severity":"normal","scope":null},
                {"kind":"weekly_scoped","percent":99,"resets_at":"2027-01-05T00:00:00+00:00","scope":{"model":{"display_name":"Opus"}}},
                {"kind":"weekly_all","percent":13,"resets_at":"2027-01-05T00:00:00+00:00","severity":"normal","scope":null}]}},
              "gemini":{"version":1,"provider":"gemini","observed_at":1798572236,"payload":{
                "ratio5h":0.02,"resetTime5h":1798580353,"ratio7d":0.00083867,"resetTime7d":1799116753}},
              "codex":{"version":1,"provider":"codex","observed_at":1798572224,"payload":{"plan":"Plus","windows":[
                {"label":"Session (5h)","percent":0.0,"resets_at":1798589351,"window_seconds":18000},
                {"label":"Weekly","percent":18.0,"resets_at":1799115631,"window_seconds":604800}]}},
              "antigravity":{"version":1,"provider":"antigravity","observed_at":1798572226,"payload":{"windows":[
                {"label":"Weekly · Claude+GPT","percent":31.4,"resets_at":1799137572,"window_seconds":604800},
                {"label":"Weekly · Gemini","percent":92.0,"resets_at":1799029996,"window_seconds":604800},
                {"label":"Session (5h) · Gemini","percent":0.0,"resets_at":null,"window_seconds":18000}]}}}}""";

    private final Context context = RuntimeEnvironment.getApplication();

    @Before
    public void taipei() {
        TimeZone.setDefault(TimeZone.getTimeZone("Asia/Taipei"));
    }

    private void remember(String snapshot, boolean reachable) {
        context.getSharedPreferences("hub", Context.MODE_PRIVATE).edit()
                .putString("address", "100.1.2.3:8787").putString("snapshot", snapshot)
                .putBoolean("reachable", reachable).commit();
    }

    @Test
    public void readsEveryProviderTheHubSends() throws JSONException {
        List<Quota> quotas = Quota.parse(new JSONObject(SNAPSHOT), NOW);
        assertEquals(4, quotas.size());
        Quota claude = quotas.get(0);
        assertEquals(93, claude.session.left());
        assertEquals(1_798_574_400, claude.session.resetsAt);
        assertEquals("a per-model limit is not the weekly one", 87, claude.weekly.left());
        assertEquals(82, quotas.get(1).weekly.left());
        assertEquals("Gemini's pool, not Claude+GPT's", 8, quotas.get(2).weekly.left());
        assertEquals(0, quotas.get(2).session.resetsAt);
        assertEquals(98, quotas.get(3).session.left());
        assertEquals(100, quotas.get(3).weekly.left());
    }

    @Test
    public void dropsWindowsThatEndedAndIgnoresNonsense() throws JSONException {
        Quota claude = Quota.parse(new JSONObject(SNAPSHOT), 1_798_574_400).get(0);
        assertNull(claude.session);
        assertEquals(87, claude.weekly.left());
        assertTrue(Quota.parse(new JSONObject("{\"providers\":{\"claude\":7,\"codex\":{}}}"), NOW).isEmpty());
        assertTrue(Quota.parse(new JSONObject(), NOW).isEmpty());
    }

    @Test
    public void coloursMatchThePhonePage() {
        long half = NOW + 9_000;
        assertEquals(Quota.Tone.OK, new Quota.Window(53, half, 18_000).tone(NOW));
        assertEquals(Quota.Tone.WARNING, new Quota.Window(55, half, 18_000).tone(NOW));
        assertEquals(Quota.Tone.WARNING, new Quota.Window(70, NOW + 10, 18_000).tone(NOW));
        assertEquals(Quota.Tone.CRITICAL, new Quota.Window(90, NOW + 10, 18_000).tone(NOW));
    }

    @Test
    public void acceptsAnAddressTheWayPeopleTypeIt() {
        assertEquals("100.1.2.3:8787", Hub.normalize(" 100.1.2.3 "));
        assertEquals("100.1.2.3:8787", Hub.normalize("http://100.1.2.3:8787/"));
        assertEquals("mac.tail1.ts.net:90", Hub.normalize("mac.tail1.ts.net:90"));
        for (String wrong : new String[] {"", "https://x", "a/b", "user@host", "host:0", "host:99999", "a b"}) {
            assertNull(wrong, Hub.normalize(wrong));
        }
    }

    @Test
    public void readsAHubAndKeepsTheLastFiguresWhenItIsGone() throws Exception {
        try (ServerSocket server = new ServerSocket(0, 5, InetAddress.getLoopbackAddress())) {
            String address = "127.0.0.1:" + server.getLocalPort();
            Hub.setAddress(context, address);
            answer(server, SNAPSHOT);
            assertTrue(Hub.refresh(context));
            answer(server, "{\"hello\":1}");
            assertThrows(JSONException.class, () -> Hub.read(address));
        }
        assertEquals(false, Hub.refresh(context));
        assertEquals(false, Hub.reachable(context));
        assertEquals(4, Quota.parse(Hub.last(context), NOW).size());
    }

    /** Serves one request on another thread. */
    private static void answer(ServerSocket server, String text) {
        new Thread(() -> {
            byte[] body = text.getBytes(StandardCharsets.UTF_8);
            String head = "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: " + body.length + "\r\n\r\n";
            try (Socket socket = server.accept()) {
                socket.getInputStream().read(new byte[4_096]);
                socket.getOutputStream().write(head.getBytes(StandardCharsets.UTF_8));
                socket.getOutputStream().write(body);
            } catch (IOException error) {
                throw new UncheckedIOException(error);
            }
        }).start();
    }

    @Test
    public void drawsTheWidget() throws Exception {
        remember(SNAPSHOT, true);
        View widget = draw("widget-light", NOW);
        TextView title = widget.findViewById(R.id.title);
        assertEquals("AI 剩餘額度 · 03:23 更新", title.getText().toString());
        LinearLayout rows = widget.findViewById(R.id.rows);
        assertEquals(4, rows.getChildCount());
        TextView reset = rows.getChildAt(0).findViewById(R.id.session_reset);
        assertEquals("04:00", reset.getText().toString());
        for (int i = 0; i < 4; i++) {
            assertTrue(rows.getChildAt(i).getHeight() >= 24);
        }

        RuntimeEnvironment.setQualifiers("+night");
        draw("widget-dark", NOW);
        remember(SNAPSHOT, false);
        draw("widget-old", NOW + 7_200);
        remember("{}", true);
        draw("widget-empty", NOW);
    }

    @Test
    public void asksForTheAddressFirst() throws Exception {
        MainActivity activity = Robolectric.buildActivity(MainActivity.class).setup().get();
        save(activity.getWindow().getDecorView(), "setup");
    }

    private View draw(String name, long now) throws Exception {
        FrameLayout home = new FrameLayout(context);
        View widget = QuotaWidget.views(context, now).apply(context, home);
        home.addView(widget);
        home.measure(View.MeasureSpec.makeMeasureSpec(640, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(300, View.MeasureSpec.EXACTLY));
        home.layout(0, 0, 640, 300);
        save(home, name);
        return widget;
    }

    /** Pictures for a person to look at, in build/pictures. */
    private static void save(View view, String name) throws Exception {
        Bitmap picture = Bitmap.createBitmap(view.getWidth(), view.getHeight(), Bitmap.Config.ARGB_8888);
        view.draw(new Canvas(picture));
        File folder = new File("build/pictures");
        folder.mkdirs();
        try (FileOutputStream file = new FileOutputStream(new File(folder, name + ".png"))) {
            picture.compress(Bitmap.CompressFormat.PNG, 100, file);
        }
    }
}
