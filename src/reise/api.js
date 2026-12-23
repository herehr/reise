// src/reise/api.js
// Verbindung zum Reise-Server. Ohne Token laeuft die App weiter wie bisher,
// rein im Browser - der Server ist eine Zugabe, keine Voraussetzung.

const TOKEN_KEY = "travel_api_token_v1";

// Zur Bauzeit gesetzt (VITE_API_BASE_URL). Leer = kein Server eingerichtet.
const BASE = (import.meta.env?.VITE_API_BASE_URL || "").replace(/\/$/, "");

export function serverEingerichtet() {
  return Boolean(BASE);
}

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function setToken(token) {
  const t = String(token || "").trim();
  if (t) localStorage.setItem(TOKEN_KEY, t);
  else localStorage.removeItem(TOKEN_KEY);
}

export function angemeldet() {
  return serverEingerichtet() && Boolean(getToken());
}

async function anfrage(weg, { method = "GET", body } = {}) {
  if (!BASE) throw new Error("Kein Server eingerichtet.");
  const token = getToken();
  if (!token) throw new Error("Kein Token hinterlegt.");

  const res = await fetch(`${BASE}${weg}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  let daten = null;
  try {
    daten = await res.json();
  } catch {
    // Antwort ohne JSON - bleibt null.
  }

  if (!res.ok) {
    throw new Error(daten?.fehler || `Server antwortete mit ${res.status}.`);
  }
  return daten;
}

// Den ganzen Bestand auf dem Server ablegen.
export function bestandSichern(state) {
  return anfrage("/api/bestand", { method: "PUT", body: { inhalt: state } });
}

// Den zuletzt gesicherten Bestand holen. Gibt null, wenn dort noch nichts liegt.
export async function bestandHolen() {
  const antwort = await anfrage("/api/bestand");
  return antwort?.inhalt || null;
}

// Eine fertige Abrechnung einreichen. Sie bleibt dort unveraenderlich liegen.
export function abrechnungEinreichen(rows) {
  const summe = Math.round(rows.reduce((a, r) => a + r.sum, 0) * 100) / 100;
  const von = rows.map((r) => r.start).sort()[0] || null;
  const bis = rows.map((r) => r.end).sort().slice(-1)[0] || null;
  return anfrage("/api/abrechnungen", { method: "POST", body: { zeilen: rows, summe, von, bis } });
}

export function abrechnungenHolen() {
  return anfrage("/api/abrechnungen");
}
