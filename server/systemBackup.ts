import mysql from "mysql2/promise";
import type { Response } from "express";

/** Tabelas internas que não entram no backup. */
const SKIP_TABLES = new Set(["__drizzle_migrations"]);

/** Colunas que nunca saem do sistema (senhas). */
const SECRET_COLUMNS: Record<string, string[]> = {
  users: ["passwordHash", "password_hash"],
};

const quote = (name: string) => `\`${name.replaceAll("`", "``")}\``;

function cleanValue(value: unknown): unknown {
  if (Buffer.isBuffer(value)) return { base64: value.toString("base64") };
  if (value instanceof Date) return value.toISOString();
  return value;
}

/**
 * Escreve na resposta um arquivo JSON com todas as tabelas do sistema, tabela por tabela
 * (sem montar tudo na memória de uma vez). Anexos guardados no banco vão em base64.
 * Senhas são removidas.
 */
export async function streamSystemBackup(res: Response, generatedBy: { id: number; name: string | null }) {
  if (!process.env.DATABASE_URL) throw new Error("Banco de dados não configurado");
  const connection = await mysql.createConnection(process.env.DATABASE_URL);
  try {
    const [tableRows] = await connection.query("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'");
    const tables = (tableRows as Array<Record<string, string>>)
      .map((row) => Object.entries(row).find(([key]) => key.toLowerCase().startsWith("tables_in_"))?.[1])
      .filter((name): name is string => typeof name === "string" && !SKIP_TABLES.has(name))
      .sort((a, b) => a.localeCompare(b));

    const day = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="backup-gestao-hectares-${day}.json"`);
    res.setHeader("Cache-Control", "no-store");

    const counts: Record<string, number> = {};
    res.write(
      `{"formatVersion":1,"system":"Gestão Hectares","generatedAt":${JSON.stringify(new Date().toISOString())},` +
        `"generatedBy":${JSON.stringify(generatedBy)},"tables":{`
    );
    for (let t = 0; t < tables.length; t++) {
      const table = tables[t];
      const secrets = new Set(SECRET_COLUMNS[table] ?? []);
      const [rows] = await connection.query(`SELECT * FROM ${quote(table)}`);
      const list = rows as Array<Record<string, unknown>>;
      counts[table] = list.length;
      res.write(`${t > 0 ? "," : ""}${JSON.stringify(table)}:[`);
      for (let i = 0; i < list.length; i++) {
        const clean: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(list[i])) {
          if (!secrets.has(key)) clean[key] = cleanValue(value);
        }
        const ok = res.write(`${i > 0 ? "," : ""}${JSON.stringify(clean)}`);
        if (!ok) await new Promise((resolve) => res.once("drain", resolve));
      }
      res.write("]");
    }
    res.write(`},"tableCounts":${JSON.stringify(counts)}}`);
    res.end();
  } finally {
    await connection.end();
  }
}
