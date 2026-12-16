package io.github.stratfordvik.verba;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Receives the daily alarm. Not exported: only the app's own alarm can trigger it. */
public class ReminderReceiver extends BroadcastReceiver {
    static final String ACTION = "io.github.stratfordvik.verba.REMIND";

    @Override
    public void onReceive(Context c, Intent intent) {
        if (ACTION.equals(intent.getAction())) Reminder.fire(c);
    }
}
