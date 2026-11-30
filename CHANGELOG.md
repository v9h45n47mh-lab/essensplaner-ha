## 1.7.1 – 2026-11-30

- Die eigene Essensbeteiligung für heute ist nur vor 09:00 Uhr änderbar; danach bleibt der gespeicherte Stand sichtbar. Künftige Tage bleiben verfügbar.
- Home-Assistant-Zeitzone in Oberfläche und Backend, automatische Sperre ohne Neuladen sowie Prüfung der Frist nach Wartezeiten beim Speichern.
- Bestehende Kalender-, Katalog- und Rollenrechte sowie HA UI Kit 1.18.0 bleiben erhalten.

## 1.7.0 – 2026-11-30

- Eigene Essensbeteiligung per Bestecksymbol für jeden Anwender mit Zugriff auf den Essensplan. Initial essen alle mit; verständliche Anzeige der abgemeldeten Personen.
- Persistente Abmeldungen pro Konto/Datum, sichere Selbstzuordnung, direkte Aktualisierung und Rücknahme, auch ohne Planungsrecht oder bereits geplantes Gericht.
- Gemeinsame Symbole und Komponenten aus HA UI Kit 1.18.0. Bestehende Rollenrechte und schreibgeschützte Historie erhalten.

# Änderungen

## 1.6.1

Auch in Gerichte speichern und die zugehörigen Katalogfelder werden beim freien Einplanen nur mit dem Recht Gerichte und Gerichtskatalog verwalten angezeigt. Freie Mahlzeiten können mit Planungsrecht weiterhin eingeplant werden, ohne den Gerichtskatalog zu ändern. Nach einem Rechteentzug werden auch vorbereitete Katalogspeicherungen nicht mehr ausgeführt. Die Backend-Prüfung bleibt maßgeblich.

## 1.6.0

Getrennte Rechte: Essensplan ansehen, Essen eintragen/eigene Einträge löschen, fremde Einträge ändern, fremde Einträge löschen und Gerichtskatalog verwalten. Das Löschen eines Essens eines anderen Benutzers ist ein ausdrücklich zu vergebendes Verwaltungsrecht. Vergangene Einträge bleiben schreibgeschützt. Die lokale Namensliste für Verwalter entfällt.

Berechtigungen werden jetzt in **Family Access → Anwendung → Rolle** verwaltet. Benutzer können mehrere Rollen erhalten; ihre Freigaben ergänzen sich. Vorhandene Anwendungsrechte werden einmalig in Rollen mit dem Zusatz „übernommen“ importiert und den bisherigen Benutzern zugeordnet. Dashboardfreigaben und die Aktivierung der Dashboardnavigation werden dadurch nicht verändert.

Zum Entziehen eines Rechts alle zugewiesenen Rollen einschließlich übernommener Rollen prüfen. Neue Benutzer erhalten nach der Übernahme keine automatischen Anwendungsrechte. Echte HA-Administratoren behalten Vollzugriff zur Wiederherstellung. Geräte-, Eigentümer- und externe Kontoberechtigungen gelten zusätzlich; eine Rolle erzeugt keine HA-Administratorrechte.

**Aktualisierung:** zuerst Family Access Manager 1.1.0 oder neuer, danach die beteiligten Anwendungen aktualisieren und Home Assistant neu starten. Solange Family Access nicht eingerichtet ist, bleibt die bisherige Rechtevergabe erhalten. Ist Family Access eingerichtet, aber nicht verfügbar oder zu alt, werden Anwendungsaktionen für normale Benutzer abgelehnt. Lokale Benutzer-/Personen-, Geräte- und Musikkontozuordnungen bleiben für Identität und Eigentum erhalten; Rechte werden zentral vergeben.

