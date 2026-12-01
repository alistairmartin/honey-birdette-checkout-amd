// Honey Club tier benefit amounts (the numbers in the perk lists on the
// customer-account "The Honey Club" page), used by both the admin page and the
// server. Storage lives in tierBenefits.server.js.
//
// Each store (region) saves its own amounts in its own currency. A blank field
// falls back to the default for the store's currency.

export const BENEFIT_FIELDS = [
  {
    key: "goldShippingMinimum",
    label: "Gold: free shipping minimum",
    help: "Order value for free domestic standard shipping on the Gold tier.",
    preview: (amount) => `Free domestic standard shipping on orders ${amount}+`,
  },
  {
    key: "firstPurchaseAmount",
    label: "First purchase discount",
    help: "Amount off the first purchase when joining. Shown on every tier.",
    preview: (amount) => `${amount} off* your first purchase when you join`,
  },
  {
    key: "birthdayVoucherAmount",
    label: "Birthday voucher",
    help: "Birthday voucher value. Shown on every tier.",
    preview: (amount) => `${amount} birthday voucher*`,
  },
];

const BASE_DEFAULTS = { goldShippingMinimum: 150, firstPurchaseAmount: 30, birthdayVoucherAmount: 25 };

// Keep in sync with PERK_CURRENCY_DEFAULTS in
// extensions/honey-club-page/src/HoneyClubPage.tsx (its offline fallback).
const CURRENCY_DEFAULTS = {
  USD: { goldShippingMinimum: 200 },
};

export function defaultBenefits(currency) {
  return { ...BASE_DEFAULTS, ...(CURRENCY_DEFAULTS[currency] ?? {}) };
}

// Saved shape: every field present, a whole number >= 0 or null (= default).
export function normalizeBenefits(raw) {
  const out = {};
  for (const { key } of BENEFIT_FIELDS) {
    const value = raw?.[key];
    const n = value === "" || value == null ? NaN : Number(value);
    out[key] = Number.isFinite(n) && n >= 0 ? n : null;
  }
  return out;
}

// Problems that should block a save, as readable strings. Takes the raw form
// values so "abc" is reported instead of silently becoming the default.
export function validateBenefits(raw) {
  const errors = [];
  for (const { key, label } of BENEFIT_FIELDS) {
    const value = String(raw?.[key] ?? "").trim();
    if (value === "") continue;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0 || n > 100000) {
      errors.push(`${label}: enter a whole number, or leave it blank for the default.`);
    }
  }
  return errors;
}

// Saved amounts with the currency defaults filled in: what customers see.
export function resolveBenefits(saved, currency) {
  const defaults = defaultBenefits(currency);
  const normalized = normalizeBenefits(saved);
  const out = {};
  for (const { key } of BENEFIT_FIELDS) out[key] = normalized[key] ?? defaults[key];
  return out;
}
