# Zentrale Berechtigungen

Getrennte Rechte: Essensplan ansehen, Essen eintragen/eigene Einträge löschen, fremde Einträge ändern, fremde Einträge löschen und Gerichtskatalog verwalten. Das Löschen eines Essens eines anderen Benutzers ist ein ausdrücklich zu vergebendes Verwaltungsrecht. Vergangene Einträge bleiben schreibgeschützt. Die lokale Namensliste für Verwalter entfällt.

Berechtigungen werden jetzt in **Family Access → Anwendung → Rolle** verwaltet. Benutzer können mehrere Rollen erhalten; ihre Freigaben ergänzen sich. Vorhandene Anwendungsrechte werden einmalig in Rollen mit dem Zusatz „übernommen“ importiert und den bisherigen Benutzern zugeordnet. Dashboardfreigaben und die Aktivierung der Dashboardnavigation werden dadurch nicht verändert.

Zum Entziehen eines Rechts alle zugewiesenen Rollen einschließlich übernommener Rollen prüfen. Neue Benutzer erhalten nach der Übernahme keine automatischen Anwendungsrechte. Echte HA-Administratoren behalten Vollzugriff zur Wiederherstellung. Geräte-, Eigentümer- und externe Kontoberechtigungen gelten zusätzlich; eine Rolle erzeugt keine HA-Administratorrechte.

**Aktualisierung:** zuerst Family Access Manager 1.1.0 oder neuer, danach die beteiligten Anwendungen aktualisieren und Home Assistant neu starten. Solange Family Access nicht eingerichtet ist, bleibt die bisherige Rechtevergabe erhalten. Ist Family Access eingerichtet, aber nicht verfügbar oder zu alt, werden Anwendungsaktionen für normale Benutzer abgelehnt. Lokale Benutzer-/Personen-, Geräte- und Musikkontozuordnungen bleiben für Identität und Eigentum erhalten; Rechte werden zentral vergeben.


## Eigene Essensbeteiligung ab 1.7.0

Jeder Anwender mit `view` und Bedienzugriff auf den Wochenplan-Sensor darf die eigene Teilnahme für heute und zukünftige Tage ändern. Dafür werden weder `plan` noch Katalog- oder Verwaltungsrechte vergeben oder benötigt. Die Benutzer-ID kommt ausschließlich aus dem authentifizierten Aufrufkontext; der Dienst nimmt keine fremde Benutzer-ID entgegen. Ein Konto ohne Essensplan-Zugriff, deaktivierte Konten sowie anonyme/systemeigene Aufrufe werden abgewiesen. Vergangene Tage bleiben schreibgeschützt.

Seit 1.7.1 ist die heutige Teilnahme ab 09:00 Uhr in der Home-Assistant-Zeitzone für alle Konten schreibgeschützt, einschließlich Verwaltungs- und HA-Administratorkonten. Die Prüfung erfolgt im Backend unter der Speichersperre. Zukünftige Teilnahme sowie das Planen und Verwalten von Gerichten behalten die bisherigen Rechte.
