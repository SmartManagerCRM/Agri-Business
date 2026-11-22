package com.smartmanager.agribusiness;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SmartPrintPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
