#!/usr/bin/env node
// Legt ein PDF bei einem Mitarbeiter ab.
//
//   ADMIN_TOKEN=... node server/scripts/beleg-ablegen.mjs \
//     --server https://reise-api.bluedrm.com \
//     --name "Silvia Hassler" \
//     --datei ~/Downloads/sh_reisekosten.pdf \
//     [--bemerkung "Abrechnung 2025"]
//
// Gibt es den Mitarbeiter noch nicht, wird er mit --anlegen angelegt; das
// dabei erzeugte Token wird einmal ausgegeben und nirgends gespeichert.

import { readFile } from "node:fs/promises";
import { basename } from "node:path";

function arg(name, pflicht = true) {
  const i = process.argv.indexOf(`--${name}`);
  const wert = i !== -1 ? process.argv[i + 1] : undefined;
  if (pflicht && !wert) {
    console.error(`Fehlt: --${name}`);
    process.exit(1);
  }
  return wert;
}

const SERVER = (arg("server") || "").replace(/\/$/, "");
const NAME = arg("name");
const DATEI = arg("datei");
const BEMERKUNG = arg("bemerkung", false);
const ANLEGEN = process.argv.includes("--anlegen");
const TOKEN = process.env.ADMIN_TOKEN;

if (!TOKEN) {
  console.error("ADMIN_TOKEN nicht gesetzt.");
  process.exit(1);
}

const kopf = { Authorization: `Bearer ${TOKEN}` };

async function json(weg, init = {}) {
  const res = await fetch(`${SERVER}${weg}`, { ...init, headers: { ...kopf, ...(init.headers || {}) } });
  const daten = await res.json().catch(() => null);
  if (!res.ok) throw new Error(daten?.fehler || `${res.status} bei ${weg}`);
  return daten;
}

const { mitarbeiter } = await json("/api/verwaltung/mitarbeiter");
let person = mitarbeiter.find((m) => m.name === NAME);

if (!person) {
  if (!ANLEGEN) {
    console.error(`"${NAME}" ist nicht angelegt. Vorhanden: ${mitarbeiter.map((m) => m.name).join(", ") || "(niemand)"}`);
    console.error("Mit --anlegen wird die Person neu angelegt.");
    process.exit(2);
  }
  const neu = await json("/api/verwaltung/mitarbeiter", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: NAME }),
  });
  person = neu;
  console.log(`Angelegt: ${neu.name}`);
  console.log(`Token (nur jetzt sichtbar, bitte weitergeben): ${neu.token}`);
}

const inhalt = await readFile(DATEI);
if (inhalt.subarray(0, 5).toString("latin1") !== "%PDF-") {
  console.error("Die Datei ist kein PDF.");
  process.exit(1);
}

const res = await fetch(`${SERVER}/api/verwaltung/belege/${person.id}`, {
  method: "POST",
  headers: {
    ...kopf,
    "Content-Type": "application/pdf",
    "X-Dateiname": basename(DATEI),
    ...(BEMERKUNG ? { "X-Bemerkung": BEMERKUNG } : {}),
  },
  body: inhalt,
});

const daten = await res.json().catch(() => null);
if (!res.ok) {
  console.error(`Fehlgeschlagen: ${daten?.fehler || res.status}`);
  process.exit(1);
}

console.log(
  daten.schon_vorhanden
    ? `Lag schon bei ${NAME}: ${daten.dateiname} (${daten.hochgeladen_am})`
    : `Abgelegt bei ${NAME}: ${daten.dateiname}, ${daten.groesse} Byte, ${daten.id}`
);
