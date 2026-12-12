# Verba

An offline vocabulary trainer for advanced English, installable on Android as an app (a Progressive Web App).

## How it works
- Each word has two memory cards: **meaning** (see the word, recall the meaning) and **production** (see the meaning and a gapped sentence, type the word).
- New words start with a guess-first quiz, then the full entry (definition, three examples, collocations, tone, origin), then a quick typed check in the same session.
- Reviews are scheduled with **FSRS-4.5** (default parameters, 90% target recall): next day, then roughly 4 days, 2–3 weeks, 2 months… Missed words come back sooner and are re-asked in the same session until recalled.
- Mature words get "which word fits?" questions against near-synonyms, and a "use it" prompt to write your own sentence.
- Everything is stored on the phone (localStorage). Settings has backup and restore.

## Files
- `index.html`: layout and styles
- `app.js`: app logic and scheduler
- `words.js`: the word bank (`DECK_VERSION` + `DECK`). Each word's id is its headword: never rename an existing headword, or its progress is lost.
- `sw.js`: offline cache. **Bump `VERSION` on every release** so installed apps update.
- `manifest.webmanifest`, `icons/`, `fonts/` (Fraunces and Public Sans, SIL Open Font License)

## Adding words
Append entries to `DECK` in `words.js`, bump `DECK_VERSION` and the `VERSION` in `sw.js`, then publish. In examples, wrap the word's exact form in braces: `Two witnesses {corroborated} her account.`
