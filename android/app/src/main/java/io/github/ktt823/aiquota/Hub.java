package io.github.ktt823.aiquota;

import android.content.Context;
import android.content.SharedPreferences;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

/** The Mac quota hub: its address, and the last answer it gave. */
final class Hub {
    private static final int DEFAULT_PORT = 8787;
    private static final int TIMEOUT_MS = 4_000;
    private static final int MAX_BYTES = 512 * 1024;
    private static final Pattern TYPED =
            Pattern.compile("(?:http://)?([A-Za-z0-9.-]+)(?::(\\d{1,5}))?/*");

    private Hub() {}

    private static SharedPreferences store(Context context) {
        return context.getSharedPreferences("hub", Context.MODE_PRIVATE);
    }

    /** {@code host:port} from what was typed or pasted; null when it is not an address. */
    static String normalize(String typed) {
        Matcher match = TYPED.matcher(typed.trim());
        if (!match.matches()) return null;
        int port = match.group(2) == null ? DEFAULT_PORT : Integer.parseInt(match.group(2));
        return port < 1 || port > 65_535 ? null : match.group(1) + ":" + port;
    }

    static String address(Context context) {
        return store(context).getString("address", null);
    }

    static void setAddress(Context context, String address) {
        store(context).edit().putString("address", address).apply();
    }

    static boolean reachable(Context context) {
        return store(context).getBoolean("reachable", true);
    }

    static JSONObject last(Context context) {
        try {
            return new JSONObject(store(context).getString("snapshot", "{}"));
        } catch (JSONException error) {
            return new JSONObject();
        }
    }

    /** Asks the hub and remembers the answer. Call it off the main thread. */
    static boolean refresh(Context context) {
        String address = address(context);
        if (address == null) return false;
        SharedPreferences.Editor edit = store(context).edit();
        boolean reached = false;
        try {
            edit.putString("snapshot", read(address));
            reached = true;
        } catch (IOException | JSONException error) {
            // Normal while Tailscale is off: the widget keeps the last figures.
        }
        edit.putBoolean("reachable", reached).apply();
        return reached;
    }

    static String read(String address) throws IOException, JSONException {
        HttpURLConnection connection =
                (HttpURLConnection) new URL("http://" + address + "/quota.json").openConnection();
        connection.setConnectTimeout(TIMEOUT_MS);
        connection.setReadTimeout(TIMEOUT_MS);
        connection.setInstanceFollowRedirects(false);
        connection.setUseCaches(false);
        try {
            if (connection.getResponseCode() != 200) throw new IOException("unexpected status");
            ByteArrayOutputStream body = new ByteArrayOutputStream();
            try (InputStream stream = connection.getInputStream()) {
                byte[] part = new byte[8_192];
                for (int count; (count = stream.read(part)) > 0; ) {
                    body.write(part, 0, count);
                    if (body.size() > MAX_BYTES) throw new IOException("answer too long");
                }
            }
            String text = new String(body.toByteArray(), StandardCharsets.UTF_8);
            JSONObject snapshot = new JSONObject(text);
            if (snapshot.optInt("version") != 1) throw new JSONException("not a quota hub");
            snapshot.getJSONObject("providers");
            return text;
        } finally {
            connection.disconnect();
        }
    }
}
