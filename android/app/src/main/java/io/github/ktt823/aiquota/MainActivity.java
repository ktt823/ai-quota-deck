package io.github.ktt823.aiquota;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.IOException;
import org.json.JSONException;

/** Shows the hub's own phone page, and asks for the hub's address first. */
public final class MainActivity extends Activity {
    private WebView page;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (Hub.address(this) == null) showSetup();
        else showPage();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (page != null) page.onResume();
        // Opening the app is the moment to bring the widget up to date as well.
        new Thread(() -> {
            Hub.refresh(getApplicationContext());
            QuotaWidget.show(getApplicationContext());
        }).start();
    }

    @Override
    protected void onPause() {
        // The page stops asking for new figures while hidden.
        if (page != null) page.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        show(null);
        super.onDestroy();
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        menu.add(R.string.refresh).setIcon(R.drawable.ic_refresh)
                .setShowAsActionFlags(MenuItem.SHOW_AS_ACTION_ALWAYS)
                .setOnMenuItemClickListener(item -> {
                    if (Hub.address(this) != null) showPage();
                    return true;
                });
        menu.add(R.string.address).setOnMenuItemClickListener(item -> {
            showSetup();
            return true;
        });
        return true;
    }

    /** Replaces the screen, and lets go of a page that was on it. */
    private void show(View view) {
        if (page != null && page != view) {
            page.destroy();
            page = null;
        }
        if (view != null) setContentView(view);
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void showPage() {
        String address = Hub.address(this);
        WebView web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.page));
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri target = request.getUrl();
                return !"http".equals(target.getScheme()) || !address.equals(target.getAuthority());
            }

            @Override
            public void onReceivedError(
                    WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame() && view == page) showUnreachable();
            }
        });
        show(web);
        page = web;
        web.loadUrl("http://" + address + "/");
    }

    private void showUnreachable() {
        LinearLayout column = column();
        column.addView(text(getString(R.string.unreachable)));
        column.addView(button(R.string.retry, view -> showPage()));
        column.addView(button(R.string.change_address, view -> showSetup()));
        show(column);
    }

    private void showSetup() {
        EditText input = new EditText(this);
        input.setHint(R.string.address_hint);
        input.setSingleLine();
        input.setInputType(EditorInfo.TYPE_CLASS_TEXT | EditorInfo.TYPE_TEXT_VARIATION_URI);
        input.setText(Hub.address(this));
        TextView note = text("");
        Button save = button(R.string.save, null);
        save.setOnClickListener(view -> save(input.getText().toString(), save, note));

        LinearLayout column = column();
        column.addView(text(getString(R.string.address_help)));
        column.addView(input);
        column.addView(save);
        column.addView(note);
        show(column);
    }

    /** Saves the address once a hub has answered there. */
    private void save(String typed, Button save, TextView note) {
        String address = Hub.normalize(typed);
        if (address == null) {
            note.setText("位址格式不正確，例如 100.101.102.103");
            return;
        }
        save.setEnabled(false);
        note.setText(R.string.connecting);
        new Thread(() -> {
            String problem = null;
            try {
                Hub.read(address);
            } catch (IOException error) {
                problem = getString(R.string.unreachable);
            } catch (JSONException error) {
                problem = "這個位址不是 AI 額度中心";
            }
            if (problem == null) {
                Hub.setAddress(getApplicationContext(), address);
                Hub.refresh(getApplicationContext());
                QuotaWidget.show(getApplicationContext());
            }
            String message = problem;
            runOnUiThread(() -> {
                if (isDestroyed()) return;
                if (message == null) {
                    showPage();
                } else {
                    save.setEnabled(true);
                    note.setText(message);
                }
            });
        }).start();
    }

    private LinearLayout column() {
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setGravity(Gravity.CENTER_HORIZONTAL);
        int margin = dp(24);
        column.setPadding(margin, margin, margin, margin);
        return column;
    }

    private TextView text(String content) {
        TextView view = new TextView(this);
        view.setText(content);
        view.setTextColor(getColor(R.color.text));
        view.setTextSize(16);
        view.setPadding(0, dp(8), 0, dp(8));
        return view;
    }

    private Button button(int label, View.OnClickListener action) {
        Button button = new Button(this);
        button.setText(label);
        button.setOnClickListener(action);
        return button;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
