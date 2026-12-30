import { desc, eq, sql } from "drizzle-orm";
import { auditLogs, users } from "../drizzle/schema";
import { getDb } from "./db";

export type AuditEvent = {
  userId: number | null;
  action: string;
  success: boolean;
  inputKeys?: string[];
  errorCode?: string;
};

/**
 * Registra quem fez cada ação no sistema (só o nome da ação e os campos usados,
 * nunca os valores digitados, senhas ou arquivos).
 * Se a gravação falhar, a operação principal continua normalmente.
 */
export async function recordAuditEvent(event: AuditEvent): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;
    await db.insert(auditLogs).values({
      userId: event.userId,
      action: event.action.slice(0, 255),
      success: event.success,
      inputKeys: event.inputKeys?.length ? JSON.stringify(event.inputKeys.slice(0, 100)) : null,
      errorCode: event.errorCode?.slice(0, 100) || null,
    });
  } catch (error) {
    console.error("[Auditoria] Não foi possível registrar a ação:", error);
  }
}

/** Últimas ações registradas, com o nome de quem fez. */
export async function listAuditEvents(opts: { limit?: number; userId?: number }) {
  const db = await getDb();
  if (!db) return [];
  const limit = Math.min(Math.max(opts.limit ?? 200, 1), 1000);
  let query: any = db
    .select({
      id: auditLogs.id,
      userId: auditLogs.userId,
      userName: users.name,
      userEmail: users.email,
      action: auditLogs.action,
      success: auditLogs.success,
      errorCode: auditLogs.errorCode,
      createdAt: auditLogs.createdAt,
    })
    .from(auditLogs)
    .leftJoin(users, eq(auditLogs.userId, users.id));
  if (opts.userId) query = query.where(eq(auditLogs.userId, opts.userId));
  return await query.orderBy(desc(auditLogs.id)).limit(limit);
}

export async function countAuditEvents() {
  const db = await getDb();
  if (!db) return 0;
  const [row] = await db.select({ n: sql<number>`count(*)` }).from(auditLogs);
  return Number(row?.n) || 0;
}
