/**
 * Quantidades com até 4 casas decimais (ex.: 0,9050 kg).
 */

/** "0,905" ou "0.905" → 0.905 (arredondado a 4 casas). Texto inválido → NaN. */
export function parseQty(value: unknown): number {
  const n = parseFloat(String(value ?? "").trim().replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 10000) / 10000 : NaN;
}

/** Arredonda a 4 casas (evita sobras como 0,30000000000000004). */
export const roundQty = (n: number) => Math.round((Number(n) || 0) * 10000) / 10000;

/** 12 → "12"; 0.905 → "0,905"; 1250.5 → "1.250,5". */
export function formatQty(value: unknown): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value ?? "");
  return roundQty(n).toLocaleString("pt-BR", { maximumFractionDigits: 4 });
}
