// src/reise/exporter.js
// Export der Abrechnung als CSV und Sicherung/Wiederherstellung des ganzen Bestands als JSON.

function download(filename, mime, text) {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Der Browser braucht den Link noch einen Moment, erst danach freigeben.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function slug(s) {
  return String(s || "unbekannt")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();
}

function heute() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Excel in deutscher Einstellung erwartet Strichpunkt und Dezimalkomma.
function csvZelle(v) {
  if (typeof v === "number") return String(v.toFixed(2)).replace(".", ",");
  const s = String(v ?? "");
  return /[";\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

export function exportCsv(rows, userName) {
  const kopf = [
    "Mitarbeiter",
    "Land",
    "Beginn",
    "Ende",
    "Zweck",
    "Diaeten EUR",
    "Naechtigungspauschale EUR",
    "Naechtigung Rechnung EUR",
    "Differenz EUR",
    "Summe EUR",
  ];

  const zeilen = rows.map((r) =>
    [
      userName || "",
      r.label,
      String(r.start).replace("T", " "),
      String(r.end).replace("T", " "),
      r.purpose,
      r.perDiem,
      r.nightTotal,
      r.lodg,
      r.diff || 0,
      r.sum,
    ].map(csvZelle).join(";")
  );

  const summe = rows.reduce((a, r) => a + r.sum, 0);
  const fuss = ["", "", "", "", "Gesamt", "", "", "", "", csvZelle(Math.round(summe * 100) / 100)].join(";");

  // BOM, sonst zerlegt Excel die Umlaute.
  const csv = "\uFEFF" + [kopf.join(";"), ...zeilen, fuss].join("\r\n") + "\r\n";
  download(`reisekosten_${slug(userName)}_${heute()}.csv`, "text/csv", csv);
}

export function exportJson(state) {
  const inhalt = JSON.stringify({ exportedAtISO: new Date().toISOString(), state }, null, 2);
  download(`reise_sicherung_${heute()}.json`, "application/json", inhalt);
}

// Liest eine Sicherung ein und gibt den enthaltenen Zustand zurueck.
// Wirft, wenn die Datei nicht passt - der Aufrufer entscheidet, was dann geschieht.
export function parseBackup(text) {
  const parsed = JSON.parse(text);
  const state = parsed && parsed.state ? parsed.state : parsed;
  if (!state || !Array.isArray(state.users) || !Array.isArray(state.trips)) {
    throw new Error("Die Datei enthaelt keinen Reise-Bestand.");
  }
  return state;
}
