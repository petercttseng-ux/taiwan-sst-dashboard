package tw.sst.dashboard;

import android.app.Activity;
import android.content.*;
import android.graphics.Color;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.Locale;
import java.util.concurrent.*;

public class MainActivity extends Activity {
    static final String ROOT = "https://petercttseng-ux.github.io/taiwan-sst-dashboard/";
    static final int BLUE = 0xff075d88;
    final Handler main = new Handler(Looper.getMainLooper());
    final ExecutorService worker = Executors.newSingleThreadExecutor();
    final Button[] tabs = new Button[3];
    final WebView[] pages = new WebView[3];
    final Runnable tick = new Runnable() {
        public void run() {
            if (selected == 1) update();
            main.postDelayed(this, 900000);
        }
    };
    FrameLayout content;
    SharedPreferences prefs;
    int selected;
    boolean loading;
    String message = "";

    int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }
    LinearLayout column() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        return box;
    }
    Button button(String text, Runnable action) {
        Button b = new Button(this);
        b.setAllCaps(false);
        b.setText(text);
        b.setTextSize(14);
        b.setPadding(0,0,0,0);
        b.setOnClickListener(v -> action.run());
        return b;
    }
    void line(LinearLayout box, String s, int size) {
        TextView text = new TextView(this);
        text.setText(s);
        text.setTextSize(size);
        text.setTextColor(size >= 18 ? BLUE : 0xff26465a);
        text.setPadding(dp(12),dp(10),dp(12),dp(10));
        box.addView(text);
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("forecast", MODE_PRIVATE);
        LinearLayout shell = column();
        shell.setBackgroundColor(Color.WHITE);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            shell.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets pad = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                v.setPadding(pad.left,pad.top,pad.right,pad.bottom);
                return insets;
            });
        }
        content = new FrameLayout(this);
        shell.addView(content, new LinearLayout.LayoutParams(-1,0,1));
        LinearLayout bar = new LinearLayout(this);
        String[] names = {"即時海溫","七日預報","歷史分析"};
        for (int i=0;i<3;i++) {
            final int tab=i;
            tabs[i] = button(names[i], () -> show(tab,true));
            bar.addView(tabs[i],new LinearLayout.LayoutParams(0,-2,1));
        }
        Button reload = button("↻", () -> show(selected,true));
        reload.setContentDescription("重新整理");
        bar.addView(reload,dp(48),-2);
        shell.addView(bar);
        setContentView(shell);
        show(state == null ? 0 : state.getInt("tab"),false);
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0, this::back);
        }
    }
    void show(int tab, boolean refresh) {
        boolean same = selected == tab;
        selected = tab;
        content.removeAllViews();
        for (int i=0;i<3;i++) {
            tabs[i].setBackgroundColor(i==tab ? BLUE : 0xffedf6fb);
            tabs[i].setTextColor(i==tab ? Color.WHITE : BLUE);
            tabs[i].setSelected(i==tab);
        }
        if (tab==1) { forecast(); update(); return; }
        boolean create = pages[tab]==null;
        if (create) pages[tab]=browser();
        WebView w = pages[tab];
        content.addView(w);
        if (create || (same && refresh)) w.loadUrl(ROOT+(tab==2?"analysis.html":""));
    }
    void external(Uri u) {
        if (!"https".equals(u.getScheme())) return;
        try { startActivity(new Intent(Intent.ACTION_VIEW,u)); }
        catch (ActivityNotFoundException e) { Toast.makeText(this,"找不到瀏覽器",Toast.LENGTH_SHORT).show(); }
    }
    WebView browser() {
        WebView w = new WebView(this);
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        w.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (u.toString().startsWith(ROOT)) {
                    if (u.toString().equals(ROOT+"analysis.html")) show(2,false);
                    else if ("forecast".equals(u.getFragment())) show(1,false);
                    else if (u.toString().equals(ROOT)) show(0,false);
                    else return false;
                } else if (req.hasGesture()) external(u);
                return true;
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError error) {
                if (req.isForMainFrame()) {
                    v.loadDataWithBaseURL(null,"<meta name='viewport' content='width=device-width'><p>連線失敗，請按下方 ↻ 重試。</p>","text/html","UTF-8",null);
                }
            }
        });
        return w;
    }
    JSONObject validate(String raw) throws JSONException {
        JSONObject f = new JSONObject(raw);
        JSONArray dates = f.getJSONArray("dates"), sites = f.getJSONArray("stations");
        if (dates.length()!=7 || sites.length()==0) throw new JSONException("incomplete");
        for (int d=0;d<7;d++) LocalDate.parse(dates.getString(d));
        for (int i=0;i<sites.length();i++) {
            JSONObject site = sites.getJSONObject(i);
            site.getString("name");
            for (String key : new String[]{"low","mean","high"})
                for (int d=0;d<7;d++) site.getJSONArray(key).getDouble(d);
        }
        f.getString("fetched");
        return f;
    }
    void update() {
        if (loading) return;
        loading=true;
        worker.execute(() -> {
            HttpURLConnection c=null;
            boolean ok=false;
            try {
                c=(HttpURLConnection)new URL(ROOT+"data/forecast.json").openConnection();
                c.setConnectTimeout(12000);
                c.setReadTimeout(12000);
                c.setUseCaches(false);
                c.setInstanceFollowRedirects(false);
                if(c.getResponseCode()!=200) throw new IOException();
                StringBuilder data=new StringBuilder();
                try(BufferedReader in=new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
                    String row;
                    while ((row=in.readLine())!=null) {
                        data.append(row);
                        if(data.length()>500000) throw new IOException();
                    }
                }
                String raw=data.toString();
                validate(raw);
                prefs.edit().putString("data",raw).apply();
                ok=true;
            } catch(Exception ignored) {
                // Preserve the last complete response on network or schema errors.
            } finally { if(c!=null)c.disconnect(); }
            final boolean success=ok;
            main.post(() -> {
                if(isDestroyed()) return;
                loading=false;
                message=success?"":"更新失敗，僅顯示有效快取。按 ↻ 重試。";
                if(selected==1) forecast();
            });
        });
    }
    void forecast() {
        content.removeAllViews();
        ScrollView scroll=new ScrollView(this);
        LinearLayout box=column();
        scroll.addView(box);
        content.addView(scroll);
        line(box,"農業部水產試驗所 AI應用小組",14);
        line(box,"七日海溫 · 模式預報",22);
        if(!message.isEmpty()) line(box,message,14);
        if(!prefs.contains("data")) {
            line(box,message.isEmpty()?"取得最新預報中…":"目前沒有預報資料。",16);
            return;
        }
        try {
            JSONObject f=new JSONObject(prefs.getString("data",""));
            JSONArray sites=f.getJSONArray("stations"), dates=f.getJSONArray("dates");
            String[] names=new String[sites.length()];
            int index=0;
            for(int i=0;i<names.length;i++) {
                names[i]=sites.getJSONObject(i).getString("name");
                if(names[i].equals(prefs.getString("site",""))) index=i;
            }
            Spinner picker=new Spinner(this);
            ArrayAdapter<String> adapter=new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,names);
            picker.setAdapter(adapter);
            picker.setSelection(index);
            box.addView(picker,-1,dp(52));
            picker.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
                public void onNothingSelected(AdapterView<?> parent) {}
                public void onItemSelected(AdapterView<?> p,View v,int pos,long id) {
                    if(!names[pos].equals(prefs.getString("site",names[0]))) {
                        prefs.edit().putString("site",names[pos]).apply();
                        forecast();
                    }
                }
            });
            JSONObject site=sites.getJSONObject(index);
            String today=LocalDate.now(ZoneId.of("Asia/Taipei")).toString();
            int count=0;
            for(int i=0;i<7;i++) {
                String date=dates.getString(i);
                if(date.compareTo(today)<0) continue;
                String value=String.format(Locale.TAIWAN,"%s　平均 %.1f °C　%.1f–%.1f °C",date.substring(5),
                    site.getJSONArray("mean").getDouble(i),site.getJSONArray("low").getDouble(i),site.getJSONArray("high").getDouble(i));
                line(box,value,16);
                if(count++%2==0) box.getChildAt(box.getChildCount()-1).setBackgroundColor(0xffe9f6fb);
            }
            if(count==0) line(box,"預報已到期，請連線更新。",16);
            line(box,"臺灣時間 · 日平均與最低至最高海溫\n資料取得 "+f.getString("fetched").replace("T"," "),14);
            line(box,"Open-Meteo · Météo-France SST · E.U. Copernicus Marine Service Information · CC BY 4.0",13);
            box.addView(button("查看全部測點與資料來源",()->external(Uri.parse(ROOT+"#forecast"))));
        } catch(JSONException e) { line(box,"資料無法讀取，請重新整理。",16); }
    }
    void back() {
        if(selected!=0) show(0,false);
        else if(pages[0].canGoBack()) pages[0].goBack();
        else finish();
    }
    @Override public void onBackPressed(){ back(); }
    @Override protected void onSaveInstanceState(Bundle out){ out.putInt("tab",selected); super.onSaveInstanceState(out); }
    @Override protected void onResume(){ super.onResume(); tick.run(); }
    @Override protected void onPause(){ main.removeCallbacks(tick); super.onPause(); }
    @Override protected void onDestroy(){
        worker.shutdownNow();
        content.removeAllViews();
        for(WebView page:pages) if(page!=null) page.destroy();
        super.onDestroy();
    }
}
