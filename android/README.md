# Verba for Android

A thin Android shell around the Verba web app. It loads https://stratfordvik-pixel.github.io/verba/,
so word and feature updates arrive from the website without reinstalling. The shell adds what a web
page can't do reliably: daily reminders at an exact time, saving and restoring backup files,
pronunciation through Android's text-to-speech, and copying to the clipboard.

GitHub Actions builds it (`.github/workflows/android.yml`) and publishes `verba.apk` on the
Releases page. Download: https://github.com/stratfordvik-pixel/verba/releases/latest/download/verba.apk

Signing: the key is created on the first build, encrypted with the `VERBA_KEY_PASSWORD` repository
secret and stored in `android/signing/`. Every update must be signed with the same key, or Android
will not install it over the existing app.
