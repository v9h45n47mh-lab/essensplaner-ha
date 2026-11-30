# Eigene Essensbeteiligung · 1.7.0

Jeder Anwender mit Zugriff auf den Essensplan und Bedienzugriff auf dessen Sensor kann pro heutigem/zukünftigem Tag das eigene Konto abmelden und wieder zusagen. Initial essen alle mit. Die Anzeige bildet Singular und Aufzählungen mit „und“ ab. Sie aktualisiert sich in allen geöffneten Karten.

Abmeldungen liegen unabhängig vom Gericht unter `attendance[Datum][Benutzer-ID] = Anzeigename`. Ohne diese optionale Struktur gilt bei bestehenden Installationen unverändert: alle essen mit. Das Speicherschema benötigt keine Migration. Ein Gerichtwechsel oder das Entfernen eines Gerichts verändert die Beteiligung nicht. Vergangene Tage bleiben schreibgeschützt.

Der neue Dienst `essensplaner.set_attendance` akzeptiert nur Datum, `attending` und das bekannte Sensorziel. Die Identität stammt aus dem authentifizierten Aufrufkontext; fremde Identitäten werden nicht als Parameter akzeptiert. Ein Planungs- oder Katalogrecht ist für die eigene Beteiligung nicht erforderlich. Das Backend prüft Ziel, Bedienzugriff, aktives Konto und das bestehende Anwendungsrecht `view`; anonyme Aufrufe sind ausgeschlossen. Änderungen werden unter derselben Sperre wie Kalenderänderungen gespeichert. Explizite Zustände sind idempotent; parallele Abmeldungen verschiedener Konten überschreiben sich nicht. Ein Speicherfehler nimmt die Änderung zurück.

HA UI Kit 1.18.0 enthält die gemeinsamen Symbole `meal` und `meal-off`, den optionalen zugänglichen Zustand von Symbolbuttons und die rückwärtskompatiblen Kalenderoptionen. Die Integration liefert unveränderte lokale Dateien einschließlich Lizenz, Manifest und Prüfsummen mit. Lokale CSS- oder Symbolüberschreibungen werden nicht hinzugefügt.

## Prüfung

- App-DOM-Tests in UTC und Europe/Berlin: Standard „Alle essen mit“, eigene Umschaltung, Singular/Zweier-/Dreieraufzählung, kein Tageseditor beim Abmelden, Live-Aktualisierung zwischen Konten, leere Tage, Konten ohne Planungsrecht, Fehler, sichere Textausgabe und schreibgeschützte Historie bestanden.
- Backend-Tests des ausgelieferten Handlers: Kontextidentität, Standardwerte/Idempotenz, parallele Konten, Datumstrennung, Gerichtwechsel/Löschen, Persistenz nach Neuladen, Speicherrücknahme, falsche Sensorziele, fehlende Bedienrechte, ungültige/inaktive Konten, Rollenentzug während der Wartezeit und Archivschutz bestanden. Der echte Sensor liefert voneinander unabhängige Aktualisierungssnapshots.
- Bestehende Rollen-, Katalog-, Eigentümer-, Frontend- und Prüfsummenprüfungen sowie Python-Kompilierung bestanden. Release-Pakete werden deterministisch erzeugt und geprüft.
- UI Kit: Build, 56 Unit-Tests und Übereinstimmungsprüfung der erzeugten Dateien bestanden.
- Verbundener Chromium-Browser mit Testdaten: Standardzustand, Abmeldung von Manuel und Paul, Konto ohne Planungsrecht an einem leeren Tag sowie Desktop 1100 px und Mobil 375 px hell/dunkel geprüft. Kein horizontaler Überlauf, mindestens 40 × 40 px Bedienflächen und PASS beim direkten Stilvergleich mit UI Kit 1.18.0.
- Zusätzlich enthalten die Release-Workflows automatisierte Browserprüfungen; die App prüft die neue Funktion bei 1100/430/390/375 px in beiden Themes. Ein lokaler Browserstart ist hier nicht verfügbar; der offizielle Browserdownload wird von der Ausführungsumgebung abgewiesen. Die vollständigen Browserprüfungen laufen deshalb in GitHub Actions vor der Veröffentlichung.

Nach Installation Home Assistant neu starten und die App beziehungsweise das Dashboard neu laden.
