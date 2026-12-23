"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const Database = require("better-sqlite3");

const DB_FILE = process.env.DB_FILE || path.join(__dirname, "..", "reise.sqlite");

fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });

const db = new Database(DB_FILE);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS mitarbeiter (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    token_hash  TEXT NOT NULL UNIQUE,
    angelegt_am TEXT NOT NULL,
    aktiv       INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS bestand (
    mitarbeiter_id TEXT PRIMARY KEY REFERENCES mitarbeiter(id) ON DELETE CASCADE,
    inhalt         TEXT NOT NULL,
    geaendert_am   TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS abrechnung (
    id             TEXT PRIMARY KEY,
    mitarbeiter_id TEXT NOT NULL REFERENCES mitarbeiter(id) ON DELETE CASCADE,
    eingereicht_am TEXT NOT NULL,
    zeitraum_von   TEXT,
    zeitraum_bis   TEXT,
    summe          REAL NOT NULL,
    anzahl_reisen  INTEGER NOT NULL,
    zeilen         TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS abrechnung_nach_person
    ON abrechnung (mitarbeiter_id, eingereicht_am DESC);

  CREATE TABLE IF NOT EXISTS beleg (
    id             TEXT PRIMARY KEY,
    mitarbeiter_id TEXT NOT NULL REFERENCES mitarbeiter(id) ON DELETE CASCADE,
    abrechnung_id  TEXT REFERENCES abrechnung(id) ON DELETE SET NULL,
    dateiname      TEXT NOT NULL,
    groesse        INTEGER NOT NULL,
    sha256         TEXT NOT NULL,
    hochgeladen_am TEXT NOT NULL,
    bemerkung      TEXT
  );

  CREATE INDEX IF NOT EXISTS beleg_nach_person
    ON beleg (mitarbeiter_id, hochgeladen_am DESC);
`);

const BELEG_DIR = path.join(path.dirname(DB_FILE), "belege");
fs.mkdirSync(BELEG_DIR, { recursive: true });

// Das Token selbst wird nie gespeichert, nur sein Hash.
function hashToken(token) {
  return crypto.createHash("sha256").update(String(token), "utf8").digest("hex");
}

function neuesToken() {
  return crypto.randomBytes(32).toString("hex");
}

function uid(prefix) {
  return `${prefix}_${crypto.randomBytes(8).toString("hex")}`;
}

function mitarbeiterAnlegen(name) {
  const token = neuesToken();
  const id = uid("ma");
  db.prepare(
    "INSERT INTO mitarbeiter (id, name, token_hash, angelegt_am, aktiv) VALUES (?, ?, ?, ?, 1)"
  ).run(id, name, hashToken(token), new Date().toISOString());
  // Das Klartext-Token gibt es genau hier einmal, danach nie wieder.
  return { id, name, token };
}

function mitarbeiterZuToken(token) {
  if (!token) return null;
  return (
    db
      .prepare("SELECT id, name, aktiv FROM mitarbeiter WHERE token_hash = ?")
      .get(hashToken(token)) || null
  );
}

function mitarbeiterListe() {
  return db
    .prepare("SELECT id, name, angelegt_am, aktiv FROM mitarbeiter ORDER BY name")
    .all();
}

function bestandLesen(mitarbeiterId) {
  return db.prepare("SELECT inhalt, geaendert_am FROM bestand WHERE mitarbeiter_id = ?").get(mitarbeiterId) || null;
}

function bestandSchreiben(mitarbeiterId, inhalt) {
  const jetzt = new Date().toISOString();
  db.prepare(
    `INSERT INTO bestand (mitarbeiter_id, inhalt, geaendert_am) VALUES (?, ?, ?)
     ON CONFLICT(mitarbeiter_id) DO UPDATE SET inhalt = excluded.inhalt, geaendert_am = excluded.geaendert_am`
  ).run(mitarbeiterId, JSON.stringify(inhalt), jetzt);
  return jetzt;
}

function abrechnungAnlegen(mitarbeiterId, { zeilen, summe, von, bis }) {
  const id = uid("abr");
  const jetzt = new Date().toISOString();
  db.prepare(
    `INSERT INTO abrechnung
       (id, mitarbeiter_id, eingereicht_am, zeitraum_von, zeitraum_bis, summe, anzahl_reisen, zeilen)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, mitarbeiterId, jetzt, von || null, bis || null, summe, zeilen.length, JSON.stringify(zeilen));
  return { id, eingereicht_am: jetzt };
}

function abrechnungenLesen(mitarbeiterId) {
  const rows = db
    .prepare(
      `SELECT id, eingereicht_am, zeitraum_von, zeitraum_bis, summe, anzahl_reisen, zeilen
         FROM abrechnung WHERE mitarbeiter_id = ? ORDER BY eingereicht_am DESC`
    )
    .all(mitarbeiterId);
  return rows.map((r) => ({ ...r, zeilen: JSON.parse(r.zeilen) }));
}

function abrechnungenAlle() {
  const rows = db
    .prepare(
      `SELECT a.id, a.eingereicht_am, a.zeitraum_von, a.zeitraum_bis, a.summe, a.anzahl_reisen,
              m.name AS mitarbeiter
         FROM abrechnung a JOIN mitarbeiter m ON m.id = a.mitarbeiter_id
        ORDER BY a.eingereicht_am DESC`
    )
    .all();
  return rows;
}

// Belege liegen als Datei neben der Datenbank, nicht in ihr: ein PDF von
// ein paar hundert Kilobyte hat in einer SQLite-Zeile nichts verloren.
function belegAblegen(mitarbeiterId, { dateiname, inhalt, bemerkung, abrechnungId }) {
  const id = uid("beleg");
  const sha256 = crypto.createHash("sha256").update(inhalt).digest("hex");

  // Schon einmal dieselbe Datei bei derselben Person? Dann nicht doppelt ablegen.
  const vorhanden = db
    .prepare("SELECT id, dateiname, hochgeladen_am FROM beleg WHERE mitarbeiter_id = ? AND sha256 = ?")
    .get(mitarbeiterId, sha256);
  if (vorhanden) return { ...vorhanden, schon_vorhanden: true };

  fs.writeFileSync(path.join(BELEG_DIR, `${id}.pdf`), inhalt);
  const jetzt = new Date().toISOString();
  db.prepare(
    `INSERT INTO beleg (id, mitarbeiter_id, abrechnung_id, dateiname, groesse, sha256, hochgeladen_am, bemerkung)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, mitarbeiterId, abrechnungId || null, dateiname, inhalt.length, sha256, jetzt, bemerkung || null);

  return { id, dateiname, groesse: inhalt.length, sha256, hochgeladen_am: jetzt, schon_vorhanden: false };
}

function belegeLesen(mitarbeiterId) {
  return db
    .prepare(
      `SELECT id, abrechnung_id, dateiname, groesse, sha256, hochgeladen_am, bemerkung
         FROM beleg WHERE mitarbeiter_id = ? ORDER BY hochgeladen_am DESC`
    )
    .all(mitarbeiterId);
}

function belegDatei(id, mitarbeiterId) {
  const row = mitarbeiterId
    ? db.prepare("SELECT * FROM beleg WHERE id = ? AND mitarbeiter_id = ?").get(id, mitarbeiterId)
    : db.prepare("SELECT * FROM beleg WHERE id = ?").get(id);
  if (!row) return null;
  const pfad = path.join(BELEG_DIR, `${id}.pdf`);
  if (!fs.existsSync(pfad)) return null;
  return { ...row, inhalt: fs.readFileSync(pfad) };
}

function mitarbeiterNachName(name) {
  return db.prepare("SELECT id, name, aktiv FROM mitarbeiter WHERE name = ?").get(name) || null;
}

module.exports = {
  db,
  DB_FILE,
  BELEG_DIR,
  belegAblegen,
  belegeLesen,
  belegDatei,
  mitarbeiterNachName,
  neuesToken,
  mitarbeiterAnlegen,
  mitarbeiterZuToken,
  mitarbeiterListe,
  bestandLesen,
  bestandSchreiben,
  abrechnungAnlegen,
  abrechnungenLesen,
  abrechnungenAlle,
};
