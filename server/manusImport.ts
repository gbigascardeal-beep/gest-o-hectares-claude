/**
 * Importação do backup do sistema antigo (Manus) JUNTANDO com os dados que já existem.
 *
 * - Tudo roda numa única transação: ou entra tudo, ou nada muda.
 * - Usuários (e-mail), centros de custo (nome), fornecedores (CNPJ) e produtos (nome)
 *   que já existem são reaproveitados em vez de duplicados.
 * - Quando o número (id) de um registro do backup já está ocupado, ele ganha um número
 *   novo e todas as ligações que apontam para ele são corrigidas.
 * - Ordens de compra antigas entram como "entregue" sem gerar entrada de estoque
 *   (o estoque do sistema antigo já está nas movimentações importadas).
 */
import { createHash, randomBytes } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { getTableConfig, MySqlTable } from "drizzle-orm/mysql-core";
import * as schema from "../drizzle/schema";
import { getDb } from "./db";
import { hashPassword } from "./_core/password";
import { LEGACY_REQUEST_STATUS } from "../shared/purchaseRequestStatus";

type Row = Record<string, any>;
type Backup = { formatVersion?: number; generatedAt?: string; tables: Record<string, Row[]> };

export type ImportedUserPassword = { name: string; email: string; tempPassword: string };
export type TableReport = { table: string; total: number; inserted: number; merged: number; renumbered: number };
export type ManusImportResult = {
  tables: TableReport[];
  newUsers: ImportedUserPassword[];
  notes: string[];
};

/** Colunas que apontam para outra tabela. */
const REFS: Record<string, Record<string, string>> = {
  products: { cost_center_id: "cost_centers" },
  asset_categories: { parent_id: "asset_categories" },
  asset_locations: { parent_id: "asset_locations" },
  stock_movements: { product_id: "products", cost_center_id: "cost_centers", user_id: "users" },
  purchase_orders: { supplier_id: "suppliers", cost_center_id: "cost_centers", requested_by: "users", approved_by: "users" },
  purchase_order_items: { purchase_order_id: "purchase_orders", product_id: "products", stock_movement_id: "stock_movements" },
  purchase_order_installments: { purchase_order_id: "purchase_orders" },
  files: { uploaded_by: "users" },
  purchase_requests: { requester_id: "users", cost_center_id: "cost_centers" },
  purchase_request_items: { request_id: "purchase_requests" },
  purchase_request_history: { request_id: "purchase_requests", changed_by: "users" },
  purchase_request_attachments: { request_id: "purchase_requests", uploaded_by: "users" },
  purchase_request_comments: { request_id: "purchase_requests", user_id: "users" },
  exit_requests: { supervisor_id: "users" },
  exit_request_items: { request_id: "exit_requests", product_id: "products", delivered_by: "users" },
  exit_request_history: { request_id: "exit_requests", performed_by: "users" },
  assets: {
    category_id: "asset_categories",
    subcategory_id: "asset_categories",
    location_id: "asset_locations",
    responsible_id: "users",
    sector_id: "cost_centers",
    supplier_id: "suppliers",
    created_by: "users",
    updated_by: "users",
  },
  asset_movements: {
    asset_id: "assets",
    origin_location_id: "asset_locations",
    destination_location_id: "asset_locations",
    previous_responsible_id: "users",
    new_responsible_id: "users",
    user_id: "users",
  },
  asset_tool_loans: { asset_id: "assets", withdrawn_by: "users", returned_by: "users" },
  asset_maintenances: { asset_id: "assets", created_by: "users" },
  asset_inventories: { responsible_id: "users" },
  asset_inventory_items: {
    inventory_id: "asset_inventories",
    asset_id: "assets",
    expected_location_id: "asset_locations",
    found_location_id: "asset_locations",
    checked_by: "users",
  },
  asset_documents: { asset_id: "assets", user_id: "users" },
  asset_responsibilities: { asset_id: "assets", responsible_id: "users", sector_id: "cost_centers", created_by: "users" },
  asset_history: { asset_id: "assets", user_id: "users" },
  asset_disposals: { asset_id: "assets", authorized_by: "users", executed_by: "users" },
  audit_logs: { user_id: "users" },
};

/** Ordem de importação: primeiro quem é referenciado. */
const ORDER = [
  "users",
  "cost_centers",
  "suppliers",
  "products",
  "asset_categories",
  "asset_locations",
  "stock_movements",
  "purchase_orders",
  "purchase_order_items",
  "purchase_order_installments",
  "files",
  "purchase_requests",
  "purchase_request_items",
  "purchase_request_history",
  "purchase_request_attachments",
  "purchase_request_comments",
  "exit_requests",
  "exit_request_items",
  "exit_request_history",
  "assets",
  "asset_movements",
  "asset_tool_loans",
  "asset_maintenances",
  "asset_inventories",
  "asset_inventory_items",
  "asset_documents",
  "asset_responsibilities",
  "asset_history",
  "asset_disposals",
  "audit_logs",
];

/** Colunas únicas que não podem repetir (recebem sufixo "-M" se já existirem). */
const UNIQUE_TEXT: Record<string, string> = {
  purchase_orders: "order_number",
  purchase_requests: "number",
  exit_requests: "number",
  assets: "code",
  asset_inventories: "code",
};

const ROLES = new Set(["user", "supervisor", "comprador", "almoxarifado", "almoxarife", "gerente", "admin"]);
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const norm = (v: unknown) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");

type ColInfo = { name: string; isTimestamp: boolean; isJson: boolean; notNull: boolean; hasDefault: boolean };

function schemaTables(): Map<string, ColInfo[]> {
  const map = new Map<string, ColInfo[]>();
  for (const value of Object.values(schema)) {
    if (value instanceof MySqlTable) {
      const cfg = getTableConfig(value);
      map.set(
        cfg.name,
        cfg.columns.map((c: any) => ({
          name: c.name,
          isTimestamp: c.columnType === "MySqlTimestamp" || c.columnType === "MySqlDateTime",
          isJson: c.columnType === "MySqlJson",
          notNull: Boolean(c.notNull),
          hasDefault: Boolean(c.hasDefault) || Boolean(c.autoIncrement),
        }))
      );
    }
  }
  return map;
}

function tempPassword() {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  let out = "Hect-";
  for (const b of Array.from(randomBytes(8))) out += alphabet[b % alphabet.length];
  return out;
}

export function backupHash(raw: string) {
  return createHash("sha256").update(raw).digest("hex");
}

export function summarizeBackup(backup: Backup) {
  const tables = backup?.tables ?? {};
  return Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, Array.isArray(v) ? v.length : 0]));
}

export async function importManusBackup(raw: string, importedBy: number, dbOverride?: any): Promise<ManusImportResult> {
  const backup = JSON.parse(raw) as Backup;
  if (!backup || typeof backup !== "object" || !backup.tables || typeof backup.tables !== "object") {
    throw new Error("Arquivo inválido: não é um backup do Gestão Hectares.");
  }
  const db = dbOverride ?? (await getDb());
  if (!db) throw new Error("Banco de dados indisponível");

  const hash = backupHash(raw);
  const cols = schemaTables();
  const notes: string[] = [];
  const reports: TableReport[] = [];
  const newUsers: ImportedUserPassword[] = [];
  /** próximo id livre por tabela (usado também para ajustar o AUTO_INCREMENT no fim) */
  const nextId = new Map<string, number>();

  await db.transaction(async (tx: any) => {
    const q = async (query: SQL): Promise<Row[]> => {
      const res: any = await tx.execute(query);
      return (Array.isArray(res) ? res[0] : res) as Row[];
    };

    const already = await q(sql`SELECT id FROM data_imports WHERE source_hash = ${hash} LIMIT 1`);
    if (already.length) throw new Error("Este backup já foi importado antes. Nada foi alterado.");

    /** id antigo (backup) → id novo, por tabela */
    const idMap = new Map<string, Map<number, number>>();
    /** ids existentes no Railway antes da importação, por tabela */
    const existingIds = new Map<string, Set<number>>();

    const loadIds = async (table: string) => {
      if (existingIds.has(table)) return;
      const rows = cols.get(table)?.some((c) => c.name === "id")
        ? await q(sql`SELECT id FROM ${sql.identifier(table)}`)
        : [];
      const set = new Set(rows.map((r) => Number(r.id)));
      existingIds.set(table, set);
      const backupMax = Math.max(0, ...(backup.tables[table] ?? []).map((r) => Number(r.id) || 0));
      nextId.set(table, Math.max(0, backupMax, ...Array.from(set)) + 1);
    };
    const mapFor = (table: string) => {
      if (!idMap.has(table)) idMap.set(table, new Map());
      return idMap.get(table)!;
    };

    /** Traduz uma referência. Referência órfã (registro apagado no sistema antigo) nunca passa a apontar para um registro errado. */
    const resolveRef = async (target: string, value: any) => {
      if (value === null || value === undefined || value === "") return value ?? null;
      const old = Number(value);
      if (!Number.isFinite(old)) return value;
      const m = mapFor(target);
      if (m.has(old)) return m.get(old)!;
      await loadIds(target);
      if (!existingIds.get(target)!.has(old)) {
        // órfã, número livre: mantém, e garante que nenhum cadastro futuro use esse número
        if (old >= nextId.get(target)!) nextId.set(target, old + 1);
        m.set(old, old);
        return old;
      }
      const fresh = nextId.get(target)!;
      nextId.set(target, fresh + 1);
      m.set(old, fresh);
      return fresh;
    };

    const toDbValue = (col: ColInfo, value: any) => {
      if (value === undefined) return null;
      if (col.isTimestamp && typeof value === "string" && ISO_DATETIME.test(value)) return new Date(value);
      if (col.isJson && value !== null && typeof value === "object") return JSON.stringify(value);
      if (typeof value === "boolean") return value ? 1 : 0;
      if (value !== null && typeof value === "object") return JSON.stringify(value);
      return value;
    };

    const insertRows = async (table: string, rows: Row[]) => {
      const info = cols.get(table)!;
      for (let i = 0; i < rows.length; i += 200) {
        const chunk = rows.slice(i, i + 200);
        const names = info.filter((c) => chunk.some((r) => c.name in r));
        if (!names.length) continue;
        // Campo ausente (ou vazio num campo obrigatório que tem valor padrão) usa o padrão do banco.
        const cell = (c: ColInfo, r: Row) => {
          const missing = !(c.name in r) || r[c.name] === undefined;
          if (missing || (r[c.name] === null && c.notNull && c.hasDefault)) return sql`DEFAULT`;
          return sql`${toDbValue(c, r[c.name])}`;
        };
        const values = chunk.map((r) => sql`(${sql.join(names.map((c) => cell(c, r)), sql`, `)})`);
        await tx.execute(
          sql`INSERT INTO ${sql.identifier(table)} (${sql.join(
            names.map((c) => sql.identifier(c.name)),
            sql`, `
          )}) VALUES ${sql.join(values, sql`, `)}`
        );
      }
    };

    // ---------- Dados para juntar registros repetidos ----------
    const existingBy = async (table: string, keyFn: (r: Row) => string, select: string) => {
      const rows = await q(sql.raw(`SELECT ${select} FROM \`${table}\``));
      const map = new Map<string, Row>();
      for (const r of rows) {
        const k = keyFn(r);
        if (k && !map.has(k)) map.set(k, r);
      }
      return map;
    };
    const usersByEmail = await existingBy("users", (r) => norm(r.email), "id, email, openId");
    const ccByName = await existingBy("cost_centers", (r) => norm(r.name), "id, name");
    const suppliersByCnpj = await existingBy("suppliers", (r) => digits(r.cnpj), "id, cnpj");
    const productsByDesc = await existingBy("products", (r) => norm(r.description), "id, description");
    const existingOpenIds = new Set((await q(sql`SELECT openId FROM users`)).map((r) => String(r.openId)));
    const categoriesByKey = await existingBy("asset_categories", (r) => `${norm(r.name)}|${r.parent_id ?? ""}`, "id, name, parent_id");
    const locationsByName = await existingBy("asset_locations", (r) => norm(r.name), "id, name");

    const catalogProfiles = backup.tables["supplier_catalog_profiles"] ?? [];

    for (const table of ORDER) {
      const sourceRows = backup.tables[table];
      if (!Array.isArray(sourceRows) || sourceRows.length === 0) continue;
      const info = cols.get(table);
      if (!info) {
        notes.push(`Tabela "${table}" não existe no sistema novo e foi ignorada.`);
        continue;
      }
      const colNames = new Set(info.map((c) => c.name));
      await loadIds(table);
      const ids = existingIds.get(table)!;
      const m = mapFor(table);
      const report: TableReport = { table, total: sourceRows.length, inserted: 0, merged: 0, renumbered: 0 };
      const refs = REFS[table] ?? {};
      const toInsert: Row[] = [];

      // categorias e locais: pais antes dos filhos
      let rowsInOrder = sourceRows;
      if (table === "asset_categories" || table === "asset_locations") {
        const done = new Set<number>();
        const pending = [...sourceRows];
        const ordered: Row[] = [];
        let guard = 0;
        while (pending.length && guard++ < 1000) {
          for (let i = pending.length - 1; i >= 0; i--) {
            const r = pending[i];
            const parent = r.parent_id;
            const parentInBackup = sourceRows.some((x) => x.id === parent);
            if (parent == null || done.has(parent) || !parentInBackup) {
              ordered.push(r);
              done.add(r.id);
              pending.splice(i, 1);
            }
          }
        }
        rowsInOrder = [...ordered, ...pending];
      }

      for (const src of rowsInOrder) {
        const row: Row = {};
        for (const [k, v] of Object.entries(src)) if (colNames.has(k)) row[k] = v;
        for (const [col, target] of Object.entries(refs)) {
          if (col in row) row[col] = await resolveRef(target, row[col]);
        }
        const oldId = Number(src.id);

        // ----- juntar com o que já existe -----
        let mergedInto: Row | undefined;
        if (table === "users") mergedInto = usersByEmail.get(norm(src.email));
        else if (table === "cost_centers") mergedInto = ccByName.get(norm(src.name));
        else if (table === "suppliers") mergedInto = suppliersByCnpj.get(digits(src.cnpj));
        else if (table === "products") mergedInto = productsByDesc.get(norm(src.description));
        else if (table === "asset_categories") mergedInto = categoriesByKey.get(`${norm(src.name)}|${row.parent_id ?? ""}`);
        else if (table === "asset_locations") mergedInto = locationsByName.get(norm(src.name));

        if (mergedInto && !m.has(oldId)) {
          m.set(oldId, Number(mergedInto.id));
          report.merged++;
          if (table === "products" && Number(src.current_quantity)) {
            await tx.execute(
              sql`UPDATE products SET current_quantity = current_quantity + ${Number(src.current_quantity)} WHERE id = ${Number(mergedInto.id)}`
            );
          }
          continue;
        }

        // ----- número (id) -----
        let newId: number;
        if (m.has(oldId)) {
          newId = m.get(oldId)!; // já reservado por uma referência órfã
        } else if (!ids.has(oldId)) {
          newId = oldId;
        } else {
          newId = nextId.get(table)!;
          nextId.set(table, newId + 1);
        }
        if (newId !== oldId) report.renumbered++;
        m.set(oldId, newId);
        ids.add(newId);
        row.id = newId;

        // ----- ajustes por tabela -----
        if (table === "users") {
          row.email = norm(src.email) || null;
          row.role = ROLES.has(src.role) ? src.role : "user";
          row.loginMethod = "senha";
          row.isActive = 1;
          if (!row.openId || existingOpenIds.has(row.openId)) row.openId = `local:${randomBytes(12).toString("hex")}`;
          existingOpenIds.add(row.openId);
          const plain = tempPassword();
          row.passwordHash = await hashPassword(plain);
          newUsers.push({ name: src.name ?? row.email, email: row.email, tempPassword: plain });
          if (row.email) usersByEmail.set(row.email, { id: newId });
        }
        if (table === "suppliers") {
          const profile = catalogProfiles.find((p) => p.supplier_id === src.id);
          if (profile) {
            if (colNames.has("website")) row.website = profile.website ?? null;
            if (colNames.has("category")) row.category = profile.category ?? null;
            if (colNames.has("is_favorite")) row.is_favorite = profile.is_favorite ? 1 : 0;
          }
          suppliersByCnpj.set(digits(src.cnpj), { id: newId });
        }
        if (table === "cost_centers") ccByName.set(norm(src.name), { id: newId });
        if (table === "purchase_orders") {
          if (src.status === "pendente" || !["solicitado", "entregue", "cancelada"].includes(src.status)) {
            row.status = "entregue";
          }
          if (row.status === "entregue") row.stock_applied_at = src.updatedAt ?? src.createdAt ?? null;
        }
        if (table === "purchase_requests" && LEGACY_REQUEST_STATUS[row.status]) {
          row.status = LEGACY_REQUEST_STATUS[row.status];
        }
        if (table === "purchase_request_history") {
          if (LEGACY_REQUEST_STATUS[row.old_status]) row.old_status = LEGACY_REQUEST_STATUS[row.old_status];
          if (LEGACY_REQUEST_STATUS[row.new_status]) row.new_status = LEGACY_REQUEST_STATUS[row.new_status];
        }
        if (table === "purchase_order_items") {
          row.stock_movement_id = null; // ordens antigas: estoque já está nas movimentações
        }

        const uniqueCol = UNIQUE_TEXT[table];
        if (uniqueCol && row[uniqueCol] != null) {
          const base = String(row[uniqueCol]);
          let candidate = base;
          let n = 1;
          while ((await q(sql`SELECT id FROM ${sql.identifier(table)} WHERE ${sql.identifier(uniqueCol)} = ${candidate} LIMIT 1`)).length ||
            toInsert.some((r) => r[uniqueCol] === candidate)) {
            candidate = n === 1 ? `${base}-M` : `${base}-M${n}`;
            n++;
          }
          if (candidate !== base) notes.push(`${table}: "${base}" já existia e entrou como "${candidate}".`);
          row[uniqueCol] = candidate;
        }

        toInsert.push(row);
      }

      await insertRows(table, toInsert);
      report.inserted = toInsert.length;
      reports.push(report);
    }

    for (const t of Object.keys(backup.tables)) {
      if (!ORDER.includes(t) && t !== "supplier_catalog_profiles" && (backup.tables[t]?.length ?? 0) > 0) {
        notes.push(`Tabela "${t}" (${backup.tables[t].length} registro(s)) não é usada no sistema novo e foi ignorada.`);
      }
    }

    await tx.execute(
      sql`INSERT INTO data_imports (source_hash, source, generated_at, imported_by, summary) VALUES (${hash}, ${"manus"}, ${backup.generatedAt ?? null}, ${importedBy}, ${JSON.stringify({ reports, notes })})`
    );
  });

  // Fora da transação (ALTER TABLE confirma sozinho no MySQL): novos cadastros nunca
  // reutilizam números reservados para registros apagados no sistema antigo.
  for (const [table, value] of Array.from(nextId.entries())) {
    try {
      await db.execute(sql`ALTER TABLE ${sql.identifier(table)} AUTO_INCREMENT = ${sql.raw(String(Math.floor(value)))}`);
    } catch (error) {
      console.warn(`[Importação] Não foi possível ajustar a numeração de ${table}:`, error);
    }
  }

  return { tables: reports, newUsers, notes };
}
