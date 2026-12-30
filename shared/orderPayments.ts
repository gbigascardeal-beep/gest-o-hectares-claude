/**
 * Parcelas / vencimentos de pagamento de uma ordem de compra.
 *
 * De onde vêm as datas (na ordem de preferência):
 *  1. parcelas gravadas (tabela purchase_order_installments) — ordens novas e parceladas do Manus
 *  2. ordens à vista do Manus: payment_due_date + payment_method_detail
 *  3. ordens parceladas do Manus sem parcelas: first_installment_date + installment_interval
 *  4. nada informado: vencimento = data da ordem (à vista) ou mês a mês (parcelado)
 */

export type OrderPayment = {
  dueDate: string; // AAAA-MM-DD
  value: number;
  paymentMethod: string;
};

type OrderLike = {
  paymentMethod?: string | null;
  installments?: number | null;
  totalValue?: string | number | null;
  createdAt?: Date | string | null;
  paymentDueDate?: string | null;
  paymentMethodDetail?: string | null;
  firstInstallmentDate?: string | null;
  installmentInterval?: number | null;
};

type InstallmentRow = {
  installmentNumber?: number | null;
  dueDate: string;
  value: string | number;
  paymentMethod?: string | null;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

export const isIsoDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** Data (Date ou texto) → AAAA-MM-DD no horário de Brasília. */
export function toIsoDate(d: Date | string | null | undefined): string {
  if (isIsoDate(d)) return d;
  const date = d ? new Date(d) : new Date();
  if (isNaN(date.getTime())) return new Date().toISOString().slice(0, 10);
  return new Date(date.getTime() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  const date = new Date(Date.UTC(y, m - 1 + months, Math.min(d, last)));
  return date.toISOString().slice(0, 10);
}

/** Divide o total em parcelas iguais; a última leva a diferença dos centavos. */
export function splitTotal(total: number, count: number): number[] {
  const n = Math.max(1, Math.floor(count));
  const part = Math.floor((total * 100) / n) / 100;
  const values = Array.from({ length: n }, () => part);
  values[n - 1] = round2(total - part * (n - 1));
  return values;
}

/** Recalcula os valores quando o total da ordem mudou, mantendo as datas e as formas de pagamento. */
export function rebalancePayments(payments: OrderPayment[], total: number): OrderPayment[] {
  if (payments.length === 0) return payments;
  const sum = round2(payments.reduce((s, p) => s + (Number(p.value) || 0), 0));
  if (Math.abs(sum - total) < 0.01) return payments;
  const values = splitTotal(total, payments.length);
  return payments.map((p, i) => ({ ...p, value: values[i] }));
}

export function resolveOrderPayments(order: OrderLike, rows: InstallmentRow[] = []): OrderPayment[] {
  const total = Number(order.totalValue) || 0;
  const valid = rows.filter((r) => isIsoDate(r.dueDate));
  if (valid.length > 0) {
    return [...valid]
      .sort((a, b) => (a.installmentNumber ?? 0) - (b.installmentNumber ?? 0))
      .map((r) => ({
        dueDate: r.dueDate,
        value: Number(r.value) || 0,
        paymentMethod: r.paymentMethod || order.paymentMethodDetail || "",
      }));
  }

  const method = order.paymentMethodDetail || "";
  const created = toIsoDate(order.createdAt ?? null);

  if (order.paymentMethod !== "parcelado") {
    const due = isIsoDate(order.paymentDueDate) ? order.paymentDueDate : created;
    return [{ dueDate: due, value: total, paymentMethod: method }];
  }

  const count = Math.max(1, order.installments || 1);
  const values = splitTotal(total, count);
  if (isIsoDate(order.firstInstallmentDate)) {
    const interval = order.installmentInterval || 30;
    return values.map((value, i) => ({
      dueDate: addDays(order.firstInstallmentDate as string, i * interval),
      value,
      paymentMethod: method,
    }));
  }
  return values.map((value, i) => ({ dueDate: addMonths(created, i + 1), value, paymentMethod: method }));
}

/** Monta parcelas novas quando a forma de pagamento ou a quantidade muda na edição. */
export function regeneratePayments(
  current: OrderPayment[],
  type: "a_vista" | "parcelado",
  count: number,
  total: number
): OrderPayment[] {
  const n = type === "a_vista" ? 1 : Math.max(1, Math.floor(count) || 1);
  const first = current[0]?.dueDate || toIsoDate(new Date());
  const method = current[0]?.paymentMethod || "";
  const values = splitTotal(total, n);
  return values.map((value, i) => ({
    dueDate: current[i]?.dueDate || addMonths(first, i),
    value,
    paymentMethod: current[i]?.paymentMethod || method,
  }));
}

/** Formas de pagamento oferecidas nas ordens de compra. */
export const PAYMENT_METHODS = [
  "Pix - Obras",
  "Pix - Estoque",
  "Pix - Manutenção",
  "Pix - Jardinagem",
  "Pix - Limpeza",
  "Pix - Monitores / Eventos",
  "Pix - Segurança",
  "Pix - Administração / Gerencia",
  "Boleto Bancario - Obras",
  "Boleto Bancario - Estoque",
  "Boleto Bancario - Manutenção",
  "Boleto Bancario - Jardinagem",
  "Boleto Bancario - Limpeza",
  "Boleto Bancario - Monitores / Eventos",
  "Boleto Bancario - Segurança",
  "Boleto Bancario - Administração / Gerencia",
  "Transferência Bancaria Gerencia",
];
