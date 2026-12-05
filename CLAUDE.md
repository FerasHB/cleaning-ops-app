# CLAUDE.md

Reinigungs-/Mitarbeiter-App: Expo + React Native (TypeScript) App mit Supabase-Backend.
Admins verwalten ein Unternehmen, legen Jobs an und weisen sie Mitarbeitern zu; Mitarbeiter sehen
und bearbeiten ihre zugewiesenen Aufträge (Start/Abschluss), auch offline.

Code-Kommentare und UI-Texte sind auf Deutsch.

## Stack

- **Expo** `~54` mit **expo-router** `~6` (file-based routing), React Native `0.81`, React `19`.
- **Supabase** (`@supabase/supabase-js`) für Auth, Datenbank und Realtime.
- **expo-notifications** für Push (Expo Push Service).
- **@react-native-community/netinfo** für Online-/Offline-Erkennung.
- Schrift: **Inter** (`@expo-google-fonts/inter`, 4 Gewichte).
- TypeScript, Pfad-Alias **`@/`** → Projektwurzel.

## Befehle

- `npm start` — Expo Dev Server (`APP_VARIANT=development expo start` — Metro-Manifest = Dev-Variante,
  passend zum Development-Build mit Schema `taskopsmanagerdev`)
- `npm run ios` / `npm run android` / `npm run web`
- `npm run lint` — `expo lint` (eslint, `eslint-config-expo`)
- `npm run reset-project` — Reset-Skript

Umgebungsvariablen: `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` (siehe `lib/supabase.ts`).

### EAS-Build-Profile und Umgebungen (`eas.json`)

EAS kennt genau drei Umgebungen (`production`, `preview`, `development`) — es gibt **keine**
eigene „staging"-Umgebung. Die Supabase-Werte liegen deshalb in den EAS Environment Variables
(**nie** in `eas.json`, damit kein Key im Git landet), das Build-Profil wählt nur die Umgebung:

| Profil | EAS-Umgebung | Backend | Schema | Distribution |
|---|---|---|---|---|
| `production` | `production` | Produktion | `taskopsmanager` | store (`autoIncrement`) |
| `preview` | `preview` | Produktion | `taskopsmanager` | internal |
| `preview-staging` | `development` | **Staging** | `taskopsmanagerdev` | internal |
| `development` | `development` | **Staging** | `taskopsmanagerdev` | internal (Dev-Client) |

`preview-staging` ist das RC1-Rehearsal-Profil: echte Standalone-App (kein Dev-Client) gegen
Staging, installierbar auf physischen Geräten. **Regel: jedes Profil mit `APP_VARIANT=development`
(= Schema `taskopsmanagerdev`) MUSS auf Staging zeigen** — die `uri_allow_list` der Projekte ist pro
Umgebung getrennt (Produktion nur `taskopsmanager://`, Staging nur `taskopsmanagerdev://`), ein
Dev-Schema-Build gegen Produktion bekäme seine Auth-Links also abgelehnt. Produktions-Allow-List
deshalb **nicht** um das Dev-Schema erweitern.

Hinweis (RR-3): `android.package` ist für `APP_VARIANT=development` (`development`, `preview-staging`)
`com.ferash.taskopsmanager.dev`, für `production`/`preview` unverändert `com.ferash.taskopsmanager` — ein
Staging-APK ersetzt die Produktions-App also nicht mehr. Voraussetzung: die `GOOGLE_SERVICES_JSON` der
EAS-Umgebung `development` enthält einen Firebase-Client für das `.dev`-Package (`app.config.js` bricht
den Android-EAS-Build sonst mit `[env-guard]` ab). EAS-Credentials sind pro applicationId: `.dev` braucht einen
eigenen FCM-V1-Key und einen eigenen Keystore (erster Build interaktiv). Staging-OTA/Android-Fingerprint: siehe
`docs/ota-updates.md`. iOS ist über `com.ferash.taskopsmanager.dev` getrennt.

## Architektur

### Routing (`app/`)
File-based via expo-router. `app/_layout.tsx` lädt Fonts, richtet Notifications ein und stellt
`AuthProvider` → `JobProvider` bereit. `app/index.tsx` ist das Routing-Gate:
nicht eingeloggt → `/welcome`; eingeloggt ohne `company_id` → `/setup-company`;
sonst rollenabhängig → `/(admin-tabs)/dashboard` bzw. `/(employee-tabs)/overview`.

- `(admin-tabs)/` — dashboard, jobs, employees, profile
- `(employee-tabs)/` — overview, jobs, profile
- Auth-Routen: `welcome`, `login`, `register`, `forgot-password`, `setup-company`
- Detail-/Form-Routen: `jobs/create`, `jobs/[id]/index`, `jobs/[id]/edit`, `employees/[id]/index`

Die Route-Dateien sind dünn — die eigentliche UI liegt in `features/` (z. B. `features/jobs/JobsListScreen.tsx`).

### State / Context (`context/`)
- **`AuthContext.tsx`** — Session, User, `profile`, `role` (`admin`|`employee`), `loading`,
  `signOut`, `refreshProfile`. Bootstrappt die Session, hört auf `onAuthStateChange`,
  registriert/speichert den Expo-Push-Token am Profil.
- **`JobContext.tsx`** — Jobs + Mitarbeiter-Liste, CRUD (`createJob`/`updateJob`/`deleteJob`),
  `startJob`/`completeJob`, sowie Offline-/Sync-Status (`online`, `pendingCount`, `pendingActions`,
  `isSyncing`, `syncFailed`, `retrySync`). Lauscht auf NetInfo (Sync bei Reconnect) und auf
  Supabase-Realtime (`jobs`-Tabelle). Merged zusätzlich das Ungelesen-Flag `hasUnreadComments`
  pro Job (online, best-effort) und bietet `markJobCommentsAsRead(jobId)`.

### Services (`services/`)
- `profileService.ts` — `getProfileByUserId`, Typen `AppRole` / `AuthProfile`.
- `jobs/jobs.service.ts` — alle Supabase-Job-Operationen; mappt DB-Rows (snake_case) auf das
  App-`Job`-Format (camelCase). Schreib-Operationen prüfen `role === "admin"`. Versendet Push bei
  Job-Zuweisung. Terminierung wird in `buildSchedulePayload` serverseitig validiert (single vs. recurring).
- `comments/comments.service.ts` — Job-Kommentare (append-only, **online-only**, keine Offline-Queue):
  `getJobComments` (RPC `get_job_comments` — **nicht** der `profiles:author_id`-Embed: dessen RLS
  filtert für Mitarbeiter fremde `profiles`-Zeilen weg → Autorname „Unbekannt"; die RPC ist
  SECURITY DEFINER mit Sichtbarkeit exakt wie die `job_comments`-SELECT-Policies, Migration
  `20260911000000`), `addJobComment`, `getUnreadCommentJobIds` (RPC `get_unread_comment_job_ids`),
  `markJobCommentsAsRead` (Upsert auf `job_comment_reads`).
- `offline/` — Offline-Queue für Job-Aktionen: `jobs.queue.ts` (Pending-Actions in AsyncStorage),
  `jobs.storage.ts` (Job-Cache), `jobs.merge.ts` (Pending-Actions über Server-/Cache-Jobs legen),
  `jobs.sync.ts` (Queue gegen Server synchronisieren).
- `auth/registerAdmin.ts`, `company/setupCompanyForAdmin.ts`, `employees/createEmployee.ts`.
- `company/company.service.ts` — `getOwnCompany` (RLS-Read), `updateOwnCompany` (RPC `update_own_company`
  — companies hat **keine** UPDATE-RLS-Policy, das ist der einzige client-Schreibpfad). Typ `Company`.
- `profile/updateOwnProfile.ts` — Name + Telefon selbst pflegen (direktes `.update()` über
  "update own profile"; `enforce_profile_field_guard` schützt phone/full_name **nicht**).
- `notificationService.ts` — `setupNotifications`, `registerForPushNotifications`.

### Backend (`lib/`, `supabase/`)
- `lib/supabase.ts` — Supabase-Client (AsyncStorage als Session-Storage auf Mobile).
- `lib/schema.sql` — DB-Schema (Referenz). Tabellen u. a. `companies`, `profiles`, `jobs`,
  `job_comments`, `job_comment_reads`.
  Hinweis: `profiles` hat **keine** `email`-Spalte (E-Mail liegt nur in `auth.users`).
  `companies` trägt Kontakt-Fundament (20260912000000): `contact_email`/`contact_phone` (E.164),
  `timezone` (Default `Europe/Berlin`) und `locale` (Default `de`, noch kein UI). `profiles.phone`
  (E.164, selbst editierbar) + `phone_verified_at` (Reserve). Telefon-Normalisierung/-Format:
  `utils/phone.ts` (E.164, DE-Default, **ohne** libphonenumber). Tap-auf-Nummer → Bestätigung → Dialer:
  `callPhone()` in `utils/dialogs.ts` bzw. die `PhoneRow`-Komponente.
  `profiles.locale` (20260915000000, Default `de`, `de`/`en`/`ar`/`tr`) ist die **Sprache pro Nutzer**
  (nicht pro Firma — `companies.locale` bleibt Firmen-Default, z. B. für Rechnungen, und wird NICHT
  für Push verwendet). Selbst editierbar wie `phone` (kein Guard-Trigger-Eintrag nötig). Wird bei
  explizitem Sprachwechsel im Client synchronisiert (`services/profile/updateOwnLocale.ts`), nie beim
  Kaltstart, und blockiert den lokalen Wechsel bei Fehler/Offline nie. `claim_notification_deliveries()`
  liefert sie als `recipient_locale` an `dispatch-notifications` (Push-Text-Lokalisierung, deutscher
  Fallback bei fehlendem/ungültigem Wert; Server übersetzt nur Grammatik/Labels, nie gespeicherte
  Geschäftsdaten wie Kunden-/Mitarbeitername).
  `jobs` hat zusätzlich Terminierungs-Spalten: `job_type` (enum `single`|`recurring`), `date`,
  `start_time`, `recurring_days text[]`, `is_active`. Wiederkehrende Aufträge werden als **eine Regel**
  gespeichert (keine vorausberechneten Einzel-Jobs).
  `jobs` trägt außerdem `started_at`/`started_by` und `completed_at`/`completed_by` — die `*_by`-Spalten
  halten nur den **Akteur** des jeweiligen Übergangs fest (siehe „Geteilte Job-Uhr" unten).
  RPCs u. a.: `start_own_job`/`complete_own_job` (Employee-Aktionen trotz RLS), `setup_company_for_admin`,
  `update_my_push_token`, `get_unread_comment_job_ids` (ungelesene Kommentar-Job-IDs).
  **Wichtig:** `lib/schema.sql` ist nur Referenz — Schema-Änderungen müssen **manuell im Supabase
  SQL Editor** angewandt werden. Sonst Fehler wie `column jobs.job_type does not exist` (oder fehlende
  `job_comments`/`job_comment_reads`-Tabellen).
- `supabase/functions/create-employee/` — Edge Function (Deno) zum Anlegen von Mitarbeitern.
- `supabase/.temp/` — lokale CLI-Artefakte, **gitignored** (nicht ins Repo).

### Typen (`types/`)
- `types/job.ts` — `Job`, `JobStatus` (`open`|`in_progress`|`completed`), `JobType` (`single`|`recurring`),
  `JobAssignee` (**maßgeblich für jede Mitarbeiter-Anzeige**, `Job.assignees[]`),
  `CreateJobInput`, `EmployeeOption`. Terminierung am `Job`: `jobType`, `date` (`YYYY-MM-DD`, nur single),
  `startTime` (`HH:mm`), `recurringDays` (Kurzcodes `mon`…`sun`, nur recurring), `isActive`.
  Job trägt zusätzlich `hasUnreadComments` (gemerged im JobContext, nicht in `mapJob`) sowie
  `startedBy`/`completedBy` (Akteure der Übergänge — nur IDs, Namen werden über `assignees` aufgelöst).
- `types/comment.ts` — `JobComment`, `CreateCommentInput` (Job-Kommentare).

### Theming (`constants/`, `hooks/`)
- `constants/colors.ts` — Light-/Dark-Paletten (`ColorPalette`).
- `constants/theme.ts` — zentrales Theme (`spacing`, `radius`, `typography`, `shadows`).
  Neue Screens nutzen **`useAppTheme()`** (`hooks/useAppTheme.ts`, folgt System-Color-Scheme).
  Die alten Exports `Colors`/`Spacing`/`Radius`/`Typography`/`Shadows` sind **`@deprecated`**
  (immer Light-Werte) und werden schrittweise migriert — in neuem Code nicht verwenden.

### UI (`components/`, `features/`)
- `components/ui/` — wiederverwendbare Bausteine (AppHeader, KPICard, StatusBadge, OfflineBanner,
  SkeletonCard, ScreenContainer, InitialsAvatar, DateTimeField, ErrorBanner, InfoRow …).
  `DateTimeField` kennt `mode="datetime"` (Datum→Uhrzeit, für single) und `mode="time"` (nur Uhrzeit,
  für recurring). Das `Input` führt internen Focus-State **und** durchgereichte `onFocus`/`onBlur` zusammen
  (Spread darf den internen Handler nicht überschreiben).
- `components/JobCard.tsx` — Job-Listenelement. Zeigt Zeit/Wochentage via `utils/jobSchedule` und im
  Heute-Kontext (Prop `dueToday`) einfache Hinweis-Chips: „Heute fällig", „Startet um HH:mm",
  „Noch nicht gestartet"; recurring zeigt Wochentage wie „Mo, Do".
- `features/jobs/components/JobFormFields.tsx` — Job-Formular (Kunde/Ort/Service/Mitarbeiter/Notizen)
  inkl. Auftragstyp-Umschalter (Einmalig/Wiederkehrend), Wochentag-Auswahl, Uhrzeit und Aktiv-Schalter.
- `features/jobs/components/JobComments.tsx` (+ Hook `useJobComments`) — Kommentar-Liste + Eingabe;
  `onInputFocus` triggert Auto-Scroll im `JobDetailScreen` (siehe Keyboard-Handling unten).
- `features/` — Screen-Implementierungen pro Domäne (auth, home, jobs, employees, admin, profile),
  inkl. lokaler Komponenten/Hooks (z. B. `features/jobs/hooks/useJobForm.ts`).

### Sonstiges
- `i18n/` — Übersetzungen (`translations.ts`, `useTranslation.ts`).
- `utils/` — `date.ts` (inkl. Zeit-/Datum-Helfer `formatTimeHHmm`, `formatDateISO`, `isSameLocalDate`),
  `recurrence.ts` (Wochentage `WEEKDAYS`, `getWeekdayKey`, `isWeekdayInList`, `formatRecurringDays`),
  `jobAssignees.ts` (zentrale Zuweisungs-Helfer `getAssignees`, `isAssignedTo`, `isPrimaryAssignee`,
  `canRunJobActions`, `formatAssigneesShort/Full` — siehe Konvention unten),
  `jobSchedule.ts` (zentrale Terminierungs-Helfer `isJobToday`, `getJobDisplayTime`, `getRecurringDaysLabel`
  — genutzt von Employee-Übersicht, Admin-Dashboard und JobCard), `debug.ts`.
- `data/` — statische/Beispiel-Daten (`jobs.ts`, `employees.ts`).

## Konventionen

- DB nutzt snake_case, die App camelCase — Mapping passiert in den Services (`mapJob` etc.).
- Job-Schreibrechte: nur `admin` (in den Services serverseitig erneut geprüft).
- Offline-First für Jobs: bei fehlender Verbindung werden Aktionen in die Queue gelegt, optimistisch
  im State gespiegelt und bei Reconnect synchronisiert — neue Job-Logik soll dieses Muster wahren.
- Neue Screens/Komponenten: `useAppTheme()` statt der deprecated Theme-Exports.
- **Auth-Deep-Links nie selbst bauen:** client-seitige `redirectTo` für Auth-Mails ausschließlich über
  `createAuthRedirectUrl()` (`services/auth/authRedirect.ts`) — Produktions-Build → `taskopsmanager://`,
  Development-Build → `taskopsmanagerdev://`. Server-seitig (Edge Functions) über
  `supabase/functions/_shared/appUrlScheme.ts` (Staging-Projekt → Dev-Schema). Jede Supabase-`uri_allow_list`
  enthält **nur das eigene Schema** — sonst öffnet ein Staging-Link die Produktions-App (Phase 14).
- Terminierung: Maßgeblich sind `jobType`/`date`/`startTime`/`recurringDays`/`isActive`. Für **single**-Jobs
  wird `scheduled_start` zusätzlich aus Datum+Uhrzeit befüllt (Detail-/Monats-Anzeigen bleiben lauffähig);
  **recurring**-Jobs haben `scheduled_start = null`. Validierung der Kombination erfolgt serverseitig in
  `jobs.service.ts` (`buildSchedulePayload`).
- Job erstellen/bearbeiten (`AdminScreen`, `EditJobScreen` über `useJobForm` + `JobFormFields`): Admin wählt
  **Einmalig** (Datum + Uhrzeit) oder **Wiederkehrend** (Wochentage + Uhrzeit + Aktiv/Inaktiv). Validierung:
  single braucht Datum **und** Uhrzeit; recurring braucht mind. **einen** Wochentag **und** Uhrzeit. Kunde,
  Ort/Location, Service bleiben Pflicht; Mitarbeiter-Zuweisung und Notizen optional.
- **Mehrere Mitarbeiter pro Auftrag:** Maßgeblich für jede ANZEIGE ist `Job.assignees[]` (aus
  `job_assignments`, gemappt in `jobs.service.ts`). `Job.employeeId`/`employeeName` sind `@deprecated`
  und tragen nur noch den Schreibpfad sowie den Bestands-/Kompatibilitätszweig. Zuweisungs-Anzeige nicht
  selbst formatieren: `utils/jobAssignees.ts` nutzen.
- **Aktions-Gating — zwei Gates, nie selbst gebaut:** jeder Button muss dem SERVER-Prädikat entsprechen,
  das ihn ausführt. Es gibt genau zwei:
  - `canRunJobActions(job, role, employeeId)` → **Start/Abschluss**. Seit Phase 7 („Shared Job Time",
    Migration `20260731000000`) erlauben `start_own_job`/`complete_own_job` die **volle Zuweisungsmenge**
    (ODER den Legacy-Zeiger für Bestandszeilen ohne `job_assignments`-Zeile). Prüft zusätzlich
    `role='employee'` und `jobType='single'` — beides steht serverseitig ebenfalls außerhalb der
    ODER-Klammer, weil Recurring-Parent-Regeln selbst Zuweisungen tragen.
  - `isAssignedTo(job, employeeId)` → **Kommentar schreiben, Foto-Upload**. Seit Migration
    `20260826000001` erlauben die INSERT-Policies auf `job_comments`/`job_photos`/`storage.objects`
    ebenfalls die volle Zuweisungsmenge (ODER den Legacy-Zeiger). Zuvor bestand hier eine bewusste
    Asymmetrie zu Start/Abschluss (nur der Legacy-Primär durfte schreiben) — die Migration hat sie
    aufgelöst.
  - `isAssignedTo(job, employeeId)` deckt seit Migration `20260904000000` **auch** das Markieren des
    **Ungelesen-Status** ab: `get_unread_comment_job_ids()` autorisiert Mitarbeiter jetzt über dieselbe
    Zuweisungsmenge (ODER Legacy-Zeiger) wie alle Kommentar-/Foto-Policies. Vorher hing die RPC allein
    an `jobs.assigned_to` — ein sekundär Zugewiesener bekam nie einen roten Punkt. Der Umbau war erst
    möglich, nachdem `20260826000001` den Schreibpfad auf `job_comment_reads` geöffnet hatte; **diese
    Kopplung ist bindend** (RPC meldet ⇒ derselbe Nutzer muss markieren dürfen), sonst kehrt der
    dauerhaft hängende Ungelesen-Punkt zurück.
  - `isPrimaryAssignee(job, employeeId)` ist **kein eigenständiges Gate mehr**, aber weiterhin der
    **Legacy-Zweig zweier Gates**: `canRunJobActions()` und `canMarkCommentsRead`
    (`JobDetailScreen`). Für Bestands-Aufträge ohne `job_assignments`-Zeile liefert `mapAssignees()`
    `[]`, `isAssignedTo()` also `false` — beide Server-Prädikate tragen dort aber weiterhin
    `assigned_to = auth.uid()`. Ein Client-Gate, das nur einen der beiden ODER-Zweige abbildet, ist
    falsch. Kommentar schreiben und Foto-Upload laufen dagegen allein über `isAssignedTo()`.
- **Geteilte Job-Uhr (Shared Job Time):** ein Auftrag hat **genau eine** offizielle Dauer
  (`completed_at - started_at`). Wer Start/Abschluss gedrückt hat, ist dafür unerheblich — **alle**
  Zugewiesenen erhalten diese Zeit im Stundenzettel, auch wer Start nie gedrückt hat. Der erste
  erfolgreiche Übergang gewinnt (Statusbedingung im UPDATE), jeder weitere ist ein idempotenter No-Op.
  `jobs.started_by`/`completed_by` halten nur den **Akteur** fest (Nachvollziehbarkeit, **nie**
  Abrechnungs- oder Berechtigungsgrundlage). Es gibt bewusst **keine** Pro-Mitarbeiter-Timer und
  **keine** Anwesenheitserfassung: `job_assignments.attendance`/`counts_for_timesheet` werden von
  nichts gepflegt — nicht darauf filtern (sonst leere Stundenzettel).
- **Heute-Logik nicht duplizieren:** Die „heute fällig?"-Entscheidung liegt zentral in `utils/jobSchedule.ts`
  (`isJobToday`/`getJobDisplayTime`/`getRecurringDaysLabel`) und wird von `EmployeeOverviewScreen`,
  `AdminDashboardScreen` und `JobCard` genutzt. Neue Screens diesen Helper verwenden, keine eigene
  Wochentag-/Datums-Logik in Screens schreiben.
- Kommentare sind **append-only und online-only** (kein Edit/Delete, keine Offline-Queue). Ungelesen-Status
  läuft über `job_comment_reads` + RPC; `JobDetailScreen` markiert Kommentare beim Öffnen als gesehen.
- **Keyboard-Handling Kommentare:** `JobDetailScreen` nutzt `KeyboardAvoidingView` + ScrollView-Ref; bei
  Fokus auf das Kommentarfeld (`onInputFocus`) wird ans Ende gescrollt, damit Eingabe + Senden über der
  Tastatur sichtbar bleiben.
- **Client-Compatibility (Migration `20260916120000`) — Web ist bewusst kein unterstütztes
  Ziel für Job-Schreibpfade.** `start_own_job`/`complete_own_job`/`set_job_assignments` prüfen serverseitig
  `enforce_min_client_version()` anhand der Header `x-taskops-platform`/`x-taskops-build`
  (`utils/clientBuild.ts` → `lib/supabase.ts`). Offiziell supported sind nur native iOS-/Android-Builds;
  Web ist Dev-/QA-Ziel. `getClientPlatform()` liefert für Web absichtlich `null` → keine Header → sobald
  `app_config.enforcement_enabled=true` ist, bekommt ein Web-Aufruf dieser RPCs dieselbe 22023-Ablehnung
  wie ein zu alter mobiler Client. **Keinen Web-Bypass einbauen** — fehlende Header müssen weiterhin einen
  nicht unterstützten Client identifizieren können, das ist der Zweck der Durchsetzung, nicht ihre Lücke.
  Der client-seitige `isVersionBlocked`-Hinweis (`AuthContext.tsx`, reiner UX-Nudge, keine Sicherheitsgrenze)
  blockiert Web ebenfalls nie, aus demselben Grund (kein Store-Update-Pfad) — das ist unabhängig von der
  harten Server-Durchsetzung und ändert nichts an obigem.
- Lokale Dateien gehören nicht ins Repo: `.claude/` und `supabase/.temp/` sind in `.gitignore`.

## Bekannte technische Schuld

- **Keine Job-Occurrences (bewusst, MVP-Scope).** Recurring Jobs sind Regeln/Templates — eine Zeile in der
  DB, kein pro-Tag materialisiertes Vorkommen. `status`, `started_at`, `completed_at` gelten daher **global
  pro Regel, nicht pro konkretem Tag** (z. B. „Montag abgeschlossen" markiert fälschlich auch Donnerstag).
  Sauber wäre später ein Occurrence-System: *recurring job = Regel*, *job occurrence = Ausführung an einem
  Tag*. Noch nicht gebaut, weil für das MVP zu groß. `isJobToday()` beantwortet nur „heute fällig?".
