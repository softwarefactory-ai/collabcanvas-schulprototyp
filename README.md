# CollabCanvas Erweitert

Ein gemeinsamer Canvas im Browser, ohne Registrierung, Datenbank oder externe Dienste. Alles liegt nur im RAM des Servers (Neustart = leere Fläche).

## Laufzeit, Start, Stopp (Ubuntu)
Node.js 18+ (nur Built-ins, kein `npm install`).

    HOST=0.0.0.0 PORT=3000 node server.js

Browser: `http://<Server-IP>:3000` (lokal: `http://127.0.0.1:3000`; ohne `HOST` nur Loopback). Stopp: Ctrl-C bzw. `kill <PID>`. Firewall/Port-Freigabe richtet der Betreiber selbst ein. Seite neu laden behält Sitzung/Layer (solange der Server läuft und höchstens 30 s Pause); nach Server-Neustart neu beitreten.

## Oberfläche (nach Mockups)
Menüleiste oben, vertikale Werkzeugleiste links (Bearbeitungswerkzeuge nur für Designer; Kunde/PO sehen Wählen, Hand, Pfeil/Markierung als Feedback, Kommentar), grosse weisse Zeichenfläche, rechts Kommentare (auf-/zuklappbare Threads), Layer (nur Designer), Teilnehmende und Chat, unten Status, Online-Anzahl, Themen, Zoom und Koordinaten. Teilweise/offen gegenüber den Mockups: Textmenüs (Datei/Bearbeiten…), Kommentar-Filter, Kommentar-Popup am Marker, Layer hinzufügen/löschen und frei benannte Layer (Layer = je Designer). Die Mockup-PNGs sind nicht im ZIP; die Fläche ist bei Serverstart komplett leer (keine Demodaten).

## Rollen (serverseitig geprüft)
- **Designer**: Wireframe bearbeiten (Stift, Rechteck, Text), nur eigene Elemente ändern/löschen. Steuert Präsentation.
- **Kunde / Product Owner**: nur ansehen; Feedback (Pfeil, Markierung), Kommentare, Chat.
Die Rolle wird beim Beitritt frei gewählt (kein Login, kein Schutz gegen Rollenmissbrauch – Schulprototyp).

## Funktionsstatus
| # | Funktion | Status | Anmerkung |
|---|---|---|---|
| 1 | Echtzeit + Stand bei spätem Einstieg | fertig | Striche/Formen erscheinen erst nach Loslassen (keine Live-Vorschau fremder Striche) |
| 2 | Rollen Designer / Kunde / PO | fertig | Server lehnt Wireframe-Änderungen von Nicht-Designern ab (403) |
| 3 | Stift, Rechteck, Text, Auswahl/Verschieben/Löschen | fertig | Text per Doppelklick änderbar; Größe ändern fehlt |
| 4 | Layer je Designer, fremde lokal ausblenden | fertig | Layer = Besitzer; Ausblenden nur lokal |
| 5 | Live-Cursor mit Nickname | fertig | ca. 14 Updates/s, per HTTP-POST |
| 6 | Verankerte Kommentare, Antworten, Ein-/Ausklappen | fertig | Löschen/Erledigt-Markierung offen |
| 7 | Textchat | fertig | letzte 200 Nachrichten |
| 8 | Pfeile/Markierungen als Feedback, getrennt | fertig | eigene Feedback-Ebene, per Checkbox ausblendbar, nicht im PNG |
| 9 | Alle / Präsentation / Einzeln | teilweise | „Einzeln“ lokal pro Layer; „Präsentation“ vom Designer für alle geschaltet (nur Wireframe, alle Layer, ohne Feedback/Kommentare/Cursor); Ansicht des Präsentierenden wird nicht mitgeführt |
| 10 | Lokal verschieben/zoomen | fertig | Hand-Werkzeug, Mausrad, +/− |
| 11 | Eigene Änderungen rückgängig | fertig | Hinzufügen/Verschieben/Text/Löschen, 50 Schritte je Person, Strg+Z |
| 12 | PNG-Export des sichtbaren Wireframes | teilweise | implementiert, Download im Test nicht ausgeführt |

Grenzen: 40 Teilnehmende, 3000 Elemente, 300 Kommentare, 150 Aktionen/10 s je Person, Anfrage max. 32 KiB. Nutzereingaben werden nur als Text angezeigt (`textContent`) und serverseitig bereinigt.

## Tatsächlich gelaufene Tests (Node v24.22.1, nur Loopback)
- `node --test test/server.test.js`: 4 von 4 bestanden (Rollen-403, Echtzeit-Verteilung per SSE, Layer-Besitz, später Einstieg mit Snapshot, Undo, Kommentare+Antworten, Text nicht als HTML, Eingabeprüfung, Präsentation nur Designer, Cursor).
- Layout-Nachtrag, Browser-Smoke-Test: frischer Server meldet 0 Personen/Elemente/Kommentare; Designer-Ansicht (Werkzeugleiste, Zeichnen, Kommentar von zweitem Teilnehmer, Statusleiste "1 online / 1 Themen"); als Product Owner nur Feedback-Werkzeuge, Layer-Bereich ausgeblendet, später Einstieg zeigt Stand. Server-Tests wurden nach dem Layout-Umbau nicht erneut ausgeführt (Server-Code unverändert).
- Browser-Smoke-Test (ein Browser-Tab, Ereignisse per Skript): Beitritt als Designer, Rechteck und Stift zeichnen, Verschieben, Löschen, Rückgängig; Kunden-Kommentar von zweitem Teilnehmer erschien; Wireframe-Schreibversuch des Kunden ergab 403; keine JS-Fehler.
- Nicht getestet: PNG-Download, echte Mehrbrowser-Sitzung, Touch, Ubuntu-VM, Lastverhalten, Textwerkzeug und Präsentation im Browser.

