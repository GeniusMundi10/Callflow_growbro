package ai.growbro.callflow;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.provider.CallLog;
import android.provider.OpenableColumns;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.documentfile.provider.DocumentFile;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import com.baba.callvault.RecorderSetup;

@CapacitorPlugin(
    name = "MobileCallSync",
    permissions = {
        @Permission(
            alias = "callLog",
            strings = { Manifest.permission.READ_CALL_LOG, Manifest.permission.READ_PHONE_STATE }
        ),
        @Permission(
            alias = "contacts",
            // WhatsApp recordings name only the contact; sync looks that name up to find the number (optional, sync works without it).
            strings = { Manifest.permission.READ_CONTACTS }
        ),
        @Permission(
            alias = "microphone",
            strings = { Manifest.permission.RECORD_AUDIO, Manifest.permission.MODIFY_AUDIO_SETTINGS }
        ),
        @Permission(
            alias = "notifications",
            strings = { Manifest.permission.POST_NOTIFICATIONS }
        )
    }
)
public class MobileCallSyncPlugin extends Plugin {
    private static final String PREFS = "callflow_mobile_sync";
    private static final String FOLDER_URI = "recording_folder_uri";
    private static final long MAX_FILE_BYTES = 20L * 1024L * 1024L;
    private static final Set<String> AUDIO_EXTENSIONS = new HashSet<>();

    static {
        Collections.addAll(AUDIO_EXTENSIONS, "wav", "mp3", "m4a", "aac", "amr", "3gp", "ogg", "opus", "mka");
    }

    @Override
    public void load() {
        // Real-time progress: the worker reports every change of the activity list and the screen reads it straight away.
        SyncStore.changeListener = () -> notifyListeners("syncChanged", new JSObject());
    }

    @Override
    protected void handleOnDestroy() {
        SyncStore.changeListener = null;
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        JSObject result = new JSObject();
        result.put("callLogGranted", hasCallLogPermission());
        result.put("recordingFolderSelected", prefs().getString(FOLDER_URI, null) != null);
        result.put("recordingFolderUri", prefs().getString(FOLDER_URI, null));
        result.put("platform", "android");
        call.resolve(result);
    }

    @PluginMethod
    public void requestPermissions(PluginCall call) {
        requestPermissionForAlias("callLog", call, "permissionCallback");
    }

    @com.getcapacitor.annotation.PermissionCallback
    public void permissionCallback(PluginCall call) {
        JSObject result = new JSObject();
        result.put("callLogGranted", hasCallLogPermission());
        result.put("recordingFolderSelected", prefs().getString(FOLDER_URI, null) != null);
        call.resolve(result);
    }

    // ---- first-launch setup + background sync control -------------------------------------------------

    private boolean granted(String permission) {
        return ContextCompat.checkSelfPermission(getContext(), permission) == PackageManager.PERMISSION_GRANTED;
    }

    private JSObject setupStatus() {
        Context context = getContext();
        SharedPreferences p = prefs();
        android.os.PowerManager power = (android.os.PowerManager) context.getSystemService(Context.POWER_SERVICE);
        JSObject result = new JSObject();
        result.put("micGranted", granted(Manifest.permission.RECORD_AUDIO));
        result.put("callLogGranted", hasCallLogPermission() && granted(Manifest.permission.READ_PHONE_STATE));
        result.put("apiBase", SyncStore.DEFAULT_API_BASE);
        result.put("contactsGranted", granted(Manifest.permission.READ_CONTACTS));
        result.put("whatsappAccess", WhatsAppCallListener.enabled(context));
        result.put("notificationsGranted", android.os.Build.VERSION.SDK_INT < 33 || granted(Manifest.permission.POST_NOTIFICATIONS));
        result.put("recordingFolderSelected", p.getString(FOLDER_URI, null) != null);
        result.put("batteryExempt", power != null && power.isIgnoringBatteryOptimizations(context.getPackageName()));
        result.put("tokenSaved", SyncStore.tokenValid(context));
        result.put("syncAll", SyncStore.syncAll(context));
        result.put("nothingToSync", SyncStore.rulesLoaded(context) && !SyncStore.syncAll(context) && SyncStore.workNumbers(context).isEmpty());
        result.put("agentId", SyncStore.agentId(context));
        result.put("lastRunMs", p.getLong("last_run_ms", 0));
        result.put("lastSummary", p.getString("last_summary", ""));
        result.put("lastError", p.getString("last_error", ""));
        try {
            result.put("queue", new JSArray(SyncStore.queue(context).toString()));
        } catch (Exception ignored) {
            result.put("queue", new JSArray());
        }
        result.put("uploadedTotal", p.getLong("uploaded_total", 0));
        result.put("pbxTotal", p.getLong("pbx_total", 0));
        return result;
    }

    @PluginMethod
    public void getSetupStatus(PluginCall call) {
        call.resolve(setupStatus());
    }

    /** group: "microphone" | "callLog" | "contacts" | "notifications". One system prompt per call, driven by the first-launch screen. */
    @PluginMethod
    public void requestGroup(PluginCall call) {
        String group = call.getString("group", "");
        if ("notifications".equals(group) && android.os.Build.VERSION.SDK_INT < 33) {
            call.resolve(setupStatus());
            return;
        }
        if (!"microphone".equals(group) && !"callLog".equals(group) && !"contacts".equals(group) && !"notifications".equals(group)) {
            call.reject("Unknown permission group.");
            return;
        }
        requestPermissionForAlias(group, call, "groupCallback");
    }

    @com.getcapacitor.annotation.PermissionCallback
    public void groupCallback(PluginCall call) {
        call.resolve(setupStatus());
    }

    /** Opens Android's "Notification access" list; the agent switches Callflow on there (no runtime prompt exists for it). */
    @PluginMethod
    public void openNotificationAccess(PluginCall call) {
        try {
            startActivityForResult(call, new Intent(android.provider.Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS), "notificationAccessResult");
        } catch (Exception error) {
            call.resolve(setupStatus());
        }
    }

    @ActivityCallback
    public void notificationAccessResult(PluginCall call, ActivityResult result) {
        call.resolve(setupStatus());
    }

    @PluginMethod
    public void requestBatteryExemption(PluginCall call) {
        Context context = getContext();
        android.os.PowerManager power = (android.os.PowerManager) context.getSystemService(Context.POWER_SERVICE);
        if (power != null && power.isIgnoringBatteryOptimizations(context.getPackageName())) {
            call.resolve(setupStatus());
            return;
        }
        // Opens the system battery-optimization list (no special permission needed, which Google Play restricts); the
        // agent picks Callflow there. The one-tap variant needs REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, so it is not used.
        try {
            startActivityForResult(call, new Intent(android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS), "batteryResult");
        } catch (Exception error) {
            call.resolve(setupStatus()); // some phones hide this screen; the sync still works, just less reliably
        }
    }

    @ActivityCallback
    public void batteryResult(PluginCall call, ActivityResult result) {
        call.resolve(setupStatus());
    }

    /** The app hands over a long-lived device token so the worker can upload while the app is closed. */
    @PluginMethod
    public void saveSyncConfig(PluginCall call) {
        String token = call.getString("deviceToken", "");
        long expiresAt = call.getLong("expiresAtMs", 0L);
        if (token == null || token.isEmpty() || expiresAt <= System.currentTimeMillis()) {
            call.reject("A valid device token is required.");
            return;
        }
        String agentId = call.getString("agentId", "");
        if (agentId == null || agentId.isEmpty()) {
            call.reject("The agent id is required.");
            return;
        }
        // The app only calls this once the disclosure was accepted; the flag says whether what was accepted covers every call.
        SyncStore.saveConfig(getContext(), token, expiresAt, call.getString("apiBase", SyncStore.DEFAULT_API_BASE), agentId,
            Boolean.TRUE.equals(call.getBoolean("agreedAllCalls", false)));
        call.resolve(setupStatus());
    }

    /** Called on logout (and for admin logins): the phone stops uploading until an agent signs in again. */
    @PluginMethod
    public void clearSyncConfig(PluginCall call) {
        SyncStore.clearToken(getContext());
        call.resolve(setupStatus());
    }

    @PluginMethod
    public void startBackgroundSync(PluginCall call) {
        SyncScheduler.watchCallLog(getContext());
        if (SyncStore.isConfigured(getContext())) SyncScheduler.now(getContext()); // catch up on anything from while the app was closed
        call.resolve(setupStatus());
    }

    @PluginMethod
    public void syncNow(PluginCall call) {
        SyncScheduler.now(getContext());
        call.resolve(setupStatus());
    }

    private boolean hasCallLogPermission() {
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_CALL_LOG) == PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void pickRecordingFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION); // write: the WhatsApp recorder saves here
        intent.addFlags(Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        intent.addFlags(Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
        startActivityForResult(call, intent, "folderPickerResult");
    }

    @ActivityCallback
    public void folderPickerResult(PluginCall call, ActivityResult result) {
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.reject("Recording folder selection was cancelled.");
            return;
        }
        Uri uri = result.getData().getData();
        try {
            getContext().getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } catch (SecurityException ignored) {
            // Some document providers do not offer persistable permission; the current session still works.
        }
        prefs().edit().putString(FOLDER_URI, uri.toString()).apply();
        RecorderSetup.configure(getContext(), uri.toString());
        JSObject response = new JSObject();
        response.put("recordingFolderSelected", true);
        response.put("recordingFolderUri", uri.toString());
        call.resolve(response);
    }

    @PluginMethod
    public void clearRecordingFolder(PluginCall call) {
        String saved = prefs().getString(FOLDER_URI, null);
        if (saved != null) {
            try {
                getContext().getContentResolver().releasePersistableUriPermission(Uri.parse(saved), Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            } catch (SecurityException ignored) {
                // Permission may already have been revoked by Android.
            }
        }
        prefs().edit().remove(FOLDER_URI).apply();
        call.resolve();
    }

    // ---- personal contacts: never synced, stored on this phone only (SyncStore.personalContacts) ----------------------

    private JSObject personalResult() {
        JSObject result = new JSObject();
        result.put("contacts", SyncStore.personalContacts(getContext()));
        return result;
    }

    @PluginMethod
    public void getPersonalContacts(PluginCall call) {
        call.resolve(personalResult());
    }

    /** Replaces the whole list. Entries without a usable number or name are dropped; queued uploads of these numbers leave the activity list. */
    @PluginMethod
    public void setPersonalContacts(PluginCall call) {
        JSArray incoming = call.getArray("contacts");
        if (incoming == null) { call.reject("contacts is required."); return; }
        try {
            org.json.JSONArray clean = new org.json.JSONArray();
            Set<String> seen = new HashSet<>();
            for (int i = 0; i < incoming.length() && clean.length() < 2000; i++) {
                org.json.JSONObject row = incoming.optJSONObject(i);
                if (row == null) continue;
                String name = row.optString("name", "").trim();
                org.json.JSONArray numbers = new org.json.JSONArray();
                org.json.JSONArray raw = row.optJSONArray("numbers");
                for (int j = 0; raw != null && j < raw.length(); j++) {
                    String number = raw.optString(j, "").trim();
                    String digits = RecordingMatcher.digits(number);
                    if (!digits.isEmpty() && seen.add(digits)) numbers.put(number);
                }
                if (numbers.length() == 0) continue;
                clean.put(new org.json.JSONObject().put("name", name).put("numbers", numbers));
            }
            SyncStore.savePersonalContacts(getContext(), clean);
            SyncStore.dropPersonalFromQueue(getContext());
            call.resolve(personalResult());
        } catch (Exception error) {
            call.reject("Unable to save personal contacts.", error);
        }
    }

    /** The phone's address book for the picker (needs the Contacts permission). query = part of a name or number; at most `limit` contacts. */
    @PluginMethod
    public void listPhoneContacts(PluginCall call) {
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
            call.reject("Contacts permission is required.");
            return;
        }
        String query = call.getString("query", "").trim();
        int limit = Math.min(Math.max(call.getInt("limit", 100), 1), 300);
        java.util.LinkedHashMap<String, JSObject> contacts = new java.util.LinkedHashMap<>();
        String[] projection = {
            android.provider.ContactsContract.CommonDataKinds.Phone.CONTACT_ID,
            android.provider.ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
            android.provider.ContactsContract.CommonDataKinds.Phone.NUMBER
        };
        String selection = null;
        String[] args = null;
        if (!query.isEmpty()) {
            String like = "%" + query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
            selection = android.provider.ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " LIKE ? ESCAPE '\\' OR "
                + android.provider.ContactsContract.CommonDataKinds.Phone.NUMBER + " LIKE ? ESCAPE '\\'";
            args = new String[] { like, like };
        }
        try (android.database.Cursor cursor = getContext().getContentResolver().query(
            android.provider.ContactsContract.CommonDataKinds.Phone.CONTENT_URI, projection, selection, args,
            android.provider.ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " COLLATE NOCASE ASC")) {
            while (cursor != null && cursor.moveToNext()) {
                String id = cursor.getString(0);
                JSObject entry = contacts.get(id);
                if (entry == null) {
                    if (contacts.size() >= limit) continue;
                    entry = new JSObject();
                    entry.put("name", cursor.getString(1) == null ? "" : cursor.getString(1));
                    entry.put("numbers", new JSArray());
                    contacts.put(id, entry);
                }
                String number = cursor.getString(2);
                if (number != null && !number.trim().isEmpty()) ((JSArray) entry.opt("numbers")).put(number.trim());
            }
            JSArray rows = new JSArray();
            for (JSObject entry : contacts.values()) rows.put(entry);
            JSObject result = new JSObject();
            result.put("contacts", rows);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to read the phone contacts.", error);
        }
    }

    @PluginMethod
    public void getCallLog(PluginCall call) {
        if (!hasCallLogPermission()) {
            call.reject("Call-log permission is required.");
            return;
        }
        int limit = Math.min(Math.max(call.getInt("limit", 500), 1), 1000);
        List<JSObject> rows = new ArrayList<>();
        String[] projection = {
            CallLog.Calls._ID,
            CallLog.Calls.NUMBER,
            CallLog.Calls.DATE,
            CallLog.Calls.DURATION,
            CallLog.Calls.TYPE,
            CallLog.Calls.CACHED_NAME
        };
        try (android.database.Cursor cursor = getContext().getContentResolver().query(
            CallLog.Calls.CONTENT_URI,
            projection,
            null,
            null,
            CallLog.Calls.DATE + " DESC"
        )) {
            if (cursor != null) {
                int count = 0;
                while (cursor.moveToNext() && count < limit) {
                    int type = cursor.getInt(cursor.getColumnIndexOrThrow(CallLog.Calls.TYPE));
                    String direction = type == CallLog.Calls.OUTGOING_TYPE ? "outgoing" : "incoming";
                    String callType = type == CallLog.Calls.MISSED_TYPE ? "missed" : type == CallLog.Calls.REJECTED_TYPE ? "rejected" : "answered";
                    JSObject row = new JSObject();
                    row.put("external_id", cursor.getString(cursor.getColumnIndexOrThrow(CallLog.Calls._ID)));
                    row.put("remote_number", cursor.getString(cursor.getColumnIndexOrThrow(CallLog.Calls.NUMBER)));
                    row.put("remote_name", cursor.getString(cursor.getColumnIndexOrThrow(CallLog.Calls.CACHED_NAME)));
                    row.put("started_at_ms", cursor.getLong(cursor.getColumnIndexOrThrow(CallLog.Calls.DATE)));
                    row.put("duration_seconds", cursor.getLong(cursor.getColumnIndexOrThrow(CallLog.Calls.DURATION)));
                    row.put("direction", direction);
                    row.put("call_type", callType);
                    rows.add(row);
                    count++;
                }
            }
            JSArray array = new JSArray();
            for (JSObject row : rows) array.put(row);
            JSObject response = new JSObject();
            response.put("calls", array);
            call.resolve(response);
        } catch (Exception error) {
            call.reject("Unable to read the phone call log.", error);
        }
    }

    @PluginMethod
    public void listRecordingFiles(PluginCall call) {
        String saved = prefs().getString(FOLDER_URI, null);
        if (saved == null) {
            call.reject("Choose the phone recording folder first.");
            return;
        }
        int limit = Math.min(Math.max(call.getInt("limit", 300), 1), 500);
        List<JSObject> files = new ArrayList<>();
        DocumentFile root = DocumentFile.fromTreeUri(getContext(), Uri.parse(saved));
        if (root == null || !root.canRead()) {
            call.reject("The selected recording folder is no longer available.");
            return;
        }
        collectAudioFiles(root, files, 0, limit);
        files.sort(Comparator.comparingLong(file -> -file.optLong("modified_at_ms", 0)));
        JSArray array = new JSArray();
        for (JSObject file : files) array.put(file);
        JSObject response = new JSObject();
        response.put("files", array);
        response.put("folderName", root.getName());
        call.resolve(response);
    }

    private void collectAudioFiles(DocumentFile directory, List<JSObject> files, int depth, int limit) {
        if (depth > 6 || files.size() >= limit) return;
        DocumentFile[] children = directory.listFiles();
        for (DocumentFile child : children) {
            if (files.size() >= limit) return;
            if (child.isDirectory()) {
                collectAudioFiles(child, files, depth + 1, limit);
            } else if (child.isFile() && isAudio(child.getName())) {
                JSObject file = new JSObject();
                file.put("uri", child.getUri().toString());
                file.put("filename", child.getName() == null ? "recording" : child.getName());
                file.put("size_bytes", child.length());
                file.put("modified_at_ms", child.lastModified());
                file.put("content_type", child.getType() == null ? "audio/*" : child.getType());
                files.add(file);
            }
        }
    }

    private boolean isAudio(String name) {
        if (name == null) return false;
        int dot = name.lastIndexOf('.');
        return dot > 0 && AUDIO_EXTENSIONS.contains(name.substring(dot + 1).toLowerCase(Locale.US));
    }

    @PluginMethod
    public void readRecordingFile(PluginCall call) {
        String uriValue = call.getString("uri");
        if (uriValue == null || uriValue.isEmpty()) {
            call.reject("Recording file URI is required.");
            return;
        }
        try {
            Uri uri = Uri.parse(uriValue);
            long requestedSize = call.getLong("size_bytes", -1L);
            if (requestedSize > MAX_FILE_BYTES) {
                call.reject("This recording is larger than the 20 MB mobile sync limit.");
                return;
            }
            ContentResolver resolver = getContext().getContentResolver();
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            try (InputStream input = resolver.openInputStream(uri)) {
                if (input == null) throw new IllegalStateException("Unable to open recording file.");
                byte[] buffer = new byte[8192];
                int read;
                long total = 0;
                while ((read = input.read(buffer)) != -1) {
                    total += read;
                    if (total > MAX_FILE_BYTES) throw new IllegalStateException("This recording is larger than the 20 MB mobile sync limit.");
                    output.write(buffer, 0, read);
                }
            }
            JSObject response = new JSObject();
            response.put("base64", Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP));
            response.put("content_type", resolver.getType(uri) == null ? "audio/*" : resolver.getType(uri));
            call.resolve(response);
        } catch (Exception error) {
            call.reject(error.getMessage() == null ? "Unable to read the recording file." : error.getMessage(), error);
        }
    }

    // ---- WhatsApp call recorder (embedded CallVault, see android/recorder) ----------------------------------------

    private boolean folderWritable() {
        String saved = prefs().getString(FOLDER_URI, null);
        if (saved == null) return false;
        for (android.content.UriPermission permission : getContext().getContentResolver().getPersistedUriPermissions()) {
            if (permission.getUri().toString().equals(saved) && permission.isWritePermission()) return true;
        }
        return false;
    }

    private JSObject recorderStatus() {
        JSObject result = new JSObject();
        for (java.util.Map.Entry<String, Object> entry : RecorderSetup.status(getContext()).entrySet()) {
            result.put(entry.getKey(), entry.getValue());
        }
        result.put("folderWritable", folderWritable());
        return result;
    }

    /** Tail of the recorder's own log, so a failed setup can be diagnosed from the app without adb. */
    @PluginMethod
    public void getRecorderLog(PluginCall call) {
        new Thread(() -> {
            JSObject result = new JSObject();
            result.put("log", RecorderSetup.logTail(60));
            call.resolve(result);
        }, "callflow-recorder-log").start();
    }

    @PluginMethod
    public void getRecorderStatus(PluginCall call) {
        call.resolve(recorderStatus());
    }

    /** Opens the notification where the agent types the wireless-debugging pairing code (needs Android 11+). */
    @PluginMethod
    public void startRecorderPairing(PluginCall call) {
        if (!RecorderSetup.isSupported()) {
            call.reject("WhatsApp recording needs Android 11 or newer.");
            return;
        }
        RecorderSetup.configure(getContext(), prefs().getString(FOLDER_URI, null));
        RecorderSetup.startPairing(getContext());
        call.resolve();
    }

    /** Brings the recorder up (daemon, offline listener, USB default). Blocking ADB work, so off the main thread. */
    @PluginMethod
    public void ensureRecorder(PluginCall call) {
        final Context context = getContext().getApplicationContext();
        new Thread(() -> {
            RecorderSetup.configure(context, prefs().getString(FOLDER_URI, null));
            RecorderSetup.ensure(context);
            call.resolve(recorderStatus());
        }, "callflow-recorder-ensure").start();
    }
}
