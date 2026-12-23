import "./style.css";

import { loadState, saveState } from "./reise/storage.js";
import { calcTripPerDiem } from "./reise/calc.js";
import { listCountries, listVariants, getDailyRate, getDiffOptional } from "./reise/rates.js";
import { getLodgingRate } from "./reise/rates.js";
import { createDefaultTrip, createDefaultUser } from "./reise/state.js";
import { exportCsv, exportJson, parseBackup } from "./reise/exporter.js";
import * as api from "./reise/api.js";

let state = loadState();
if (!state.users?.length) state.users = [createDefaultUser("User 1")];
if (!state.settings) state.settings = { baseCountry: "AT" };
saveState(state);

// current user selection persisted in localStorage
const UI_KEY = "travel_ui_v1";
function loadUI() {
  try {
    return JSON.parse(localStorage.getItem(UI_KEY) || "{}");
  } catch {
    return {};
  }
}
function saveUI(ui) {
  localStorage.setItem(UI_KEY, JSON.stringify(ui));
}

let ui = loadUI();
let currentUserId =
  ui.currentUserId && state.users.some((u) => u.id === ui.currentUserId)
    ? ui.currentUserId
    : state.users[0].id;

let trip = createDefaultTrip(currentUserId);

function setCurrentUser(userId) {
  currentUserId = userId;
  ui.currentUserId = userId;
  saveUI(ui);
  trip = createDefaultTrip(currentUserId);
  render();
}

function getCurrentUser() {
  return state.users.find((u) => u.id === currentUserId);
}

function toLocalISO(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}

function escapeHtml(s) {
  return String(s || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function splitISO(iso) {
  const [datePart, timePart = "00:00"] = String(iso || "").split("T");
  const [hh = "00", mm = "00"] = timePart.split(":");
  return { date: datePart, hour: hh, minute: mm };
}

function buildISO(date, hour, minute) {
  const hh = String(hour).padStart(2, "0");
  const mm = String(minute).padStart(2, "0");
  return `${date}T${hh}:${mm}`;
}

// Naechtigung einer Reise: Pauschale ODER Rechnung, nie beides.
// § 26 Z 4 lit c EStG - die Pauschale gilt nur, wenn keine hoeheren Kosten
// nachgewiesen werden. Reisen aus der Zeit davor haben die Felder noch nicht,
// deshalb wird der Modus aus dem Rechnungsbetrag abgeleitet.
function lodgingOf(t, autoNights, nightRate) {
  const rechnung = Number(t.lodgingAmount || 0);
  const modus = t.lodgingMode || (rechnung > 0 ? "rechnung" : "pauschale");
  const naechte = Number.isFinite(Number(t.nights)) && t.nights !== null ? Number(t.nights) : autoNights;

  if (modus === "keine") return { modus, naechte, pauschale: 0, rechnung: 0, betrag: 0 };
  if (modus === "rechnung") {
    return { modus, naechte, pauschale: 0, rechnung, betrag: round2(rechnung) };
  }
  const pauschale = round2(naechte * (Number(nightRate) || 0));
  return { modus, naechte, pauschale, rechnung: 0, betrag: pauschale };
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function computeTripRow(t) {
  const label = `${t.country}${t.variant ? " – " + t.variant : ""}`;
  const rate = getDailyRate(t.country, t.variant);
  const nightRate = getLodgingRate(t.country, t.variant);

  let perDiem = 0;
  try {
    const result = calcTripPerDiem(t.startISO, t.endISO, rate, nightRate);
    perDiem = result.total;
  } catch {
    perDiem = 0;
  }

  const autoNights = (() => {
    try {
      return calcTripPerDiem(t.startISO, t.endISO, rate, nightRate).nights;
    } catch {
      return 0;
    }
  })();

  const n = lodgingOf(t, autoNights, nightRate);
  const diffVal = t.country === "AT" ? null : getDiffOptional(t.country, t.variant);
  const diff = t.applyDiff && diffVal ? diffVal : 0;

  const sum = round2(perDiem + n.betrag + diff);

  return {
    label,
    start: t.startISO,
    end: t.endISO,
    purpose: t.purpose || "",
    perDiem,
    nightTotal: n.pauschale,
    lodg: n.rechnung,
    nights: n.naechte,
    lodgingMode: n.modus,
    diff,
    sum,
  };
}

function render() {
  const app = document.querySelector("#app");

  const countries = listCountries();
  const variants = trip.country === "AT" ? [] : listVariants(trip.country);

  const dailyRate = getDailyRate(trip.country, trip.variant);
  const nightRate = getLodgingRate(trip.country, trip.variant);
  const diffValue = trip.country === "AT" ? null : getDiffOptional(trip.country, trip.variant);

  let calcResult = null;
  let calcError = null;

  try {
    calcResult = calcTripPerDiem(trip.startISO, trip.endISO, dailyRate, nightRate);
  } catch (e) {
    calcError = e?.message || String(e);
  }

  const totalPerDiem = calcResult ? calcResult.total : 0;
  const autoNights = calcResult ? calcResult.nights : 0;
  const naechtigung = lodgingOf(trip, autoNights, nightRate);
  const lodging = Number(trip.lodgingAmount || 0);
  const diffApplied = trip.applyDiff && diffValue ? diffValue : 0;
  const grandTotal = round2(totalPerDiem + naechtigung.betrag + diffApplied);

  const currentUser = getCurrentUser();
  const userTrips = state.trips.filter((t) => t.userId === currentUserId);

  const okTrips = userTrips.filter((t) => t.isOk);
  const okRows = okTrips.map(computeTripRow);
  const okTotal = Math.round(okRows.reduce((a, r) => a + r.sum, 0) * 100) / 100;

  app.innerHTML = `
    <div class="container">
      <h1>Travel – Diäten</h1>

      <div class="card">
        <h2>Reisender</h2>

        <div class="grid">
          <label>
            User auswählen
            <select id="userSelect">
              ${state.users
                .map(
                  (u) =>
                    `<option value="${u.id}" ${u.id === currentUserId ? "selected" : ""}>${escapeHtml(u.name)}</option>`
                )
                .join("")}
            </select>
          </label>

          <label>
            Name bearbeiten
            <input id="userName" type="text" value="${escapeHtml(currentUser?.name || "")}" />
          </label>

          <div class="actions">
            <button id="addUser" ${state.users.length >= 5 ? "disabled" : ""}>+ User hinzufügen</button>
          </div>

          <p class="muted full">Max. 5 User – gespeichert im Browser (LocalStorage).</p>
        </div>
      </div>

      <div class="card">
        <h2>Reise</h2>

        <div class="grid">
          <label>
            Start (Datum)
            <input id="startDate" type="date" value="${splitISO(trip.startISO).date}" />
          </label>
          <label>
            Start (Zeit)
            <input id="startTime" type="time" value="${splitISO(trip.startISO).hour}:${splitISO(trip.startISO).minute}" />
          </label>

          <label>
            Ende (Datum)
            <input id="endDate" type="date" value="${splitISO(trip.endISO).date}" />
          </label>
          <label>
            Ende (Zeit)
            <input id="endTime" type="time" value="${splitISO(trip.endISO).hour}:${splitISO(trip.endISO).minute}" />
          </label>

          <div class="quick full">
            <button type="button" id="startNow">Start: jetzt</button>
            <button type="button" id="endNow">Ende: jetzt</button>
            <button type="button" id="endPlus1h">Ende: +1h</button>
            <button type="button" id="endPlus8h">Ende: +8h</button>
          </div>

          <label>
            Zielland
            <select id="country">
              ${countries
                .map(
                  (c) =>
                    `<option value="${c.code}" ${c.code === trip.country ? "selected" : ""}>${escapeHtml(c.label)}</option>`
                )
                .join("")}
            </select>
          </label>

          <label>
            Sonderort
            <select id="variant" ${variants.length ? "" : "disabled"}>
              <option value="">(kein)</option>
              ${variants
                .map(
                  (v) =>
                    `<option value="${escapeHtml(v)}" ${v === (trip.variant || "") ? "selected" : ""}>${escapeHtml(
                      v
                    )}</option>`
                )
                .join("")}
            </select>
          </label>

          <label class="full">
            Zweck der Reise
            <input id="purpose" type="text" placeholder="z.B. Kundentermin, Workshop..." value="${escapeHtml(
              trip.purpose || ""
            )}" />
          </label>

          <label>
            Nächtigung
            <select id="lodgingMode">
              <option value="pauschale" ${naechtigung.modus === "pauschale" ? "selected" : ""}>Pauschale (${nightRate} € je Nacht)</option>
              <option value="rechnung" ${naechtigung.modus === "rechnung" ? "selected" : ""}>Rechnung (Beleg)</option>
              <option value="keine" ${naechtigung.modus === "keine" ? "selected" : ""}>keine Nächtigung</option>
            </select>
            <span class="muted" style="display:block;font-size:11px;">Entweder Pauschale oder Beleg – beides zugleich ist nicht zulässig.</span>
          </label>

          <label>
            Nächte
            <input id="nights" type="number" step="1" min="0" value="${naechtigung.naechte}" ${
              naechtigung.modus === "pauschale" ? "" : "disabled"
            } />
            <span class="muted" style="display:block;font-size:11px;">Vorschlag aus den Zeiten: ${autoNights}. Zahl überschreiben, wenn nicht genächtigt wurde.</span>
          </label>

          <label>
            Nächtigung (Rechnung, €)
            <input id="lodgingAmount" type="number" step="0.01" min="0" value="${lodging}" ${
              naechtigung.modus === "rechnung" ? "" : "disabled"
            } />
            <span class="muted" style="display:block;font-size:11px;">Bitte nach Änderung speichern, damit der Betrag im PDF erscheint.</span>
          </label>

          <label class="checkbox">
            <input id="applyDiff" type="checkbox" ${trip.applyDiff ? "checked" : ""} ${diffValue ? "" : "disabled"} />
            Differenz-Aufwendungen ansetzen ${diffValue ? `( +${diffValue} € )` : "(n/a)"}
          </label>
        </div>

          <div class="info">
            <div><b>User:</b> ${escapeHtml(currentUser?.name || "")}</div>
            <div><b>Tagessatz:</b> ${dailyRate} €</div>
            <div><b>Tagesgeld:</b> ${totalPerDiem.toFixed(2)} €</div>
            <div><b>Nächtigung:</b> ${naechtigung.betrag.toFixed(2)} € ${
              naechtigung.modus === "pauschale"
                ? `(${naechtigung.naechte} Nächte × ${nightRate} € Pauschale)`
                : naechtigung.modus === "rechnung"
                ? "(laut Beleg)"
                : "(keine)"
            }</div>
            <div><b>Differenz:</b> ${(diffApplied || 0).toFixed(2)} €</div>
            <div class="total"><b>Summe:</b> ${grandTotal.toFixed(2)} €</div>
          </div>

        ${
          calcError
            ? `<p class="error">⚠️ ${escapeHtml(calcError)}</p>`
            : `<details>
                <summary>Details (Chunks)</summary>
                <pre>${escapeHtml(JSON.stringify(calcResult, null, 2))}</pre>
              </details>`
        }

        <div class="actions">
          <button id="saveTrip" ${calcError ? "disabled" : ""}>Reise speichern</button>
        </div>
      </div>

      <div class="card">
        <h2>Gespeicherte Reisen – ${escapeHtml(currentUser?.name || "")}</h2>
        ${
          userTrips.length
            ? `<ul class="list">
                ${userTrips
                  .slice()
                  .reverse()
                  .map((t) => {
                    const r = computeTripRow(t);

                    return `<li>
                      <div class="row">
                        <div>
                          <div class="line1">
                            <label class="ok">
                              <input type="checkbox" data-ok="${t.id}" ${t.isOk ? "checked" : ""} />
                              <b>${escapeHtml(r.label)}</b>
                            </label>
                            <span class="muted">· ${escapeHtml(t.startISO)} → ${escapeHtml(t.endISO)}</span>
                          </div>

                          <div class="muted">${escapeHtml(t.purpose || "")}</div>
                          <div class="muted">Diäten: ${r.perDiem.toFixed(2)} €</div>
                          <div class="muted">Nächtigung: ${(r.nightTotal + r.lodg).toFixed(2)} € ${
                            r.lodgingMode === "pauschale"
                              ? `(${r.nights} × Pauschale)`
                              : r.lodgingMode === "rechnung"
                              ? "(Beleg)"
                              : "(keine)"
                          }</div>
                          <div class="muted">Differenz: ${(r.diff || 0).toFixed(2)} €</div>
                          <div><b>Summe:</b> ${r.sum.toFixed(2)} €</div>
                        </div>

                        <div class="right">
                          <button class="danger" type="button" data-del="${t.id}">Löschen</button>
                        </div>
                      </div>
                    </li>`;
                  })
                  .join("")}
              </ul>`
            : `<p class="muted">Noch keine Reisen für diesen User gespeichert.</p>`
        }
      </div>

      <div class="card">
        <h2>Endabrechnung – nur OK</h2>

        <div class="actions">
          <button id="exportPdf" ${okRows.length ? "" : "disabled"}>PDF exportieren</button>
          <button id="exportCsv" ${okRows.length ? "" : "disabled"}>CSV exportieren</button>
          <button id="exportJson" type="button">Sicherung speichern</button>
          <button id="importJson" type="button">Sicherung laden</button>
          <input id="importFile" type="file" accept="application/json,.json" style="display:none" />
          ${
            api.serverEingerichtet()
              ? api.angemeldet()
                ? `<button id="sendServer" ${okRows.length ? "" : "disabled"}>An Server senden</button>
                   <button id="syncServer" type="button">Bestand sichern (Server)</button>
                   <button id="logoutServer" type="button">Token entfernen</button>`
                : `<button id="loginServer" type="button">Mit Server verbinden</button>`
              : ""
          }
        </div>

        ${
          okRows.length
            ? `<div class="tableWrap">
                <table class="table">
                  <thead>
                    <tr>
                      <th>Land</th>
                      <th>Start</th>
                      <th>Ende</th>
                      <th>Zweck</th>
                      <th class="num">Diäten (€)</th>
                      <th class="num">Nächtigung (€)</th>
                      <th class="num">Diff (€)</th>
                      <th class="num">Summe (€)</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${okRows
                      .map(
                        (r) => `<tr>
                          <td>${escapeHtml(r.label)}</td>
                          <td>${escapeHtml(r.start)}</td>
                          <td>${escapeHtml(r.end)}</td>
                          <td>${escapeHtml(r.purpose)}</td>
                          <td class="num">${r.perDiem.toFixed(2)}</td>
                          <td class="num">${(r.nightTotal + r.lodg).toFixed(2)}</td>
                          <td class="num">${(r.diff || 0).toFixed(2)}</td>
                          <td class="num"><b>${r.sum.toFixed(2)}</b></td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colspan="7" class="num"><b>Gesamt</b></td>
                      <td class="num"><b>${okTotal.toFixed(2)}</b></td>
                    </tr>
                  </tfoot>
                </table>
              </div>`
            : `<p class="muted">Markiere Reisen als OK, dann erscheinen sie hier.</p>`
        }
      </div>
    </div>
  `;

  // ---------- helpers ----------
  const onValue = (selector, fn, { renderOnBlur = true } = {}) => {
    const el = app.querySelector(selector);
    if (!el) return;

    el.addEventListener("input", (e) => {
      fn(e.target);
      saveState(state);
    });

    if (renderOnBlur) {
      el.addEventListener("blur", () => render());
    }
  };

  const onChange = (selector, fn) => {
    const el = app.querySelector(selector);
    if (!el) return;

    el.addEventListener("change", (e) => {
      fn(e.target);
      saveState(state);
      render();
    });
  };

  // ---------- User events ----------
  onChange("#userSelect", (el) => setCurrentUser(el.value));

  onValue("#userName", (el) => {
    const u = getCurrentUser();
    if (!u) return;
    u.name = el.value;
  });

  app.querySelector("#addUser")?.addEventListener("click", () => {
    if (state.users.length >= 5) return;
    const newUser = createDefaultUser(`User ${state.users.length + 1}`);
    state.users.push(newUser);
    saveState(state);
    setCurrentUser(newUser.id);
  });

  // ---------- Trip events ----------
  onChange("#startDate", (el) => {
    const { hour, minute } = splitISO(trip.startISO);
    trip.startISO = buildISO(el.value, hour, minute);
  });
  onChange("#startTime", (el) => {
    const { date } = splitISO(trip.startISO);
    const [hour, minute] = el.value.split(":");
    trip.startISO = buildISO(date, hour, minute);
  });
  onChange("#endDate", (el) => {
    const { hour, minute } = splitISO(trip.endISO);
    trip.endISO = buildISO(el.value, hour, minute);
  });
  onChange("#endTime", (el) => {
    const { date } = splitISO(trip.endISO);
    const [hour, minute] = el.value.split(":");
    trip.endISO = buildISO(date, hour, minute);
  });

  onChange("#country", (el) => {
    trip.country = el.value;
    trip.variant = null;
    trip.applyDiff = false;
  });

  onChange("#variant", (el) => {
    trip.variant = el.value || null;
    trip.applyDiff = false;
  });

  onValue("#purpose", (el) => {
    trip.purpose = el.value;
  });

  onValue("#lodgingAmount", (el) => {
    trip.lodgingAmount = Number(el.value || 0);
  });

  onChange("#lodgingMode", (el) => {
    trip.lodgingMode = el.value;
    saveState(state);
    render();
  });

  onValue("#nights", (el) => {
    const v = el.value === "" ? null : Math.max(0, Math.round(Number(el.value)));
    trip.nights = Number.isFinite(v) ? v : null;
  });

  onChange("#applyDiff", (el) => {
    trip.applyDiff = el.checked;
  });

  // ---------- Quick time buttons ----------
  const setStart = (d) => {
    trip.startISO = toLocalISO(d);
    saveState(state);
    render();
  };

  const setEnd = (d) => {
    trip.endISO = toLocalISO(d);
    saveState(state);
    render();
  };

  app.querySelector("#startNow")?.addEventListener("click", () => setStart(new Date()));
  app.querySelector("#endNow")?.addEventListener("click", () => setEnd(new Date()));

  app.querySelector("#endPlus1h")?.addEventListener("click", () => {
    const base = new Date(trip.endISO);
    base.setHours(base.getHours() + 1);
    setEnd(base);
  });

  app.querySelector("#endPlus8h")?.addEventListener("click", () => {
    const base = new Date(trip.endISO);
    base.setHours(base.getHours() + 8);
    setEnd(base);
  });

  // ---------- Save trip ----------
  app.querySelector("#saveTrip")?.addEventListener("click", () => {
    state.trips.push({ ...trip, userId: currentUserId });
    saveState(state);
    trip = createDefaultTrip(currentUserId);
    render();
  });

  // ---------- Delete trip ----------
  app.querySelectorAll("[data-del]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-del");
      state.trips = state.trips.filter((t) => t.id !== id);
      saveState(state);
      render();
    });
  });

  // ---------- OK checkbox ----------
  app.querySelectorAll("[data-ok]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const id = cb.getAttribute("data-ok");
      const t = state.trips.find((x) => x.id === id);
      if (!t) return;
      t.isOk = cb.checked;
      saveState(state);
      render();
    });
  });

  // ---------- CSV und Sicherung ----------
  app.querySelector("#exportCsv")?.addEventListener("click", () => {
    exportCsv(okRows, getCurrentUser()?.name || "");
  });

  app.querySelector("#exportJson")?.addEventListener("click", () => {
    exportJson(state);
  });

  app.querySelector("#importJson")?.addEventListener("click", () => {
    app.querySelector("#importFile")?.click();
  });

  app.querySelector("#importFile")?.addEventListener("change", async (e) => {
    const datei = e.target.files?.[0];
    if (!datei) return;
    try {
      const geladen = parseBackup(await datei.text());
      const anzahl = geladen.trips.length;
      const ok = window.confirm(
        `Sicherung vom ${datei.name}: ${geladen.users.length} Mitarbeiter, ${anzahl} Reisen.\n\n` +
          "Der aktuelle Bestand wird dabei ersetzt. Fortfahren?"
      );
      if (!ok) return;
      state = geladen;
      if (!state.settings) state.settings = { baseCountry: "AT" };
      saveState(state);
      currentUserId = state.users[0].id;
      ui.currentUserId = currentUserId;
      saveUI(ui);
      trip = createDefaultTrip(currentUserId);
      render();
    } catch (err) {
      window.alert("Die Datei konnte nicht gelesen werden: " + (err?.message || err));
    } finally {
      e.target.value = "";
    }
  });

  // ---------- Server ----------
  app.querySelector("#loginServer")?.addEventListener("click", async () => {
    const eingabe = window.prompt("Dein persoenliches Token (vom Buero):", "");
    if (eingabe === null) return;
    api.setToken(eingabe);
    if (!api.getToken()) return;
    try {
      const vom_server = await api.bestandHolen();
      if (vom_server && window.confirm("Auf dem Server liegt ein Bestand. Diesen laden und den hiesigen ersetzen?")) {
        state = vom_server;
        if (!state.settings) state.settings = { baseCountry: "AT" };
        saveState(state);
        currentUserId = state.users[0].id;
        ui.currentUserId = currentUserId;
        saveUI(ui);
        trip = createDefaultTrip(currentUserId);
      }
      render();
    } catch (err) {
      api.setToken("");
      window.alert("Verbindung fehlgeschlagen: " + (err?.message || err));
      render();
    }
  });

  app.querySelector("#logoutServer")?.addEventListener("click", () => {
    if (!window.confirm("Token aus diesem Browser entfernen? Die Daten hier bleiben erhalten.")) return;
    api.setToken("");
    render();
  });

  app.querySelector("#syncServer")?.addEventListener("click", async (e) => {
    const knopf = e.currentTarget;
    knopf.disabled = true;
    try {
      await api.bestandSichern(state);
      window.alert("Bestand auf dem Server gesichert.");
    } catch (err) {
      window.alert("Sichern fehlgeschlagen: " + (err?.message || err));
    } finally {
      knopf.disabled = false;
    }
  });

  app.querySelector("#sendServer")?.addEventListener("click", async (e) => {
    const knopf = e.currentTarget;
    if (!window.confirm(`${okRows.length} Reisen als Abrechnung einreichen? Danach liegt sie fest beim Buero.`)) return;
    knopf.disabled = true;
    try {
      const antwort = await api.abrechnungEinreichen(okRows);
      // Der Bestand wandert gleich mit, damit nichts nur lokal haengt.
      try {
        await api.bestandSichern(state);
      } catch {
        // Die Abrechnung ist das Wichtige; eine misslungene Sicherung blockiert sie nicht.
      }
      window.alert(`Abrechnung eingereicht am ${new Date(antwort.eingereicht_am).toLocaleString("de-AT")}.`);
    } catch (err) {
      window.alert("Einreichen fehlgeschlagen: " + (err?.message || err));
    } finally {
      knopf.disabled = false;
    }
  });

  // ---------- PDF export (print) ----------
  app.querySelector("#exportPdf")?.addEventListener("click", () => {

    // Ensure the latest lodgingAmount is reflected in the PDF by updating the trip in state.trips if it exists
    const idx = state.trips.findIndex((t) => t.id === trip.id);
    if (idx !== -1) {
      state.trips[idx] = { ...trip };
      saveState(state);
    }

    const title = "Reisekostenabrechnung";
    const name = escapeHtml(getCurrentUser()?.name || "");
    const today = new Date().toLocaleDateString("de-AT");

    const rowsHtml = okRows
      .map(
        (r) => {
          const formatDT = (iso) => escapeHtml(iso.replace("T", "  "));
          return `<tr>
            <td>${escapeHtml(r.label)}</td>
            <td>${formatDT(r.start)}</td>
            <td>${formatDT(r.end)}</td>
            <td>${escapeHtml(r.purpose)}</td>
            <td style="text-align:right">${r.perDiem.toFixed(2)}</td>
            <td style="text-align:right">${r.nightTotal.toFixed(2)}</td>
            <td style="text-align:right">${r.lodg.toFixed(2)}</td>
            <td style="text-align:right">${(r.diff || 0).toFixed(2)}</td>
            <td style="text-align:right"><b>${r.sum.toFixed(2)}</b></td>
          </tr>`;
        }
      )
      .join("");

    const html = `<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${title}</title>
  <style>
    body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; padding: 24px; color: #111; }
    h1 { margin: 0 0 6px; font-size: 20px; }
    h2 { margin: 0 0 14px; font-size: 16px; color: #333; font-weight: 600; }
    .meta { color:#555; margin-bottom: 14px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #ddd; padding: 8px; font-size: 12px; vertical-align: top; }
    th { background: #f4f4f4; text-align: left; }
    tfoot td { font-weight: 700; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <h1>${title}</h1>
  <h2>${name}</h2>
  <div class="meta">Datum: ${today}</div>

  <table>
    <thead>
      <tr>
        <th>Land</th>
        <th>Start</th>
        <th>Ende</th>
        <th>Zweck</th>
        <th style="text-align:right">Diäten (€)</th>
        <th style="text-align:right">Nächtigungs-Pauschale (€)</th>
        <th style="text-align:right">Nächtigung (Rechnung) (€)</th>
        <th style="text-align:right">Diff (€)</th>
        <th style="text-align:right">Summe (€)</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
    <tfoot>
      <tr>
        <td colspan="8" style="text-align:right"><b>Gesamt</b></td>
        <td style="text-align:right"><b>${okTotal.toFixed(2)}</b></td>
      </tr>
    </tfoot>
  </table>

  <script>
    window.onload = () => window.print();
  </script>
</body>
</html>`;

    const w = window.open("", "_blank");
    w.document.open();
    w.document.write(html);
    w.document.close();
  });
}

render();