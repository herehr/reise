"use strict";

const express = require("express");
const crypto = require("node:crypto");
const store = require("./db");

const PORT = Number(process.env.PORT || 8080);
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || "";
const CORS_ORIGINS = (process.env.CORS_ORIGINS || "https://reise.bluedrm.com")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

if (!ADMIN_TOKEN || ADMIN_TOKEN.length < 32) {
  console.error("ADMIN_TOKEN fehlt oder ist zu kurz (mindestens 32 Zeichen). Start abgebrochen.");
  process.exit(1);
}

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
// Die Abrechnungen sind klein; ein enges Limit haelt Unsinn draussen.
app.use(express.json({ limit: "256kb" }));
// Belege kommen als rohes PDF, nicht als Formular - das spart eine Abhaengigkeit.
app.use(express.raw({ type: "application/pdf", limit: "20mb" }));

// ---------- CORS: nur die eigene Seite ----------
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && CORS_ORIGINS.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS");
    res.setHeader("Access-Control-Max-Age", "600");
  }
  if (req.method === "OPTIONS") return res.sendStatus(origin && CORS_ORIGINS.includes(origin) ? 204 : 403);
  next();
});

// ---------- Anmeldung ueber Token im Authorization-Kopf ----------
function tokenAusAnfrage(req) {
  const kopf = req.headers.authorization || "";
  const treffer = /^Bearer\s+(.+)$/i.exec(kopf);
  return treffer ? treffer[1].trim() : "";
}

function gleich(a, b) {
  const pa = Buffer.from(String(a));
  const pb = Buffer.from(String(b));
  if (pa.length !== pb.length) return false;
  return crypto.timingSafeEqual(pa, pb);
}

function alsMitarbeiter(req, res, next) {
  const token = tokenAusAnfrage(req);
  const ma = store.mitarbeiterZuToken(token);
  if (!ma || !ma.aktiv) return res.status(401).json({ fehler: "Token unbekannt oder gesperrt." });
  req.mitarbeiter = ma;
  next();
}

function alsVerwaltung(req, res, next) {
  if (!gleich(tokenAusAnfrage(req), ADMIN_TOKEN)) {
    return res.status(401).json({ fehler: "Verwaltungs-Token noetig." });
  }
  next();
}

// ---------- Pruefungen ----------
function istZahl(x) {
  return typeof x === "number" && Number.isFinite(x);
}

function zeilenPruefen(zeilen) {
  if (!Array.isArray(zeilen) || zeilen.length === 0) return "Keine Reisen uebergeben.";
  if (zeilen.length > 500) return "Zu viele Reisen in einer Abrechnung.";
  for (const z of zeilen) {
    if (!z || typeof z !== "object") return "Eine Zeile ist keine Reise.";
    if (typeof z.label !== "string" || z.label.length > 100) return "Land fehlt oder ist zu lang.";
    if (typeof z.start !== "string" || typeof z.end !== "string") return "Zeitraum fehlt.";
    if (typeof z.purpose !== "string" || z.purpose.length > 500) return "Zweck fehlt oder ist zu lang.";
    for (const feld of ["perDiem", "nightTotal", "lodg", "sum"]) {
      if (!istZahl(z[feld])) return `Betrag ${feld} fehlt oder ist keine Zahl.`;
    }
  }
  return null;
}

// ---------- Zustand des Browsers sichern ----------
app.get("/api/bestand", alsMitarbeiter, (req, res) => {
  const row = store.bestandLesen(req.mitarbeiter.id);
  if (!row) return res.json({ inhalt: null, geaendert_am: null });
  res.json({ inhalt: JSON.parse(row.inhalt), geaendert_am: row.geaendert_am });
});

app.put("/api/bestand", alsMitarbeiter, (req, res) => {
  const inhalt = req.body?.inhalt;
  if (!inhalt || !Array.isArray(inhalt.users) || !Array.isArray(inhalt.trips)) {
    return res.status(400).json({ fehler: "Das ist kein Reise-Bestand." });
  }
  const geaendert_am = store.bestandSchreiben(req.mitarbeiter.id, inhalt);
  res.json({ ok: true, geaendert_am });
});

// ---------- Abrechnungen ----------
app.post("/api/abrechnungen", alsMitarbeiter, (req, res) => {
  const { zeilen, summe, von, bis } = req.body || {};
  const fehler = zeilenPruefen(zeilen);
  if (fehler) return res.status(400).json({ fehler });
  if (!istZahl(summe)) return res.status(400).json({ fehler: "Summe fehlt." });

  const gerechnet = Math.round(zeilen.reduce((a, z) => a + z.sum, 0) * 100) / 100;
  if (Math.abs(gerechnet - summe) > 0.01) {
    return res.status(400).json({ fehler: `Summe passt nicht zu den Zeilen (${gerechnet} statt ${summe}).` });
  }

  const angelegt = store.abrechnungAnlegen(req.mitarbeiter.id, { zeilen, summe, von, bis });
  res.status(201).json({ ok: true, ...angelegt });
});

app.get("/api/abrechnungen", alsMitarbeiter, (req, res) => {
  res.json({ mitarbeiter: req.mitarbeiter.name, abrechnungen: store.abrechnungenLesen(req.mitarbeiter.id) });
});

// ---------- Belege (PDF) ----------
function dateinamePruefen(roh) {
  const name = String(roh || "").trim();
  if (!name) return "beleg.pdf";
  // Nur der nackte Name, keine Pfade.
  const nackt = name.split(/[\\/]/).pop().slice(0, 150);
  return /\.pdf$/i.test(nackt) ? nackt : `${nackt}.pdf`;
}

function istPdf(buf) {
  return Buffer.isBuffer(buf) && buf.length > 4 && buf.subarray(0, 5).toString("latin1") === "%PDF-";
}

app.post("/api/belege", alsMitarbeiter, (req, res) => {
  if (!istPdf(req.body)) return res.status(400).json({ fehler: "Kein PDF empfangen." });
  const abgelegt = store.belegAblegen(req.mitarbeiter.id, {
    dateiname: dateinamePruefen(req.headers["x-dateiname"]),
    inhalt: req.body,
    bemerkung: typeof req.headers["x-bemerkung"] === "string" ? req.headers["x-bemerkung"].slice(0, 300) : null,
    abrechnungId: typeof req.headers["x-abrechnung"] === "string" ? req.headers["x-abrechnung"] : null,
  });
  res.status(abgelegt.schon_vorhanden ? 200 : 201).json({ ok: true, ...abgelegt });
});

app.get("/api/belege", alsMitarbeiter, (req, res) => {
  res.json({ mitarbeiter: req.mitarbeiter.name, belege: store.belegeLesen(req.mitarbeiter.id) });
});

app.get("/api/belege/:id", alsMitarbeiter, (req, res) => {
  const beleg = store.belegDatei(req.params.id, req.mitarbeiter.id);
  if (!beleg) return res.status(404).json({ fehler: "Beleg nicht gefunden." });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${beleg.dateiname.replace(/"/g, "")}"`);
  res.send(beleg.inhalt);
});

// ---------- Verwaltung ----------
app.post("/api/verwaltung/mitarbeiter", alsVerwaltung, (req, res) => {
  const name = String(req.body?.name || "").trim();
  if (!name || name.length > 100) return res.status(400).json({ fehler: "Name fehlt." });
  const neu = store.mitarbeiterAnlegen(name);
  // Das Token steht nur in dieser einen Antwort.
  res.status(201).json(neu);
});

app.get("/api/verwaltung/mitarbeiter", alsVerwaltung, (req, res) => {
  res.json({ mitarbeiter: store.mitarbeiterListe() });
});

app.post("/api/verwaltung/belege/:mitarbeiterId", alsVerwaltung, (req, res) => {
  if (!istPdf(req.body)) return res.status(400).json({ fehler: "Kein PDF empfangen." });
  const liste = store.mitarbeiterListe().find((m) => m.id === req.params.mitarbeiterId);
  if (!liste) return res.status(404).json({ fehler: "Mitarbeiter nicht gefunden." });
  const abgelegt = store.belegAblegen(req.params.mitarbeiterId, {
    dateiname: dateinamePruefen(req.headers["x-dateiname"]),
    inhalt: req.body,
    bemerkung: typeof req.headers["x-bemerkung"] === "string" ? req.headers["x-bemerkung"].slice(0, 300) : null,
    abrechnungId: null,
  });
  res.status(abgelegt.schon_vorhanden ? 200 : 201).json({ ok: true, mitarbeiter: liste.name, ...abgelegt });
});

app.get("/api/verwaltung/belege/:mitarbeiterId", alsVerwaltung, (req, res) => {
  res.json({ belege: store.belegeLesen(req.params.mitarbeiterId) });
});

app.get("/api/verwaltung/abrechnungen", alsVerwaltung, (req, res) => {
  res.json({ abrechnungen: store.abrechnungenAlle() });
});

// ---------- Betrieb ----------
app.get("/api/status", (req, res) => res.json({ ok: true, zeit: new Date().toISOString() }));

app.use((req, res) => res.status(404).json({ fehler: "Unbekannter Weg." }));

app.use((err, req, res, _next) => {
  // Fehlertexte nie an den Browser durchreichen.
  console.error("Fehler:", err?.message || err);
  res.status(500).json({ fehler: "Interner Fehler." });
});

app.listen(PORT, () => {
  console.log(`Reise-Server lauscht auf Port ${PORT}, Datenbank ${store.DB_FILE}`);
  console.log(`Erlaubte Herkunft: ${CORS_ORIGINS.join(", ")}`);
});
