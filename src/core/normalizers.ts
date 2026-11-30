import { FieldKey } from "./fields";

const SPOKEN_AMOUNT_MAP: Record<string, number> = {
  "ek hazaar": 1000,
  "do hazaar": 2000,
  "teen hazaar": 3000,
  "char hazaar": 4000,
  "chaar hazaar": 4000,
  "paanch hazaar": 5000,
  "panch hazaar": 5000,
  "cheh hazaar": 6000,
  "saat hazaar": 7000,
  "aath hazaar": 8000,
  "nau hazaar": 9000,
  "das hazaar": 10000,
  "gyarah hazaar": 11000,
  "barah hazaar": 12000,
  "terah hazaar": 13000,
  "chaudah hazaar": 14000,
  "pandrah hazaar": 15000,
  "solah hazaar": 16000,
  "satrah hazaar": 17000,
  "atharah hazaar": 18000,
  "bees hazaar": 20000,
  "pachees hazaar": 25000,
  "tees hazaar": 30000,
  "chalis hazaar": 40000,
  "pachas hazaar": 50000,
  "ek lakh": 100000,
  "oka laksha": 100000,
  "padi velu": 10000,
  "padihenu velu": 15000,
  "pannendu velu": 12000,
  "iravai velu": 20000,
};

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

export function parseCurrencyAmount(raw: string): number | null {
  const lower = raw.toLowerCase().trim();

  for (const [phrase, val] of Object.entries(SPOKEN_AMOUNT_MAP)) {
    if (lower.includes(phrase)) {
      return val;
    }
  }

  const kMatch = lower.match(/(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*k\b/i);
  if (kMatch) {
    const num = Number(kMatch[1]);
    return Number.isFinite(num) ? Math.round(num * 1000) : null;
  }

  const numMatch = lower.match(/(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?)/i);
  if (numMatch) {
    const cleaned = numMatch[1].replace(/,/g, "");
    const num = Number(cleaned);
    return Number.isFinite(num) && num >= 0 ? Math.round(num) : null;
  }

  return null;
}

export function formatInrAmount(amount: number): string {
  return `₹${amount.toLocaleString("en-IN")}`;
}

export function normalizeDateValue(raw: string): string {
  const trimmed = raw.trim();
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) return trimmed;

  const dmyTextMatch = trimmed.match(
    /\b(\d{1,2})\s+([A-Za-z]+)(?:\s+(\d{4}))?\b/
  );
  if (dmyTextMatch) {
    const day = Number(dmyTextMatch[1]);
    const month = MONTH_MAP[dmyTextMatch[2].toLowerCase()];
    const year = dmyTextMatch[3] ? Number(dmyTextMatch[3]) : null;
    if (month && day >= 1 && day <= 31) {
      const dd = String(day).padStart(2, "0");
      const mm = String(month).padStart(2, "0");
      return year ? `${year}-${mm}-${dd}` : `${mm}-${dd}`;
    }
  }

  const slashMatch = trimmed.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})\b/);
  if (slashMatch) {
    const day = Number(slashMatch[1]);
    const month = Number(slashMatch[2]);
    let year = Number(slashMatch[3]);
    if (year < 100) year += 2000;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(
        2,
        "0"
      )}`;
    }
  }

  const monthYearMatch = trimmed.match(/\b([A-Za-z]+)\s+(\d{4})\b/);
  if (monthYearMatch) {
    const month = MONTH_MAP[monthYearMatch[1].toLowerCase()];
    const year = Number(monthYearMatch[2]);
    if (month && year >= 1900 && year <= 2100) {
      return `${year}-${String(month).padStart(2, "0")}`;
    }
  }

  return trimmed.toLowerCase().replace(/\s+/g, " ");
}

export function normalizeWageFrequency(raw: string): string {
  const lower = raw.toLowerCase();
  if (/(month|monthly|mahina|నెలకు|మాసం)/i.test(lower)) return "monthly";
  if (/(week|weekly|hafta|వారం)/i.test(lower)) return "weekly";
  if (/(day|daily|roz|దిన్|రోజు)/i.test(lower)) return "daily";
  if (/(piece|per piece|contract|lump)/i.test(lower)) return "piece-rate";
  return lower.trim().replace(/\s+/g, " ");
}

export function normalizePhoneNumber(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length >= 10) {
    return digits.slice(-10);
  }
  return digits || raw.trim().toLowerCase();
}

export function canonicalizeFactValue(
  fieldKey: FieldKey,
  displayValue: string
): string {
  const trimmed = displayValue.trim();

  if (
    fieldKey === "promised_wage" ||
    fieldKey === "amount_received" ||
    fieldKey === "amount_owed"
  ) {
    const amount = parseCurrencyAmount(trimmed);
    if (amount !== null) {
      return JSON.stringify({ amount, currency: "INR" });
    }
  }

  if (fieldKey === "wage_frequency") {
    return JSON.stringify(normalizeWageFrequency(trimmed));
  }

  if (
    fieldKey === "work_start_date" ||
    fieldKey === "work_end_date" ||
    fieldKey === "last_payment_date"
  ) {
    return JSON.stringify(normalizeDateValue(trimmed));
  }

  if (fieldKey === "worker_contact" || fieldKey === "contractor_contact") {
    return JSON.stringify(normalizePhoneNumber(trimmed));
  }

  return JSON.stringify(trimmed.toLowerCase().replace(/\s+/g, " "));
}

export function normalizeDisplayValue(
  fieldKey: FieldKey,
  rawDisplayValue: string
): string {
  const trimmed = rawDisplayValue.trim().replace(/\s+/g, " ");
  if (
    fieldKey === "promised_wage" ||
    fieldKey === "amount_received" ||
    fieldKey === "amount_owed"
  ) {
    const amount = parseCurrencyAmount(trimmed);
    if (amount !== null && !trimmed.includes("₹")) {
      return formatInrAmount(amount);
    }
  }
  return trimmed;
}
