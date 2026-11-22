package com.smartmanager.agribusiness;

import android.content.Context;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Prints (or saves as PDF) an HTML document through the Android print system. Works with any installed
 * print service and "Save as PDF". The HTML is generated on the device from the user's own data; JavaScript is disabled in the print view.
 */
@CapacitorPlugin(name = "SmartPrint")
public class SmartPrintPlugin extends Plugin {
    private WebView printView; // held until Android has taken the print adapter

    @PluginMethod
    public void printHtml(final PluginCall call) {
        final String html = call.getString("html");
        final String name = call.getString("name", "SmartManager");
        if (html == null || html.isEmpty()) { call.reject("html is required"); return; }
        getActivity().runOnUiThread(() -> {
            try {
                WebView web = new WebView(getActivity());
                web.getSettings().setJavaScriptEnabled(false);
                web.setWebViewClient(new WebViewClient() {
                    @Override public void onPageFinished(WebView view, String url) {
                        PrintManager pm = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                        PrintDocumentAdapter adapter = view.createPrintDocumentAdapter(name);
                        pm.print(name, adapter, new PrintAttributes.Builder().build());
                        printView = null;
                        call.resolve();
                    }
                });
                printView = web;
                web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
            } catch (Exception e) { call.reject("print failed: " + e.getMessage()); }
        });
    }
}
