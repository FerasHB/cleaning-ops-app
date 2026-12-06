# P1 — Admin Job Cancellation (Storniert) — technisches Konzept

Status: **Backlog, nicht umgesetzt** (Stand 2026-12-05).

## Anlass

Auf Production stehen 15 Aufträge dauerhaft auf `in_progress`. Gründe:
- Ein Mitarbeiter hat gestartet und nie abgeschlossen.
- Demo- und Altdaten.
- Eine 23,94-h-Sitzung.

Es gibt keinen offiziellen Weg, einen nicht mehr benötigten Auftrag zu beenden:
- `job_status` = `{open, in_progress, completed}`.
- `admin_force_complete_job` setzt `completed` mit `completed_at = now()`. Das wäre ein erfundener Abschluss.
- Löschen vernichtet Nachweise.

Das ist eine **fehlende Funktion**, kein Datenproblem.

## Ziel

Ein Admin kann einen Auftrag seiner eigenen Firma stornieren:
- mit Grund, Zeitpunkt und Akteur;
- ohne Arbeitszeiten, Zuweisungen oder Protokolle zu verändern;
- ohne erfundene Zeiten;
- ohne den Auftrag zu löschen.

## Datenmodell

- `job_status` bekommt den Wert `cancelled`. Der Wert wird erst in Phase 2 eingeführt, siehe Rollout.
- Neue Spalten auf `jobs`:
  - `cancelled_at timestamptz`
  - `cancelled_by uuid → profiles`, ON DELETE SET NULL
  - `cancel_reason text`, 10–500 Zeichen
  - `status_before_cancel job_status`
- CHECK-Constraint: `status = 'cancelled'` ⇔ `cancelled_at`, `cancelled_by` (bis zur Anonymisierung) und `cancel_reason` sind gesetzt.
- `completed_at` und `completed_by` bleiben unverändert. Ein stornierter Auftrag hat **keinen** Abschluss.
- Audit: Zeile in der vorhandenen Override-Audit-Tabelle von `admin_force_complete_job` mit `previous_status`, `overridden_by` und `reason`. Alternativ eine eigene Tabelle `job_cancellations` (append-only).

## Server

Neue RPC `admin_cancel_job(job_id, reason)`, SECURITY DEFINER, fester `search_path`.

**Prüfungen:**
- Aufrufer ist ein aktiver Admin derselben Firma.
- Grund hat mindestens 10 Zeichen.
- Status ist `open` oder `in_progress`. `completed` und `cancelled` werden abgelehnt.
- Ablehnung, solange eine offene `work_session` existiert, analog zu Force Complete. Der Admin muss die Sitzung zuerst über das Session-Review (`admin_review_session_assignment`) schließen. Die Stornierung schließt keine Sitzung selbst und erfindet kein Ende.

**Sperren:** in der Reihenfolge `jobs`, `job_assignments`, `work_sessions`, wie bei den App-RPCs.

**Verhalten:**
- Setzt nur Status und die cancel-Felder.
- `job_assignments`, `work_sessions`, `session_time_corrections` und Receipts bleiben unverändert.
- Idempotent: eine zweite Stornierung desselben Auftrags ist ein No-Op, ein anderer Grund wird abgelehnt.

**Ausführung sperren:** `start_own_job`, `complete_own_job`, `_execute_work_session_operation` (start, pause, resume, complete), `set_job_assignments` und `admin_force_complete_job` lehnen `cancelled` mit einem eigenen Fehlercode ab, z. B. `job_cancelled`. `maybe_complete_job` ignoriert stornierte Aufträge, weil die Bedingung `status = 'in_progress'` bereits greift.

**Wiederherstellen:** optional `admin_restore_job(job_id, reason)` zurück auf `status_before_cancel`, nur wenn danach nichts verändert wurde. Entscheidung offen, siehe O-3.

## Offline und Pending Operations

- Eine Queue-Aktion auf einen stornierten Auftrag (start/complete/pause) bekommt `job_cancelled`.
- `jobs.sync.ts` und `workJournal.core.ts` behandeln den Code als **endgültig**: kein Retry. Die Aktion wird mit Hinweis verworfen, z. B. „Auftrag wurde storniert“.
- Lokal erfasste Zeit wird **nicht** stillschweigend verworfen, sondern geht in den Recovery-Pfad:
  - Work Journal / `work_recovery_cases`, Quelle `stale_legacy` oder neu `cancelled_job`.
  - Ein Admin prüft und entscheidet.
- Realtime-Update auf `cancelled`: Der Client beendet die laufende Anzeige. Er beendet keine Sitzung selbst.

## Client

- `types/job.ts`: `JobStatus` um `cancelled` erweitern.
- `utils/jobStatus.ts`: Farbe und Reihenfolge, grau.
- Labels in `i18n/locales/{de,en,ar,tr}/common.json` unter `status.cancelled`:
  - de: Storniert
  - en: Cancelled
  - ar: ملغى
  - tr: İptal edildi
- `StatusBadge`, `JobCard`, `JobDetailScreen`:
  - Hinweis mit Grund, Zeitpunkt und Akteur;
  - keine Start-, Pause- oder Abschluss-Buttons. `canRunJobActions` gibt bei `cancelled` false zurück.
- Admin-UI: Aktion „Auftrag stornieren“ mit Pflichtgrund und Bestätigungsdialog. Nicht `Alert.alert` (wirkungslos auf Web), sondern `confirmDialog`.
- Filter, Listen, KPIs und Dashboard:
  - eigener Filter-Chip „Storniert“;
  - nicht in „offen“ oder „in Arbeit“ zählen;
  - `getScheduleKpis` serverseitig anpassen.
- Kalender, Agenda und `isJobToday`: stornierte Termine durchgestrichen bzw. gedimmt, nie „heute fällig“.

## Timesheets, Exporte, Berichte

- Bereits erfasste Zeit bleibt sichtbar und abrechenbar:
  - Sitzungen bzw. eigene Start- und Endzeit, unverändert.
  - Markierung „Auftrag storniert“.
- `get_company_worktime_export` und der Timesheet-`mapEntry` rechnen weiter nur echte eigene Zeiten. Die Stornierung erzeugt keine Zeile und löscht keine.
- `no_time`-Hinweise: Für nie gestartete Zuweisungen eines stornierten Auftrags gibt es **keinen** Hinweis „fehlende Zeit“, denn die Arbeit fiel weg.
- Wird diese Regel in `docs/assigned-never-started.md` ergänzt, gilt: Gestartete Zuweisungen ohne Ende bleiben ein Prüffall.
- Recovery-Export (S1.5/S1.7) und Firmenlöschung: Stornierte Aufträge werden normal mit exportiert bzw. gelöscht.

## Wiederkehrende Aufträge

Stornierung gilt **nur für ein Vorkommen** (Zeile mit `parent_job_id`), nicht für die Regel:
- Für die Regel gibt es bereits „Dauerauftrag deaktivieren“ (`is_active`).
- `update_job_occurrences` und `extend_recurring_horizons` dürfen ein storniertes Vorkommen weder überschreiben noch neu erzeugen. Dazu den Tombstone-Mechanismus von `job_occurrence_skips` nutzen bzw. erweitern.
- `protect_recurring_job_history`: Ein storniertes Vorkommen gilt als Historie und wird bei Regeländerungen nicht gelöscht.

## Benachrichtigungen

- Neues Outbox-Event `job_cancelled` an die Zugewiesenen. Lokalisierung serverseitig (de/en/ar/tr), nach dem Muster der Phase-E-Server-Locales.
- Kein Event, wenn der Auftrag in der Vergangenheit liegt. Über diesen Punkt entscheidet der Owner, siehe O-1.
- Keine `job_completed`-Events durch die Stornierung.

## Rollout und Kompatibilität mit alten App-Versionen

**Risiko:** Ältere Builds kennen `cancelled` nicht. `mapJob` reicht den Status roh durch, Labels und Farben fehlen, und die Start-Buttons richten sich nach `in_progress`/`open`.

**Phase 1 (nur Client), App-Release:**
- Client versteht `cancelled`.
- Unbekannte Status werden tolerant als „nicht ausführbar, grau“ behandelt.
- Offline-Code behandelt `job_cancelled` als endgültig.

**Gate:**
- `app_config.min_build_ios` und `min_build_android` auf diesen Build anheben.
- `enforcement_enabled` aktivieren.
- Die Abdeckung von `enforce_min_client_version` auf alle Job-Schreib-RPCs erweitern.
- `isVersionBlocked`-Hinweis prüfen.

**Phase 2 (Server), Migration nach dem Gate:**
- Enum-Wert, Spalten, RPCs, Sperren in den Ausführungs-RPCs, Event.
- Reihenfolge: zuerst Staging, dann Prod.

**Alternative ohne Enum-Bruch:**
- Phase 2a: nur die Spalten `cancelled_*`. Status bleibt, der Client leitet „storniert“ ab.
- Phase 2b: Enum erst, wenn kein alter Build mehr aktiv ist.

## Tests

- SQL-Tests:
  - Rechte: Admin der eigenen Firma, Fremd-Admin, Mitarbeiter, anon.
  - Offene Sitzung führt zur Ablehnung.
  - Arbeitszeiten und Zuweisungen bleiben unverändert (Prüfsumme).
  - Kein `job_completed`-Event.
  - Start, Complete und Session-Operationen werden abgelehnt.
  - Vorkommen werden nicht überschrieben.
  - Idempotenz.
- Client-Tests: Status-Meta und Labels in 4 Sprachen, `canRunJobActions`, Filter, KPI, Offline-Endgültigkeit.
- Concurrency: Stornierung parallel zu Start oder Complete. Erster Übergang gewinnt, der zweite wird sauber abgelehnt.

## Offene Owner-Entscheidungen

- **O-1:** Push bei Stornierung immer, nur für zukünftige oder heutige Aufträge, oder nie?
- **O-2:** Dürfen Aufträge mit bereits erfasster Zeit storniert werden? Vorschlag: ja, Zeit bleibt abrechenbar.
- **O-3:** Wiederherstellen (`admin_restore_job`) im ersten Wurf oder später?
- **O-4:** Rollout über Enum (Phase 1 + Gate + Phase 2) oder Spalten-only (2a/2b)?

## Danach (eigene, freigabepflichtige Schritte)

- **Kundenfirma (2 Aufträge):** stornieren, falls nicht gearbeitet wurde.
- **Kundenfirma (1 Auftrag mit 23,94-h-Sitzung):** zuerst Session-Review mit realer Endzeit, danach normaler Abschluss.
- Konkrete Auftrags-IDs stehen nur in der internen Betriebsdokumentation, nicht im Repo.
- **Weitere 12 Aufträge** anderer Firmen (Demo und Altdaten): nur auf Entscheidung der jeweiligen Firma bzw. des Owners.
