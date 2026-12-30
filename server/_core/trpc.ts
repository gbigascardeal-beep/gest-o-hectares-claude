import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from '@shared/const';
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import { recordAuditEvent } from "../auditLog";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
});

export const router = t.router;
export const publicProcedure = t.procedure;

const requireUser = t.middleware(async opts => {
  const { ctx, next } = opts;

  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});

/** Registra quem fez cada alteração (ver "Registro de atividades" em Configurações). */
const auditMutations = t.middleware(async (opts) => {
  if (opts.type !== "mutation") return opts.next();
  const userId = opts.ctx.user?.id ?? null;
  const input = await opts.getRawInput().catch(() => undefined);
  const inputKeys = input && typeof input === "object" && !Array.isArray(input) ? Object.keys(input as object) : [];
  const result = await opts.next();
  await recordAuditEvent({
    userId,
    action: opts.path,
    success: result.ok,
    inputKeys,
    errorCode: result.ok ? undefined : (result.error as TRPCError | undefined)?.code,
  });
  return result;
});

export const protectedProcedure = t.procedure.use(requireUser).use(auditMutations);

export const adminProcedure = t.procedure.use(auditMutations).use(
  t.middleware(async opts => {
    const { ctx, next } = opts;

    if (!ctx.user || ctx.user.role !== 'admin') {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }

    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
      },
    });
  }),
);
