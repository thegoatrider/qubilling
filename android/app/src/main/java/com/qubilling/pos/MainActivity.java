package com.qubilling.pos;

import android.content.SharedPreferences;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import java.io.File;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(BluetoothClassicPlugin.class);
        registerPlugin(OtaUpdatePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        SharedPreferences prefs = getSharedPreferences(OtaUpdatePlugin.PREFS_NAME, MODE_PRIVATE);
        String activePath = prefs.getString(OtaUpdatePlugin.KEY_PATH, null);
        if (activePath != null && new File(activePath, "index.html").exists() && getBridge() != null) {
            getBridge().setServerBasePath(activePath);
        }
    }
}
