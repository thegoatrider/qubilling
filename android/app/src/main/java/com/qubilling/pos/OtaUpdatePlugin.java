package com.qubilling.pos;

import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

@CapacitorPlugin(name = "OtaUpdate")
public class OtaUpdatePlugin extends Plugin {
    public static final String PREFS_NAME = "qubilling_ota";
    public static final String KEY_VERSION = "active_version";
    public static final String KEY_PATH = "active_path";

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void getCurrentBundle(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String version = prefs.getString(KEY_VERSION, null);
        JSObject ret = new JSObject();
        ret.put("bundleId", version);
        call.resolve(ret);
    }

    @PluginMethod
    public void ready(PluginCall call) {
        call.resolve();
    }

    @PluginMethod
    public void reload(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String activePath = prefs.getString(KEY_PATH, null);
        if (activePath != null && new File(activePath, "index.html").exists()) {
            getActivity().runOnUiThread(() -> {
                getBridge().setServerBasePath(activePath);
                call.resolve();
            });
        } else {
            call.resolve();
        }
    }

    @PluginMethod
    public void downloadAndSetBundle(PluginCall call) {
        String bundleUrl = call.getString("url");
        String bundleId = call.getString("bundleId");
        if (bundleUrl == null || bundleUrl.isEmpty() || bundleId == null || bundleId.isEmpty()) {
            call.reject("Missing url or bundleId");
            return;
        }

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                File otaRoot = new File(getContext().getFilesDir(), "ota");
                if (!otaRoot.exists()) otaRoot.mkdirs();

                String safeId = bundleId.replaceAll("[^a-zA-Z0-9._-]", "_");
                File targetDir = new File(otaRoot, safeId);
                File tempDir = new File(otaRoot, safeId + "_tmp");
                deleteRecursive(tempDir);
                tempDir.mkdirs();

                URL url = new URL(bundleUrl);
                conn = (HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(60000);
                conn.setInstanceFollowRedirects(true);
                int status = conn.getResponseCode();
                if (status < 200 || status >= 300) {
                    call.reject("HTTP error " + status);
                    return;
                }

                String canonicalRoot = tempDir.getCanonicalPath() + File.separator;
                try (InputStream is = new BufferedInputStream(conn.getInputStream());
                     ZipInputStream zis = new ZipInputStream(is)) {
                    ZipEntry entry;
                    byte[] buffer = new byte[8192];
                    while ((entry = zis.getNextEntry()) != null) {
                        File outFile = new File(tempDir, entry.getName());
                        if (!outFile.getCanonicalPath().startsWith(canonicalRoot)) {
                            throw new SecurityException("Invalid zip entry path");
                        }
                        if (entry.isDirectory()) {
                            outFile.mkdirs();
                        } else {
                            File parent = outFile.getParentFile();
                            if (parent != null && !parent.exists()) parent.mkdirs();
                            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                                int len;
                                while ((len = zis.read(buffer)) > 0) {
                                    fos.write(buffer, 0, len);
                                }
                            }
                        }
                        zis.closeEntry();
                    }
                }

                if (!new File(tempDir, "index.html").exists()) {
                    deleteRecursive(tempDir);
                    call.reject("Invalid OTA bundle: index.html missing");
                    return;
                }

                deleteRecursive(targetDir);
                if (!tempDir.renameTo(targetDir)) {
                    call.reject("Failed to finalize OTA bundle directory");
                    return;
                }

                SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                prefs.edit()
                    .putString(KEY_VERSION, bundleId)
                    .putString(KEY_PATH, targetDir.getAbsolutePath())
                    .apply();

                // Clean up older OTA folders
                File[] children = otaRoot.listFiles();
                if (children != null) {
                    for (File child : children) {
                        if (!child.getName().equals(safeId)) {
                            deleteRecursive(child);
                        }
                    }
                }

                JSObject ret = new JSObject();
                ret.put("bundleId", bundleId);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "OTA download failed");
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    private static void deleteRecursive(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) {
                deleteRecursive(child);
            }
        }
        file.delete();
    }
}
