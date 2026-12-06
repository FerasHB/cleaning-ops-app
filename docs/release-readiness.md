# Release Readiness — Work Recovery (S1–S1.8) + RR-3

Stand: 2026-12-06. `main` = `c34f060`, enthält #155 (S-1), #154 (RR-3) und #153 (Konzept Admin Job Cancellation).
Diese Datei ist die Roadmap bis zur Production-Freigabe. Sie trennt **verbindliche Release-Blocker** von
**zurückgestellter Geräte-Validierung**. Jeder Schritt mit Build, OTA, Deployment oder DB-Mutation braucht eine
eigene Freigabe durch den Owner.

## Stand der Umgebungen

| Umgebung | Datenbank | App |
|---|---|---|
| Staging (`legzogskvcmicdgowyax`) | bis `20261123000000`: Sweeper-Vault + Work Recovery S1–S1.7 + Export-Datei | iOS-Build `096b7ff3` (Stand vor RR-3, bekommt nach #154 kein Staging-OTA mehr), Android-Build `a3cc1e10` (`.dev`, Commit `459f618` = Inhalt von #154, **ohne** #155) |
| Production (`ivzsbspopudqgobunsdv`) | Head `20261030000002`. **Fünf Migrationen fehlen:** `20261109000000`, `20261120000000`, `20261121000000`, `20261122000000`, `20261123000000` | unverändert |

## P1-2 Geräte-Validierung — **teilweise abgeschlossen**

Getestet wurde auf echten Geräten gegen Staging, nur mit synthetischen Daten. Beide QA-Firmen wurden über die In-App-Kontolöschung entfernt (`others_md5` vorher = nachher). Production blieb unberührt. Belege liegen außerhalb des Repos im Evidenz-Ordner von P1-2 (Mutation-Log, SHA-256-Listen, Snapshots).

| Bereich | iOS (2026-12-03) | Android (2026-12-05, Samsung Galaxy A8, Android 9) |
|---|---|---|
| Export ohne Daten | PASS (I-1) | PASS (A-1) |
| Export mit Daten, Datei geprüft | PASS (I-2) | PASS (A-2) |
| Datei-Integrität am Mac (SHA-256, Größe, `1.50`, 20-stellige Zahl, Umlaute) | PASS (I-3) | PASS (A-3) |
| Teilen abbrechen bestätigt nichts | PASS (I-4) | PASS mit Beweisgrenzen (A-4) |
| Bestätigen / Löschsperre | PASS (I-5) | PASS (A-5) |
| Lokale Kopie löschen | PASS (I-7, I-9b) | PASS (A-7) |
| Neustart / Wiederholung / Wiederverwendung der Export-ID | PASS (I-8, I-9) | PASS (A-8, A-9) |
| Offline (Bestätigen und Export) | PASS mit Befunden (I-10) | PASS (A-10), kein Auto-Ack |
| Push bis Expo | — | PASS (Receipt `ok`) |
| Recovery-Deep-Link → Dev-App, Passwort-Reset | — | PASS |
| Firmenlöschung (Cleanup) | PASS (I-13) | PASS (B4) |
| Rechte (Backend) | PASS (I-11B, nur Rollback) | durch I-11B abgedeckt |

## Verbindliche Release-Blocker

| # | Blocker | Status | Nächster Schritt |
|---|---|---|---|
| B-1 | **S-1:** Nach fehlgeschlagener Bestätigung blieben Checkbox und Button aktiv. Dazu ein Doppel-Tap-Race (2 Acks). | **Code erledigt** (#155, `4206f18`). Verhaltenstests laufen in CI. | Geräte-Retest in B-3 |
| B-2 | **RR-3:** Staging-APK ersetzte die Production-App. | **Code erledigt** (#154, `c8abd52`). FCM- und Keystore-Credentials für `.dev` vorhanden. | — |
| B-3 | **Gezielte Staging-Validierung auf neuen Builds** von `main` ≥ `c34f060`: je ein iOS- und Android-`preview-staging`-Build. iOS ist ohnehin nötig, weil sich die Runtime durch RR-3 geändert hat. | offen, Builds brauchen Freigabe | Nur testen: ein fehlgeschlagener Offline-Ack → Reconnect → Checkbox leer, Button gesperrt, kein Ack ohne neuen Tap (iOS + Android). Auf Android zusätzlich prüfen, ob der Push angezeigt wird und der Tap die Dev-App öffnet. Keine Wiederholung bereits bestandener Tests. |
| B-4 | **RR-2 Wortlaut** „Sie wird nicht in Gerätesicherungen übernommen“. Backup/Restore ist auf keinem Gerät verifiziert. | offen | Text so neu bewerten, dass er keine unbelegte Backup-Garantie gibt. Übersetzungen de/en/ar/tr. |
| B-5 | **Production-Migrationen** (die fünf oben genannten). | offen | **Erst nach B-3**, außer es wird eine technische Abhängigkeit dokumentiert. Ablauf: lokaler Rehearsal gegen einen Prod-Abzug, Backup, Zeitfenster, Freigabe. Zu prüfen: Verhalten bestehender Production-App-Versionen nach der Migration (Löschpfad, Sync-Guards). |
| B-6 | **Production-Builds und Store-Submission.** Technische Abhängigkeit: Ein Production-Build oder -OTA von `main` ruft die Recovery-RPCs auf und darf deshalb **erst nach B-5** an Nutzer gehen. | offen | eigene Freigabe |

Reihenfolge: B-3 → B-4 → B-5 → B-6.

## Offene Befunde (kein eigenständiger Blocker, aber Release-Risiko)

- **OF-1 — Root Cause Unknown** (iOS, I-10A): Bestätigung ohne reproduzierbare Ursache. #155 schließt nur den **bekannten** Client-Pfad (scharfe Checkbox nach Fehler) und belegt die Ursache nicht. Ein Szenario bleibt vom Client aus nicht verhinderbar: Der Ack-POST committet auf dem Server, die Antwort geht verloren, die UI zeigt „fehlgeschlagen“, der Server ist aber bestätigt. Die Löschung bleibt in der UI gesperrt, und der Server prüft beim Löschen erneut. Ein bestandener B-3-Retest senkt das Risiko, klärt aber nicht die Ursache. Kandidaten, nicht umgesetzt: Server-Status nach Transportfehler abfragen; Idempotenz-Token pro Versuch. Bis B-3 bestanden ist, wird OF-1 wie ein Blocker behandelt, danach P2.
- **F-2 (P2):** Unter iOS 26 löste der Tap, der das Share Sheet schloss, einen CSV-Arbeitszeit-Export aus. Der Verdacht ist ein Touch-Through. **Nicht** als plattformweites Verhalten belegt, nur einmal auf iOS beobachtet. Ein Export ist lesend, es entsteht kein Datenschaden.
- **P3:** Nach einem Neustart verlangt die UI erneut eine Bestätigung für eine Export-ID, die der Server bereits bestätigt hat. Das ist konservativ, ein erneuter Ack ist idempotent.
- **P3:** Wird während einer laufenden Ack-Anfrage zurückgesetzt und neu exportiert, bleibt ein neuer Bestätigen-Tap bis zum Ende der alten Anfrage ohne Rückmeldung wirkungslos. Das ist sicher, die Bestätigung wird nicht verbraucht.

## Zurückgestellte Geräte-Validierung (Not Verified, kein Blocker)

| Test | Belegt ist nur |
|---|---|
| Backup/Restore iOS (I-6b/c/d), Android (A-6), Gerätewechsel | Code und Build: iOS-Flag zurückgelesen (xattr an Kopien beobachtet). Die Android-APK schließt `recovery-exports/` für Cloud-Backup, Device-Transfer und `fullBackupContent` aus. |
| Dev und Production gleichzeitig installiert (Android) | APK-Manifest `com.ferash.taskopsmanager.dev`, getrenntes Schema. Auf dem Testgerät war keine Prod-App. |
| Push-Anzeige und Tap auf dem Gerät | Expo-Receipt `ok`. Wird in B-3 mitgeprüft. |
| Rechte auf dem Gerät (I-11A / A-11) | Backend-Probe I-11B. Ein zweites Gerätekonto fehlte. |
| Fail-closed bei fehlendem Backup-Ausschluss (I-12) | Unit-Tests. Auf einem korrekten Build nicht auslösbar. |

## Nicht Teil dieses Releases

- **Admin Job Cancellation** (P1, nur Konzept `docs/admin-job-cancellation.md`). Owner-Entscheidungen O-1 bis O-4 stehen aus.
- Production-Datenpflege: Admin-Review von 3 Kundenaufträgen. Die 15 verbleibenden `in_progress`-Aufträge bleiben bewusst unverändert.
