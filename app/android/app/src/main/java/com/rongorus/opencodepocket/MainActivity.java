package com.rongorus.opencodepocket;

import android.os.Bundle;
import android.view.WindowManager;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.rongorus.opencodepocket.plugins.AppLockPlugin;
import com.rongorus.opencodepocket.plugins.OpenCodeBridgePlugin;
import com.rongorus.opencodepocket.plugins.SecureStorePlugin;
import com.rongorus.opencodepocket.plugins.UpdatePlugin;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Los plugins locales deben registrarse ANTES de super.onCreate:
        // BridgeActivity.onCreate carga el bridge con la lista initialPlugins.
        registerPlugin(OpenCodeBridgePlugin.class);
        registerPlugin(SecureStorePlugin.class);
        registerPlugin(AppLockPlugin.class);
        registerPlugin(UpdatePlugin.class);

        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        // FLAG_SECURE por defecto: sin capturas, sin grabación, sin miniatura
        // en apps recientes. JS lo togglea con AppLock.setFlagSecure (Ajustes).
        getWindow().setFlags(
            WindowManager.LayoutParams.FLAG_SECURE,
            WindowManager.LayoutParams.FLAG_SECURE
        );
    }
}
