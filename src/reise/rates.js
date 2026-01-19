// src/reise/rates.js
import inlandJson from "../data/perdiem_at_inland.json";
import abroadJson from "../data/perdiem_abroad_at.json";

/**
 * Authoritative overrides (WKO / official ceilings)
 * - AT inland: tax-free max (since 2025)
 * - CZ/SK/DE: WKO Auslandsreisekostensätze (Stand 01.04.2025)
 *
 * NOTE:
 * Variants (e.g. "Bratislava", "Grenzort") are handled below via JSON variants,
 * but we also provide WKO base defaults here.
 */
const OVERRIDES = {
  AT: { day: 30.0, night: 17.0 },   // Inland (tax-free max)
  DE: { day: 35.3, night: 27.9 },   // Deutschland
  CZ: { day: 31.0, night: 24.4 },   // Tschechien
  SK: { day: 27.9, night: 15.9 },   // Slowakei
};

function getCountryConfig(countryCode) {
  return abroadJson?.countries?.[countryCode] ?? null;
}

export function getDailyRate(countryCode, variant) {
  // Austria (inland)
  if (countryCode === "AT") {
    // Prefer override (official max). If you want your JSON to drive it, swap to inlandJson.inland.dailyRate.
    return OVERRIDES.AT.day;
  }

  // Abroad
  const c = getCountryConfig(countryCode);
  if (!c) {
    // If we have an override for a known country even without JSON, use it:
    if (OVERRIDES[countryCode]) return OVERRIDES[countryCode].day;
    throw new Error(`Unknown country: ${countryCode}`);
  }

  // Variant (e.g. Bratislava, Grenzort, etc.)
  if (variant && c.variants && c.variants[variant]) {
    return c.variants[variant].day;
  }

  // Default (prefer WKO override if present, otherwise JSON)
  if (OVERRIDES[countryCode]?.day != null) return OVERRIDES[countryCode].day;
  return c.default.day;
}

export function getLodgingRate(countryCode, variant) {
  // Austria (inland) – flat night allowance (if you use receipts only, return null instead)
  if (countryCode === "AT") {
    return OVERRIDES.AT.night;
  }

  const c = getCountryConfig(countryCode);

  // Variant first
  if (c && variant && c.variants && c.variants[variant]) {
    return c.variants[variant].night ?? null;
  }

  // Default (prefer WKO override if present, otherwise JSON)
  if (OVERRIDES[countryCode]?.night != null) return OVERRIDES[countryCode].night;
  if (c) return c.default.night ?? null;

  // No JSON country config, but maybe we have an override
  return OVERRIDES[countryCode]?.night ?? null;
}

export function getDiffOptional(countryCode, variant) {
  const c = getCountryConfig(countryCode);
  if (!c) return null;
  if (variant && c.variants && c.variants[variant]) return c.variants[variant].diff ?? null;
  return c.default.diff ?? null;
}

export function listCountries() {
  // Ensure our override countries are always present, even if JSON is missing them
  const base = [
    { code: "AT", label: "Österreich" },
    { code: "DE", label: "Deutschland" },
    { code: "CZ", label: "Tschechien" },
    { code: "SK", label: "Slowakei" },
  ];

  const fromJson = Object.entries(abroadJson.countries || {}).map(([code, c]) => ({
    code,
    label: c.label,
  }));

  // Deduplicate (prefer base labels)
  const seen = new Set();
  const out = [];
  for (const item of [...base, ...fromJson]) {
    if (seen.has(item.code)) continue;
    seen.add(item.code);
    out.push(item);
  }
  return out;
}

export function listVariants(countryCode) {
  const c = getCountryConfig(countryCode);
  if (!c?.variants) return [];
  return Object.keys(c.variants);
}