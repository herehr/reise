# Reise-Server

Ablage für die Reisekostenabrechnungen. Vorher lagen die Daten allein im
`localStorage` des jeweiligen Browsers und waren weg, sobald jemand seine
Website-Daten löschte.

Der Server ist eine Zugabe, keine Voraussetzung: Ohne gesetzte
`VITE_API_BASE_URL` baut das Frontend ohne Server-Knöpfe und arbeitet wie
bisher rein im Browser.

## Was gespeichert wird

| Tabelle | Inhalt |
|---|---|
| `mitarbeiter` | Name, Hash des Tokens, angelegt am, aktiv |
| `bestand` | laufender Arbeitsstand je Mitarbeiter (ein JSON je Person) |
| `abrechnung` | eingereichte Abrechnungen, unveränderlich, mit Zeilen und Summe |
| `beleg` | PDF-Belege je Mitarbeiter; die Datei liegt neben der Datenbank unter `belege/`, die Zeile hält Name, Größe und SHA-256 |

Das Klartext-Token steht **nur** in der Antwort beim Anlegen des Mitarbeiters.
In der Datenbank liegt ausschließlich der SHA-256-Hash.

## Wege

Alle Wege unter `/api` erwarten `Authorization: Bearer <token>`.

**Mitarbeiter** (persönliches Token):
- `GET /api/bestand` – zuletzt gesicherten Arbeitsstand holen
- `PUT /api/bestand` – Arbeitsstand sichern
- `POST /api/abrechnungen` – Abrechnung einreichen (Summe wird gegen die Zeilen geprüft)
- `GET /api/abrechnungen` – eigene Abrechnungen
- `POST /api/belege` – PDF ablegen (roher Body, `Content-Type: application/pdf`, Name im Kopf `X-Dateiname`)
- `GET /api/belege` – eigene Belege
- `GET /api/belege/:id` – einen Beleg herunterladen

**Verwaltung** (`ADMIN_TOKEN`):
- `POST /api/verwaltung/mitarbeiter` `{"name":"…"}` – anlegen, gibt das Token zurück
- `GET /api/verwaltung/mitarbeiter` – Liste
- `GET /api/verwaltung/abrechnungen` – alle Abrechnungen
- `POST /api/verwaltung/belege/:mitarbeiterId` – PDF für eine beliebige Person ablegen
- `GET /api/verwaltung/belege/:mitarbeiterId` – deren Belege

Dieselbe Datei zweimal abzulegen erzeugt keine Dublette: der Server erkennt sie
am SHA-256 und meldet den vorhandenen Beleg zurück.

`GET /api/status` ist offen, für die Überwachung.

## Betrieb

```bash
cp .env.example .env
# ADMIN_TOKEN erzeugen und in .env eintragen:
openssl rand -hex 32
docker compose up -d --build
```

Der Container lauscht nur auf `127.0.0.1:8099`. Davor gehört der Reverse Proxy
mit TLS, zum Beispiel als eigener Name `reise-api.bluedrm.com`, der auf diesen
Port weiterleitet. `CORS_ORIGINS` muss genau die Adresse des Frontends
enthalten, sonst weist der Server die Anfragen des Browsers ab.

Die Datenbank liegt im Volume `reise-daten` unter `/data/reise.sqlite`.
Sicherung:

```bash
docker compose exec reise-api sh -c 'sqlite3 /data/reise.sqlite ".backup /data/sicherung.sqlite"'
```

## Mitarbeiter anlegen

```bash
curl -X POST https://reise-api.bluedrm.com/api/verwaltung/mitarbeiter \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H 'Content-Type: application/json' \
  --data '{"name":"Vorname Nachname"}'
```

Das zurückgegebene Token geht an die betreffende Person; sie trägt es in der
App einmal unter „Mit Server verbinden" ein. Es steht danach in ihrem Browser
und wird bei jeder Anfrage mitgeschickt. Geht es verloren, wird ein neuer
Mitarbeiter angelegt – ein Token lässt sich nicht wiederherstellen.

## Frontend anbinden

In `.env.local` des Frontends:

```
VITE_API_BASE_URL=https://reise-api.bluedrm.com
```

Beim Bau über GitHub Actions gehört derselbe Wert als Repository-Variable
hinterlegt und im Workflow gesetzt — das Repo ist öffentlich, deshalb darf dort
nur die Adresse stehen, niemals ein Token.

## Ein PDF bei einer Person ablegen

```bash
ADMIN_TOKEN=... node server/scripts/beleg-ablegen.mjs \
  --server https://reise-api.bluedrm.com \
  --name "Silvia Hassler" \
  --datei ~/Downloads/sh_reisekosten.pdf \
  --bemerkung "Abrechnung 2025, gedruckt 15.4.2026"
```

Gibt es die Person noch nicht, legt `--anlegen` sie an und gibt ihr Token
einmalig aus.
