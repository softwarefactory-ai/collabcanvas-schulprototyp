# CollabCanvas Schulprototyp

Eine gemeinsame Zeichenfläche im Browser. Beitritt mit erfundenem Nickname, Striche erscheinen bei allen live, wer später dazukommt sieht den vollständigen Stand. Keine Konten, keine externen Dienste, keine Datenbank, keine Abhängigkeiten.

## Laufzeit
Node.js 18 oder neuer (nur Node-Built-ins, kein `npm install`). Prüfen: `node --version`. Speicher: nur im RAM des Servers.

## Start / Stopp (Ubuntu)
Im entpackten Ordner:

    HOST=0.0.0.0 PORT=3000 node server.js

- Browser-URL: `http://<Server-IP>:3000` (lokaler Test: `http://127.0.0.1:3000`)
- Ohne `HOST` bindet der Server nur an 127.0.0.1 (Standard-Port 3000).
- Stopp: `Ctrl-C` im selben Terminal (oder `kill <PID>`). Es bleibt kein Dienst zurück.
- Die Firewall bzw. Netzwerkfreigabe des Ports richtet die betreibende Person selbst ein.

## Neustartverhalten
Alles liegt nur im Arbeitsspeicher. Nach Stopp/Neustart ist die Fläche leer; Browser müssen die Seite neu laden und neu beitreten.

## Kurze Mehrbrowser-Prüfung
1. Server starten, Seite in Browser A öffnen, Nickname eingeben, beitreten, einen Strich zeichnen.
2. Browser B (zweites Profil oder privates Fenster) öffnen, anderen Nickname wählen: Der Strich aus A ist sofort sichtbar.
3. In B zeichnen: Der Strich erscheint in A ohne Neuladen.
4. Browser C erst jetzt öffnen und beitreten: Alle bisherigen Striche sind vorhanden.
5. Server mit Ctrl-C stoppen und neu starten, Seite neu laden: Fläche ist leer.

Grenzen für schwache VMs: max. 40 Teilnehmende, 5000 Striche, 30 Striche je 10 s und Person. Kein Schutz gegen absichtliche Manipulation – nur kurz im Unterricht betreiben.
