package io.github.stratfordvik.verba;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

import org.json.JSONObject;

import java.util.Calendar;
import java.util.Iterator;
import java.util.TimeZone;

/**
 * The daily reminder. The page sends a small summary (reminder on/off, hour, the last day you
 * practised, reviews due per day) whenever it changes; an exact alarm fires at the chosen hour and
 * shows a notification only if you haven't practised that day.
 */
final class Reminder {
    static final String CHANNEL = "daily";
    private static final String PREFS = "verba";
    private static final long DAY = 86_400_000L;

    private Reminder() {}

    static void createChannel(Context c) {
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Daily reminder", NotificationManager.IMPORTANCE_DEFAULT);
        ch.setDescription("Reminds you to practise if you haven't yet today");
        c.getSystemService(NotificationManager.class).createNotificationChannel(ch);
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static JSONObject meta(Context c) {
        try { return new JSONObject(prefs(c).getString("meta", "{}")); } catch (Exception e) { return new JSONObject(); }
    }

    static void save(Context c, String json) {
        prefs(c).edit().putString("meta", json).apply();
        schedule(c);
    }

    /** The same local day number the web app uses. */
    static long today() {
        long t = System.currentTimeMillis();
        return Math.floorDiv(t + TimeZone.getDefault().getOffset(t), DAY);
    }

    private static long nextTime(int hour) {
        Calendar cal = Calendar.getInstance();
        cal.set(Calendar.HOUR_OF_DAY, hour);
        cal.set(Calendar.MINUTE, 0);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        if (cal.getTimeInMillis() <= System.currentTimeMillis()) cal.add(Calendar.DAY_OF_MONTH, 1);
        return cal.getTimeInMillis();
    }

    private static PendingIntent alarmIntent(Context c) {
        Intent i = new Intent(c, ReminderReceiver.class).setAction(ReminderReceiver.ACTION);
        return PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static boolean canExact(AlarmManager am) {
        return Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms();
    }

    static void schedule(Context c) {
        JSONObject m = meta(c);
        AlarmManager am = c.getSystemService(AlarmManager.class);
        PendingIntent pi = alarmIntent(c);
        if (!m.optBoolean("remind", false)) {
            am.cancel(pi);
            prefs(c).edit().putLong("next", 0).apply();
            return;
        }
        long at = nextTime(m.optInt("hour", 19));
        try {
            if (canExact(am)) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            else am.setWindow(AlarmManager.RTC_WAKEUP, at, 10 * 60_000L, pi);
        } catch (SecurityException e) {
            am.setWindow(AlarmManager.RTC_WAKEUP, at, 10 * 60_000L, pi);
        }
        prefs(c).edit().putLong("next", at).apply();
    }

    static String status(Context c) {
        JSONObject o = new JSONObject();
        try {
            o.put("notifications", c.getSystemService(NotificationManager.class).areNotificationsEnabled());
            o.put("exact", canExact(c.getSystemService(AlarmManager.class)));
            o.put("next", prefs(c).getLong("next", 0));
            o.put("lastShown", prefs(c).getLong("lastShown", 0));
        } catch (Exception e) { /* return what we have */ }
        return o.toString();
    }

    /** Called by the alarm: notify if today's practice isn't done, then set tomorrow's alarm. */
    static void fire(Context c) {
        JSONObject m = meta(c);
        long t = today();
        if (m.optBoolean("remind", false) && m.optLong("doneDay", -1) < t) {
            int due = 0;
            JSONObject fc = m.optJSONObject("due");
            if (fc != null) {
                for (Iterator<String> it = fc.keys(); it.hasNext(); ) {
                    String k = it.next();
                    try { if (Long.parseLong(k) <= t) due += fc.optInt(k, 0); } catch (NumberFormatException e) { /* skip */ }
                }
            }
            int fresh = m.optInt("nNew", 0);
            boolean stale = t - m.optLong("syncDay", t) > 12; // forecast only covers two weeks
            if (due > 0 || fresh > 0 || stale) show(c, body(due, fresh, stale));
        }
        schedule(c);
    }

    private static String body(int due, int fresh, boolean stale) {
        if (stale && due == 0 && fresh == 0) return "Your words are waiting.";
        StringBuilder b = new StringBuilder();
        if (due > 0) b.append(due).append(due == 1 ? " review" : " reviews");
        if (due > 0 && fresh > 0) b.append(" and ");
        if (fresh > 0) b.append(fresh).append(fresh == 1 ? " new word" : " new words");
        int mins = Math.max(1, Math.round((due * 12 + fresh * 90) / 60f));
        return b.append(" waiting · about ").append(mins).append(" min").toString();
    }

    private static void show(Context c, String text) {
        if (Build.VERSION.SDK_INT >= 33
                && c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent tap = PendingIntent.getActivity(c, 1, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_notify)
                .setColor(0xFF1F3FD1)
                .setContentTitle("Time for your words")
                .setContentText(text)
                .setContentIntent(tap)
                .setAutoCancel(true)
                .build();
        c.getSystemService(NotificationManager.class).notify(1, n);
        prefs(c).edit().putLong("lastShown", System.currentTimeMillis()).apply();
    }
}
