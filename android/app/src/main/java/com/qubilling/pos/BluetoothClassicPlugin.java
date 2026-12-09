package com.qubilling.pos;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Base64;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(
    name = "BluetoothClassic",
    permissions = {
        @Permission(
            alias = "bluetoothConnect",
            strings = { Manifest.permission.BLUETOOTH_CONNECT }
        )
    }
)
public class BluetoothClassicPlugin extends Plugin {
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");

    private final ExecutorService ioExecutor = Executors.newSingleThreadExecutor();
    private final Object socketLock = new Object();

    private BluetoothSocket socket;
    private OutputStream outputStream;
    private InputStream inputStream;
    private String connectedAddress;
    private volatile boolean manualDisconnect = false;
    private BroadcastReceiver aclReceiver;

    private BluetoothAdapter getAdapter() {
        BluetoothManager manager = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        return manager != null ? manager.getAdapter() : BluetoothAdapter.getDefaultAdapter();
    }

    private boolean hasConnectPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return ContextCompat.checkSelfPermission(
                getContext(),
                Manifest.permission.BLUETOOTH_CONNECT
            ) == PackageManager.PERMISSION_GRANTED;
        }
        return true;
    }

    @PluginMethod
    public void isEnabled(PluginCall call) {
        BluetoothAdapter adapter = getAdapter();
        JSObject res = new JSObject();
        res.put("enabled", adapter != null && adapter.isEnabled());
        call.resolve(res);
    }

    @PluginMethod
    public void getBondedDevices(PluginCall call) {
        if (!hasConnectPermission()) {
            requestPermissionForAlias("bluetoothConnect", call, "bondedDevicesPermissionCallback");
            return;
        }
        resolveBondedDevices(call);
    }

    @PermissionCallback
    private void bondedDevicesPermissionCallback(PluginCall call) {
        if (getPermissionState("bluetoothConnect") == PermissionState.GRANTED || hasConnectPermission()) {
            resolveBondedDevices(call);
        } else {
            call.reject("Bluetooth permission is required to list paired printers.");
        }
    }

    @SuppressLint("MissingPermission")
    private void resolveBondedDevices(PluginCall call) {
        BluetoothAdapter adapter = getAdapter();
        if (adapter == null) {
            call.reject("Bluetooth is not supported on this device.");
            return;
        }
        JSArray list = new JSArray();
        Set<BluetoothDevice> bonded = adapter.getBondedDevices();
        if (bonded != null) {
            for (BluetoothDevice device : bonded) {
                JSObject item = new JSObject();
                String name = device.getName();
                item.put("name", name != null && !name.isEmpty() ? name : device.getAddress());
                item.put("address", device.getAddress());
                list.put(item);
            }
        }
        JSObject res = new JSObject();
        res.put("devices", list);
        call.resolve(res);
    }

    @PluginMethod
    public void connect(PluginCall call) {
        String address = call.getString("address");
        if (address == null || address.trim().isEmpty()) {
            call.reject("Bluetooth MAC address is required.");
            return;
        }
        if (!hasConnectPermission()) {
            requestPermissionForAlias("bluetoothConnect", call, "connectPermissionCallback");
            return;
        }
        performConnect(call, address.trim());
    }

    @PermissionCallback
    private void connectPermissionCallback(PluginCall call) {
        String address = call.getString("address");
        if ((getPermissionState("bluetoothConnect") == PermissionState.GRANTED || hasConnectPermission())
            && address != null && !address.trim().isEmpty()) {
            performConnect(call, address.trim());
        } else {
            call.reject("Bluetooth permission is required to connect.");
        }
    }

    @SuppressLint("MissingPermission")
    private void performConnect(PluginCall call, String address) {
        ioExecutor.execute(() -> {
            BluetoothAdapter adapter = getAdapter();
            if (adapter == null) {
                call.reject("Bluetooth is not supported on this device.");
                return;
            }
            if (!adapter.isEnabled()) {
                call.reject("Bluetooth is turned off.");
                return;
            }

            closeSocketQuietly(true);
            manualDisconnect = false;

            try {
                try {
                    if (adapter.isDiscovering()) {
                        adapter.cancelDiscovery();
                    }
                } catch (Exception ignored) {
                }

                BluetoothDevice device = adapter.getRemoteDevice(address);
                BluetoothSocket newSocket = device.createRfcommSocketToServiceRecord(SPP_UUID);
                newSocket.connect();

                OutputStream out = newSocket.getOutputStream();
                InputStream in = newSocket.getInputStream();

                synchronized (socketLock) {
                    socket = newSocket;
                    outputStream = out;
                    inputStream = in;
                    connectedAddress = address;
                }

                registerAclReceiver(address);
                startDisconnectMonitor(newSocket, in, address);

                JSObject res = new JSObject();
                res.put("connected", true);
                res.put("address", address);
                String name = device.getName();
                res.put("name", name != null && !name.isEmpty() ? name : address);
                call.resolve(res);
            } catch (Exception e) {
                closeSocketQuietly(true);
                call.reject("Classic Bluetooth connect failed: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void write(PluginCall call) {
        String base64 = call.getString("data");
        if (base64 == null) {
            call.reject("Missing write data.");
            return;
        }
        byte[] bytes;
        try {
            bytes = Base64.decode(base64, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            call.reject("Invalid base64 write payload.", e);
            return;
        }

        ioExecutor.execute(() -> {
            synchronized (socketLock) {
                if (socket == null || !socket.isConnected() || outputStream == null) {
                    call.reject("Classic Bluetooth printer is not connected.");
                    return;
                }
                try {
                    outputStream.write(bytes);
                    outputStream.flush();
                    call.resolve();
                } catch (IOException e) {
                    String addr = connectedAddress;
                    closeSocketQuietly(false);
                    if (!manualDisconnect && addr != null) {
                        emitDisconnected(addr);
                    }
                    call.reject("Classic Bluetooth write failed: " + e.getMessage(), e);
                }
            }
        });
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        ioExecutor.execute(() -> {
            closeSocketQuietly(true);
            call.resolve();
        });
    }

    private void startDisconnectMonitor(BluetoothSocket monitoredSocket, InputStream in, String address) {
        Thread monitor = new Thread(() -> {
            byte[] buffer = new byte[64];
            try {
                while (!manualDisconnect && monitoredSocket.isConnected()) {
                    int read = in.read(buffer);
                    if (read == -1) {
                        break;
                    }
                }
            } catch (IOException ignored) {
            } finally {
                boolean shouldNotify = false;
                synchronized (socketLock) {
                    if (socket == monitoredSocket) {
                        shouldNotify = !manualDisconnect;
                        closeSocketQuietly(false);
                    }
                }
                if (shouldNotify) {
                    emitDisconnected(address);
                }
            }
        }, "bt-classic-monitor");
        monitor.setDaemon(true);
        monitor.start();
    }

    private void registerAclReceiver(String targetAddress) {
        unregisterAclReceiver();
        aclReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (!BluetoothDevice.ACTION_ACL_DISCONNECTED.equals(intent.getAction())) {
                    return;
                }
                BluetoothDevice dev = intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
                if (dev != null && targetAddress.equalsIgnoreCase(dev.getAddress())) {
                    boolean shouldNotify;
                    synchronized (socketLock) {
                        shouldNotify = !manualDisconnect && socket != null;
                        closeSocketQuietly(false);
                    }
                    if (shouldNotify) {
                        emitDisconnected(targetAddress);
                    }
                }
            }
        };
        IntentFilter filter = new IntentFilter(BluetoothDevice.ACTION_ACL_DISCONNECTED);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getContext().registerReceiver(aclReceiver, filter, Context.RECEIVER_EXPORTED);
        } else {
            getContext().registerReceiver(aclReceiver, filter);
        }
    }

    private void unregisterAclReceiver() {
        if (aclReceiver != null) {
            try {
                getContext().unregisterReceiver(aclReceiver);
            } catch (Exception ignored) {
            }
            aclReceiver = null;
        }
    }

    private void emitDisconnected(String address) {
        JSObject data = new JSObject();
        data.put("address", address);
        notifyListeners("disconnected", data);
    }

    private void closeSocketQuietly(boolean isManual) {
        manualDisconnect = isManual;
        unregisterAclReceiver();
        synchronized (socketLock) {
            if (inputStream != null) {
                try {
                    inputStream.close();
                } catch (IOException ignored) {
                }
                inputStream = null;
            }
            if (outputStream != null) {
                try {
                    outputStream.close();
                } catch (IOException ignored) {
                }
                outputStream = null;
            }
            if (socket != null) {
                try {
                    socket.close();
                } catch (IOException ignored) {
                }
                socket = null;
            }
            connectedAddress = null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        closeSocketQuietly(true);
        ioExecutor.shutdownNow();
        super.handleOnDestroy();
    }
}
