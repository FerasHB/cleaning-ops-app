# AI Backlog

## Regeln
- Arbeite niemals direkt auf main.
- Erstelle immer einen neuen Branch.
- Keine Supabase-RLS-Änderungen ohne meine Zustimmung.
- Keine Secrets oder .env-Dateien ändern.
- Immer kurz testen.
- Am Ende einen klaren Bericht schreiben.

## Zuletzt erledigt

### 2026-12-06 — Release-Readiness Work Recovery
- **S-1 behoben (#155):** Nach einer fehlgeschlagenen Export-Bestätigung braucht
  jeder neue Versuch einen neuen, ausdrücklichen Checkbox-Tap. Das Doppel-Tap-Race
  (zwei Acks) ist ebenfalls behoben. Die Verhaltenstests
  (`scripts/check-recovery-ack-reconfirm.mjs`) laufen in CI.
- **RR-3 erledigt (#154):** Die Dev-/Staging-Variante hat das eigene Android-Package
  `com.ferash.taskopsmanager.dev`.
- **Konzept Admin Job Cancellation (#153)** liegt vor, ist aber nicht umgesetzt.
- **P1-2 Geräte-Validierung:** iOS und Android sind **teilweise abgeschlossen**.
  Release-Blocker und zurückgestellte Tests stehen in `docs/release-readiness.md`.

### 2026-07-06 — Branch `ai/daily-task-2026-07-06`
- **Ergebniszähler in der Jobliste ausgeblendet, wenn 0 Treffer:** Über dem
  `EmptyState` stand vorher zusätzlich „0 Jobs" — doppelt gemoppelt mit der
  Empty-State-Meldung. Zähler wird jetzt nur noch gerendert, wenn
  `filteredJobs.length > 0`. Änderung nur in `features/jobs/JobsListScreen.tsx`
  (rein bedingtes Rendering, keine Logik-/State-Änderung, kein DB-Zugriff).
  → Push vom Mac nötig (Sandbox hat keinen GitHub-Token).
  Hinweis: Dieser Branch wurde von `origin/main` erstellt (aktuellster Stand:
  `.env.example`, `app.json`-Android-Configs). Der Branch
  `ai/daily-task-2026-06-30` (Kommentar-Zeitstempel) liegt weiterhin lokal
  unverändert vor und ist noch nicht gepusht/gemerged — bitte bei Gelegenheit
  vom Mac aus pushen und mergen, sonst gehen ältere Backlog-Einträge aus dem
  Blick.

### 2026-06-30 — Branch `ai/daily-task-2026-06-30`
- **Kommentar-Zeitstempel verbessert:** Heutige Kommentare zeigen jetzt
  „Heute um HH:mm" statt des vollständigen Datums. Ältere Kommentare
  behalten „dd.mm.yyyy um HH:mm". Änderung nur in
  `features/jobs/components/JobComments.tsx` (Hilfsfunktion `isSameDay`
  + angepasste `formatDateTime`). Kein DB-Zugriff, kein RLS-Impact.
  → Push vom Mac nötig (Sandbox hat keinen GitHub-Token).

### 2026-06-24 — Branch `ai/daily-task-2026-06-24`
- OfflineBanner: Fade+Slide-Animation beim Ein-/Ausblenden (220 ms rein,
  250 ms raus, 1,5 s Pause nach „gespeichert").

## Priorität 1
- **Admin Job Cancellation (Storniert)** — fehlende Funktion: Admin der eigenen
  Firma storniert einen Auftrag mit Grund/`cancelled_at`/`cancelled_by`, ohne
  Arbeitszeiten, Zuweisungen oder Protokolle zu verändern; Start/Fortsetzen
  gesperrt; Offline-Endgültigkeit; Filter/KPIs/Kalender/Timesheets; Vorkommen
  wiederkehrender Aufträge; Push + Übersetzungen de/en/ar/tr; Rollout erst nach
  Client-Release + Mindest-Build-Gate. Konzept: `docs/admin-job-cancellation.md`.
  Noch NICHT umgesetzt (offene Owner-Entscheidungen O-1 bis O-4).
- **Release-Blocker Work Recovery** (Details: `docs/release-readiness.md`):
  B-3 gezielte Staging-Validierung auf neuen iOS-/Android-Builds (Offline-Ack →
  Reconnect, Push-Anzeige), B-4 RR-2-Wortlaut ohne unbelegte Backup-Garantie,
  B-5 fünf Production-Migrationen (erst nach B-3), B-6 Production-Builds und
  Store-Submission. OF-1 bleibt Root Cause Unknown.
- F-2 (P2): vermuteter Touch-Through beim Schließen des Share Sheets (iOS 26),
  nicht als plattformweit belegt.
- Offline-Fehler in der Employee App weiter reduzieren.
- Kommentare UI schöner machen. ← Zeitstempel erledigt (30.06.2026)
- Foto-Upload UX verbessern.
- Admin Dashboard Job-Details verbessern.
- Kleine Bugs finden und fixen. ← Ergebniszähler-Doppelung erledigt (06.07.2026)

## Priorität 2
- Code aufräumen.
- Komponenten kleiner machen.
- Fehlermeldungen verständlicher machen.
- Performance verbessern.