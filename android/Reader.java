package org.hwmstudy.thermo.opensource;

import android.app.*;
import android.os.*;
import android.content.*;
import android.graphics.*;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.print.PrintManager;
import android.util.TypedValue;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

public final class Reader extends Activity {
    static final String ORIGIN="https://thermo.hwm.invalid";
    static final int CHOOSE=37, SAVE=38;
    final String bridgeToken="thermo:"+UUID.randomUUID().toString();
    String exportPath;
    static final String PRINT_SETUP="(function(){if(document.getElementById('android-print-style'))return true;"
        +"var style=document.createElement('style');style.id='android-print-style';style.textContent="
        +"'.android-paper-credit{display:none}@media print {body .print-foot{visibility:hidden!important} "
        +".android-paper-credit{display:block!important;position:fixed!important;bottom:0;right:0;width:100%;"
        +"text-align:center;color:#333;font:9pt sans-serif;line-height:1.15;pointer-events:none}"
        +"}';document.head.appendChild(style);var credit=document.createElement('div');"
        +"credit.className='android-paper-credit';credit.textContent='ChatGPT和憨味米共同制作';"
        +"document.body.insertBefore(credit,document.body.firstChild);return true})()";
    // No Java object is exposed to subframes. Only the trusted top-level reader
    // gets the capability in this closure; an iframe cannot access its parent.
    static final String INJECT="(function(token){if(window!==top||window.__thermoClick)return;window.__thermoClick=1;"
        +"function call(a,v){window.prompt(token,JSON.stringify([a,v]))}"
        +"document.addEventListener('click',function(e){if(!e.isTrusted)return;var t=e.target;while(t&&t.nodeType!==1)t=t.parentNode;"
        +"while(t&&t.nodeType===1){var a=null,v='';if(t.hasAttribute('data-pdf-choose'))a='choose';"
        +"else if(t.hasAttribute('data-pdf-forget'))a='forget';else if(t.hasAttribute('data-native-verify'))a='verify';"
        +"else if(t.hasAttribute('data-native-print'))a='print';else if(t.hasAttribute('data-pdf-page')){a='page';v=t.getAttribute('data-pdf-page')}"
        +"else if(t.hasAttribute('data-save-path')){a='save';v=t.getAttribute('data-save-path')+'\\n'+t.getAttribute('data-save-name')}"
        +"if(a){e.preventDefault();e.stopImmediatePropagation();if(a==='print'&&window.thermoBack)window.thermoBack();call(a,String(v));return}t=t.parentElement}},true);"
        +"window.print=function(){call('print','')};})";
    WebView web;
    FrameLayout screen;
    LinearLayout status, pdfView;
    TextView statusText,pageLabel;
    ImageView sheet;
    volatile Store store;
    final ExecutorService worker=Executors.newSingleThreadExecutor();
    final AtomicBoolean failed=new AtomicBoolean();
    ParcelFileDescriptor pdfFd;
    PdfRenderer doc;
    int pdfPage=1, pendingPage=1;
    boolean destroyed=false;
    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        if(saved!=null){pendingPage=saved.getInt("pending",1); exportPath=saved.getString("export");}
        getWindow().setStatusBarColor(0xff253c3b);
        screen=new FrameLayout(this); setContentView(screen);
        showStatus("正在核对内容签名与资源指纹…",true);
        check(true);
    }
    int dp(float n){return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP,n,getResources().getDisplayMetrics()));}
    void showStatus(String message,boolean spinner) {
        if(status!=null) screen.removeView(status);
        status=new LinearLayout(this);status.setOrientation(LinearLayout.VERTICAL);status.setPadding(dp(24),dp(24),dp(24),dp(24));
        status.setGravity(Gravity.CENTER);status.setBackgroundColor(0xfff6f4ec);
        if(spinner)status.addView(new ProgressBar(this));
        statusText=new TextView(this);statusText.setText(message);statusText.setGravity(Gravity.CENTER);statusText.setTextSize(17);
        status.addView(statusText);screen.addView(status);
    }
    void check(final boolean initial) {
        worker.submit(()->{
            try {
                Store verified=new Store(getAssets());verified.validateManifest();
                if(!initial){verified.verifyAll();workingSet.evictAll();}
                store=verified;
                runOnUiThread(()->{
                    if(destroyed || failed.get())return;
                    if(status!=null){screen.removeView(status);status=null;}
                    if(initial)openWeb(); else {
                        android.content.pm.PackageInfo pkg=WebView.getCurrentWebViewPackage();
                        new AlertDialog.Builder(this).setTitle("版本与校验").setMessage(getTitle()+" "+Keys.VERSION+"\n"+Keys.REV+
                            "\n内容签名、AES-256-GCM 认证及 "+store.count()+" 项资源 SHA-256 均通过。\nAndroid "+Build.VERSION.RELEASE+
                            " · WebView "+(pkg==null?"系统组件":pkg.versionName)+"\n\nChatGPT和憨味米共同制作").setPositiveButton("完成",null).show();
                    }
                });
            } catch(Exception e){ reject(e); }
        });
    }
    void reject(Exception e){
        if(!failed.compareAndSet(false,true))return;
        runOnUiThread(()->{
            if(destroyed)return;
            if(web!=null){screen.removeView(web);web.stopLoading();web.destroy();web=null;}
            closePdf();showStatus("内容校验失败，已拒绝载入。请重新取得完整的正式 APK。",false);
        });
    }
    boolean local(Uri u){ return "https".equals(u.getScheme())&&"thermo.hwm.invalid".equals(u.getAuthority()); }
    static boolean isDemo(String path){return path!=null&&path.matches("/demos/[A-Za-z0-9_-]+\\.html");}
    boolean trustedPage(Uri u){
        return local(u)&&u.getPath()!=null&&u.getPath().matches("/(?:pages/)?[A-Za-z0-9_-]+\\.html");
    }
    static String mime(String file){
        String f=file.toLowerCase(Locale.ROOT);
        if(f.endsWith(".js")||f.endsWith(".mjs"))return "application/javascript";
        if(f.endsWith(".css"))return "text/css";
        if(f.endsWith(".html")||f.endsWith(".htm"))return "text/html";
        if(f.endsWith(".json"))return "application/json";
        if(f.endsWith(".webp"))return "image/webp"; if(f.endsWith(".gif"))return "image/gif";
        if(f.endsWith(".svg"))return "image/svg+xml"; if(f.endsWith(".png"))return "image/png";
        if(f.endsWith(".jpg")||f.endsWith(".jpeg"))return "image/jpeg";
        if(f.endsWith(".woff2"))return "font/woff2"; if(f.endsWith(".woff"))return "font/woff";
        if(f.endsWith(".ttf"))return "font/ttf"; if(f.endsWith(".otf"))return "font/otf"; if(f.endsWith(".txt"))return "text/plain";
        return "application/octet-stream";
    }
    WebResourceResponse response(String mime,int code,byte[] body){return response(mime,code,body,false);}
    WebResourceResponse response(String mime,int code,byte[] body,boolean demo){
        Map<String,String> headers=new HashMap<>();
        headers.put("Cache-Control","no-store");headers.put("X-Content-Type-Options","nosniff");
        if(demo)headers.put("Content-Security-Policy","sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; object-src 'none'; connect-src 'none'");
        else if("text/html".equals(mime))headers.put("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-src "+ORIGIN+"/demos/; object-src 'none'; base-uri 'none'; form-action 'none'");
        return new WebResourceResponse(mime,(mime.startsWith("text/")||mime.contains("json")||mime.contains("javascript"))?"UTF-8":null,
            code,code==200?"OK":"Not Found",headers,new ByteArrayInputStream(body));
    }
    // Only keep a small working set of already-authenticated bytes in this activity.
    final android.util.LruCache<String,byte[]> workingSet=new android.util.LruCache<String,byte[]>(12*1024*1024) {
        @Override protected int sizeOf(String path,byte[] data){return data.length;}
    };
    // Only the current page and its own authenticated sprite are composed in memory.
    byte[] page(String path) throws Exception{
        byte[] body=asset(path);
        if(!path.startsWith("pages/")||!path.endsWith(".html"))return body;
        String key="assets/math/"+path.substring(6,path.length()-5)+".svg";
        String doc=new String(body,StandardCharsets.UTF_8), ext="href=\"../"+key+"#";
        if(!doc.contains(ext) || !store.contains(key))return body;
        String svg=new String(asset(key),StandardCharsets.UTF_8);
        int start=doc.indexOf("<body"),ins=doc.indexOf('>',start);
        if(!svg.startsWith("<svg ") || start<0 || ins<0)return body;
        return (doc.substring(0,ins+1)+"<svg width=\"0\" height=\"0\" aria-hidden=\"true\" focusable=\"false\" style=\"position:absolute;pointer-events:none\" "
            +svg.substring(5)+doc.substring(ins+1).replace(ext,"href=\"#")).getBytes(StandardCharsets.UTF_8);
    }
    byte[] asset(String path) throws Exception {
        if(!path.startsWith("assets/"))return store.get(path);
        synchronized(workingSet){
            byte[] bytes=workingSet.get(path);
            if(bytes==null){bytes=store.get(path);workingSet.put(path,bytes);}
            return bytes;
        }
    }
    @Override public void onTrimMemory(int level){
        super.onTrimMemory(level);if(level>=TRIM_MEMORY_RUNNING_LOW)workingSet.evictAll();
    }
    void openWeb(){
        web=new WebView(this);screen.addView(web);
        WebView.setWebContentsDebuggingEnabled(false);
        WebSettings s=web.getSettings();s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);s.setAllowContentAccess(false);s.setBlockNetworkLoads(true);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);s.setSaveFormData(false);
        s.setBuiltInZoomControls(true);s.setDisplayZoomControls(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onJsPrompt(WebView view,String url,String message,String value,JsPromptResult result){
                if(view==web && url!=null && view.getUrl()!=null && trustedPage(Uri.parse(url))
                    && trustedPage(Uri.parse(view.getUrl())) && bridgeToken.equals(message) && value!=null && value.length()<512){
                    try{
                        org.json.JSONArray args=new org.json.JSONArray(value);
                        String name=args.getString(0),v=args.getString(1);
                        result.confirm("ok");view.post(()->action(name,v));return true;
                    }catch(org.json.JSONException ignored){}
                }
                result.cancel();return true;
            }
            @Override public boolean onJsAlert(WebView view,String url,String message,JsResult result){result.cancel();return true;}
            @Override public boolean onJsConfirm(WebView view,String url,String message,JsResult result){result.cancel();return true;}
        });
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req){
                Uri u=req.getUrl(); if(!local(u))return true;
                if(!req.isForMainFrame())return !isDemo(u.getPath());
                if(isDemo(u.getPath()))return true;
                String frag=u.getFragment();
                if(u.getPath()!=null&&u.getPath().endsWith("/source-reference.html")&&frag!=null&&frag.startsWith("page-")){
                    requestPdf(frag.substring(5));return true;
                }
                return false;
            }
            @Override public void onPageFinished(WebView v,String url){if(trustedPage(Uri.parse(url)))v.evaluateJavascript(INJECT+"('"+bridgeToken+"')",null);}
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest req){
                Uri u=req.getUrl();String path=u.getPath();
                if(failed.get()||!local(u)||!"GET".equals(req.getMethod())||path==null||!path.startsWith("/"))return response("text/plain",404,new byte[0]);
                try {
                    if(path.equals("/"))path="/index.html";
                    boolean demo=isDemo(path);
                    if(demo&&req.isForMainFrame())return response("text/plain",404,new byte[0]);
                    return response(mime(path),200,page(path.substring(1)),demo);
                }catch(FileNotFoundException e){return response("text/plain",404,new byte[0]);}
                catch(Exception e){reject(e);return response("text/plain",404,new byte[0]);}
            }
        });
        web.loadUrl(ORIGIN+"/index.html");
    }
    void action(String name,String value){
                if(destroyed || web==null||failed.get()||web.getUrl()==null||!trustedPage(Uri.parse(web.getUrl())))return;
                switch(name){
                case "save":saveAs(value);break;
                case "choose":pick(1);break;
                case "forget":forget();toast("已解除教材关联");break;
                case "page":requestPdf(value);break;
                case "print":
                    web.evaluateJavascript(PRINT_SETUP,result->{
                        if(web==null||destroyed||!"true".equals(result))return;
                        PrintManager printer=(PrintManager)getSystemService(PRINT_SERVICE);
                        if(printer==null){toast("系统没有可用的打印服务");return;}
                        printer.print(getTitle()+" · ChatGPT和憨味米共同制作",web.createPrintDocumentAdapter(getTitle().toString()),null);
                    });break;
                case "verify":showStatus("正在重新校验…",true);check(false);break;
                }
    }
    void saveAs(String value){
        String[] parts=value.split("\n",-1);
        if(parts.length!=2||!store.contains(parts[0])||!parts[0].matches("materials/[A-Za-z0-9_-]+\\.txt")
            ||!parts[1].matches("[\\p{L}\\p{N}_().（）、· -]{1,120}\\.(py|csv|json)")||parts[1].startsWith("."))return;
        exportPath=parts[0];
        Intent pick=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
        pick.setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE,parts[1]);
        try{startActivityForResult(pick,SAVE);}catch(ActivityNotFoundException e){exportPath=null;toast("系统缺少文件选择器");}
    }
    void export(Uri uri,String path){
        if(path==null||!store.contains(path)||!path.matches("materials/[A-Za-z0-9_-]+\\.txt")||!"content".equals(uri.getScheme()))return;
        worker.submit(()->{
            byte[] content;
            try{content=store.get(path);}catch(Exception e){reject(e);return;}
            try(OutputStream output=getContentResolver().openOutputStream(uri,"wt")){
                if(output==null)throw new IOException();
                output.write(content);
            }catch(Exception e){runOnUiThread(()->toast("未能保存，请重新选择位置"));return;}
            runOnUiThread(()->toast("教学附件已保存"));
        });
    }
    @Override protected void onSaveInstanceState(Bundle out){
        out.putString("export",exportPath);out.putInt("pending",pendingPage);super.onSaveInstanceState(out);
    }
    void toast(String text){Toast.makeText(this,text,Toast.LENGTH_LONG).show();}
    void pick(int page){
        pendingPage=page;
        Intent intent=new Intent(Intent.ACTION_OPEN_DOCUMENT);intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/pdf");intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        try{startActivityForResult(intent,CHOOSE);}catch(ActivityNotFoundException e){toast("系统缺少文件选择器");}
    }
    void forget(){
        String previous=getPreferences(0).getString("book",null);
        getPreferences(0).edit().remove("book").apply();
        if(previous!=null)try{getContentResolver().releasePersistableUriPermission(Uri.parse(previous),Intent.FLAG_GRANT_READ_URI_PERMISSION);}catch(Exception ignored){}
    }
    @Override public void onActivityResult(int req,int result,Intent intent){
        super.onActivityResult(req,result,intent);
        if(req==SAVE){
            String path=exportPath;exportPath=null;
            if(result==RESULT_OK&&intent!=null&&intent.getData()!=null)export(intent.getData(),path);return;
        }
        if(req!=CHOOSE||result!=RESULT_OK||intent==null||intent.getData()==null)return;
        Uri uri=intent.getData();
        if(!"content".equals(uri.getScheme())){toast("请通过系统文件选择器选择本地 PDF");return;}
        try {
            getContentResolver().takePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION);
            String old=getPreferences(0).getString("book",null);
            if(old!=null&&!old.equals(uri.toString()))forget();
            getPreferences(0).edit().putString("book",uri.toString()).apply();
            openPdf(pendingPage);
        }catch(Exception e){toast("无法保留该文件的读取授权，请从本机文件重新选择");}
    }
    void requestPdf(String value){
        try {
            int page=Integer.parseInt(value);
            if(page>0){openPdf(page);return;}
        } catch(NumberFormatException ignored){}
        toast("无效的 PDF 页码");
    }
    void openPdf(int page){
        closePdf();
        String ref=getPreferences(0).getString("book",null);
        if(ref==null){pick(page);return;}
        try{
            pdfFd=getContentResolver().openFileDescriptor(Uri.parse(ref),"r");
            if(pdfFd==null)throw new IOException();
            doc=new PdfRenderer(pdfFd);
        }catch(Exception e){closePdf();forget();toast("教材文件或授权已失效，请重新选择");pick(page);return;}
        if(page<1 || page>doc.getPageCount()){
            int pages=doc.getPageCount();closePdf();
            new AlertDialog.Builder(this).setMessage("所选 PDF 共 "+pages+" 页，无法打开第 "+page+" 页。").setPositiveButton("重新选择",(d,w)->pick(page)).setNegativeButton("返回阅读",null).show();return;
        }
        pdfView=new LinearLayout(this);pdfView.setOrientation(LinearLayout.VERTICAL);pdfView.setBackgroundColor(0xffe9e7e0);
        LinearLayout bar=new LinearLayout(this);bar.setGravity(Gravity.CENTER_VERTICAL);pdfView.addView(bar);
        button(bar,"返回笔记",v->closePdf());button(bar,"上一页",v->{if(pdfPage>1)render(pdfPage-1);});
        button(bar,"下一页",v->{if(pdfPage<doc.getPageCount())render(pdfPage+1);});
        button(bar,"换书",v->{closePdf();pick(page);});
        pageLabel=new TextView(this);pageLabel.setGravity(Gravity.CENTER);pdfView.addView(pageLabel);
        sheet=new ImageView(this);sheet.setScaleType(ImageView.ScaleType.FIT_CENTER);pdfView.addView(sheet,new LinearLayout.LayoutParams(-1,0,1));
        screen.addView(pdfView);web.setVisibility(View.INVISIBLE);render(page);
    }
    void button(LinearLayout bar,String label,View.OnClickListener cb){Button b=new Button(this);b.setText(label);b.setTextSize(13);b.setPadding(0,0,0,0);bar.addView(b,new LinearLayout.LayoutParams(0,-2,1));b.setOnClickListener(cb);}
    void render(int page){
        try(PdfRenderer.Page p=doc.openPage(page-1)){
            int width=Math.min(1800,Math.max(720,screen.getWidth()*2));
            int height=Math.max(1,Math.min(3200,width*p.getHeight()/p.getWidth()));
            Bitmap bmp=Bitmap.createBitmap(width,height,Bitmap.Config.ARGB_8888);
            bmp.eraseColor(Color.WHITE);p.render(bmp,null,null,PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
            sheet.setImageBitmap(bmp);sheet.setContentDescription("教材扫描页 "+page);pdfPage=page;
            pageLabel.setText("教材 PDF 第 "+page+" 页 / "+doc.getPageCount()+" 页");
        }catch(Exception e){closePdf();toast("无法显示该页");}
    }
    void closePdf(){
        if(pdfView!=null){screen.removeView(pdfView);pdfView=null;if(web!=null)web.setVisibility(View.VISIBLE);}
        if(sheet!=null){sheet.setImageDrawable(null);sheet=null;}
        if(doc!=null){doc.close();doc=null;pdfFd=null;}
        if(pdfFd!=null){try{pdfFd.close();}catch(IOException ignored){}pdfFd=null;}
    }
    @Override public void onBackPressed(){
        if(pdfView!=null){closePdf();return;}
        if(web==null){super.onBackPressed();return;}
        web.evaluateJavascript("(function(){if(typeof window.thermoBack==='function'&&window.thermoBack())return true;var d=document.querySelector('dialog[open]');if(d&&d.close){d.close();return true}return false})()", answer->{
            if("true".equals(answer)||destroyed||web==null)return;if(web.canGoBack())web.goBack();else finish();
        });
    }
    @Override public void onDestroy(){
        destroyed=true;workingSet.evictAll();closePdf();worker.shutdownNow();
        if(web!=null){screen.removeView(web);web.destroy();web=null;}
        super.onDestroy();
    }
}
