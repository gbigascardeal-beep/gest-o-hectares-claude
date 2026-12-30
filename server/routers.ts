import { COOKIE_NAME, SESSION_MS } from "@shared/const";
import { listAuditEvents, recordAuditEvent } from "./auditLog";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, router, protectedProcedure } from "./_core/trpc";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { backupHash, importManusBackup, summarizeBackup } from "./manusImport";
import { REQUEST_STATUSES } from "@shared/purchaseRequestStatus";
import * as db from "./db";
import * as assetDb from "./assetDb";
import * as toolLoansDb from "./toolLoansDb";
import { TRPCError } from "@trpc/server";
import { sdk } from "./_core/sdk";
import { getSearchInfo, searchSuppliers } from "./_core/places";
import { formatCnpj, onlyDigits } from "@shared/cnpj";
import { CnpjLookupError, lookupCnpjCached } from "./_core/cnpjLookup";
import { hashPassword, verifyPassword } from "./_core/password";
import { ROLES, can, type Permission } from "@shared/roles";

// ============ ADMIN PROCEDURE ============
const adminProcedure = protectedProcedure.use(async ({ ctx, next }) => {
  if (ctx.user.role !== "admin") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Admin access required" });
  }
  return next({ ctx });
});

// Administrador ou Gerente (tudo, menos Usuários e importação de backup)
const adminOrManagerProcedure = protectedProcedure.use(async ({ ctx, next }) => {
  if (ctx.user.role !== "admin" && ctx.user.role !== "gerente") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Apenas o administrador ou o gerente pode fazer isso" });
  }
  return next({ ctx });
});

// Exclusões e cancelamentos gerais: qualquer perfil de função (menos "Usuário", que só consulta)
const managerProcedure = protectedProcedure.use(async ({ ctx, next }) => {
  if (ctx.user.role === "user") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Seu perfil não tem permissão para excluir ou cancelar" });
  }
  return next({ ctx });
});

const permissionProcedure = (permission: Permission, message: string) =>
  protectedProcedure.use(async ({ ctx, next }) => {
    if (!can(ctx.user.role, permission)) throw new TRPCError({ code: "FORBIDDEN", message });
    return next({ ctx });
  });

const manageOrdersProcedure = permissionProcedure("manageOrders", "Apenas o comprador ou o administrador pode fazer isso");
const deliverOrdersProcedure = permissionProcedure("deliverOrders", "Apenas comprador, supervisor de almoxarifado ou administrador pode alterar o status da ordem");
const createRequestsProcedure = permissionProcedure("createRequests", "Apenas supervisores (ou o administrador) podem abrir solicitações e requisições");
const updateRequestStatusProcedure = permissionProcedure("updateRequestStatus", "Apenas o comprador ou o administrador pode alterar o status da solicitação");
const createExitRequestsProcedure = permissionProcedure("createExitRequests", "Seu perfil não pode abrir requisições de saída");
const handleStockProcedure = permissionProcedure("handleStock", "Apenas o supervisor de almoxarifado ou o administrador pode mexer no estoque");
const manageExitRequestsProcedure = permissionProcedure("manageExitRequests", "Seu perfil não pode cancelar ou excluir requisições de saída");

// Trava simples contra tentativas de adivinhar senha: 5 erros por e-mail em 15 min
const failedLogins = new Map<string, { count: number; first: number }>();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 5;
function assertNotLocked(key: string) {
  const entry = failedLogins.get(key);
  if (entry && Date.now() - entry.first > WINDOW_MS) failedLogins.delete(key);
  const current = failedLogins.get(key);
  if (current && current.count >= MAX_FAILS) {
    throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Muitas tentativas. Aguarde 15 minutos e tente de novo." });
  }
}
function registerFailure(key: string) {
  const entry = failedLogins.get(key);
  if (!entry) failedLogins.set(key, { count: 1, first: Date.now() });
  else entry.count += 1;
}

// ============ FORNECEDORES: validação e limpeza ============
const supplierFieldsShape = {
  tradeName: z.string().max(255).optional(),
  category: z.string().max(100).optional(),
  contactName: z.string().max(255).optional(),
  email: z.string().trim().email("E-mail inválido").max(320).or(z.literal("")).optional(),
  phone: z.string().max(20).optional(),
  website: z.string().max(500).optional(),
  address: z.string().max(500).optional(),
  cep: z.string().max(10).optional(),
  city: z.string().max(255).optional(),
  state: z.string().max(2).optional(),
};

const supplierCreateInput = z.object({
  cnpj: z.string().min(14),
  companyName: z.string().trim().min(1, "Informe o nome da empresa").max(255),
  ...supplierFieldsShape,
});

/** "" vira null (limpa o campo); undefined fica de fora (não mexe). */
function cleanText(value: string | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  const text = value.trim();
  return text === "" ? null : text;
}

function cleanWebsite(value: string | undefined): string | null | undefined {
  const text = cleanText(value);
  if (!text) return text;
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("protocolo");
    return url.toString().slice(0, 500);
  } catch {
    throw new TRPCError({ code: "BAD_REQUEST", message: "O endereço do site parece inválido" });
  }
}

function cleanSupplierFields(input: Partial<Record<keyof typeof supplierFieldsShape, string | undefined>>) {
  const state = cleanText(input.state);
  return {
    tradeName: cleanText(input.tradeName),
    category: cleanText(input.category),
    contactName: cleanText(input.contactName),
    email: cleanText(input.email),
    phone: cleanText(input.phone),
    website: cleanWebsite(input.website),
    address: cleanText(input.address),
    cep: cleanText(input.cep),
    city: cleanText(input.city),
    state: typeof state === "string" ? state.toUpperCase() : state,
  };
}

// ============ ROUTERS ============

export const appRouter = router({
  system: systemRouter,

  audit: router({
    list: adminProcedure
      .input(z.object({ limit: z.number().int().min(1).max(1000).optional(), userId: z.number().int().optional() }).optional())
      .query(async ({ input }) => listAuditEvents({ limit: input?.limit, userId: input?.userId })),
  }),

  auth: router({
    me: publicProcedure.query(({ ctx }) => (ctx.user ? db.toPublicUser(ctx.user) : null)),

    login: publicProcedure
      .input(z.object({ email: z.string().email(), password: z.string().min(1) }))
      .mutation(async ({ input, ctx }) => {
        const email = input.email.trim().toLowerCase();
        assertNotLocked(email);

        const user = await db.getUserByEmail(email);
        const passwordOk = user?.passwordHash
          ? await verifyPassword(input.password, user.passwordHash)
          : (await hashPassword(input.password), false); // gasta o mesmo tempo quando o e-mail não existe

        if (!user || !user.isActive || !passwordOk) {
          registerFailure(email);
          throw new TRPCError({ code: "UNAUTHORIZED", message: "E-mail ou senha incorretos" });
        }

        failedLogins.delete(email);
        await db.touchLastSignedIn(user.id);
        await recordAuditEvent({ userId: user.id, action: "auth.login", success: true });
        const token = await sdk.createSessionToken(user.openId, { name: user.name ?? "", expiresInMs: SESSION_MS });
        ctx.res.cookie(COOKIE_NAME, token, { ...getSessionCookieOptions(ctx.req), maxAge: SESSION_MS });
        return { success: true } as const;
      }),

    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),

    changePassword: protectedProcedure
      .input(z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(8, "A nova senha precisa ter pelo menos 8 caracteres") }))
      .mutation(async ({ input, ctx }) => {
        const ok = ctx.user.passwordHash ? await verifyPassword(input.currentPassword, ctx.user.passwordHash) : false;
        if (!ok) throw new TRPCError({ code: "BAD_REQUEST", message: "Senha atual incorreta" });
        await db.updateUserById(ctx.user.id, { passwordHash: await hashPassword(input.newPassword) });
        return { success: true } as const;
      }),
  }),

  // ============ IMPORTAÇÃO DO BACKUP DO SISTEMA ANTIGO (somente administrador) ============
  dataImport: router({
    previewManus: adminProcedure
      .input(z.object({ content: z.string().min(2).max(40_000_000) }))
      .mutation(async ({ input }) => {
        let parsed: any;
        try {
          parsed = JSON.parse(input.content);
        } catch {
          throw new TRPCError({ code: "BAD_REQUEST", message: "O arquivo não é um JSON válido." });
        }
        if (!parsed?.tables || typeof parsed.tables !== "object") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "O arquivo não parece um backup do Gestão Hectares." });
        }
        const already = await db.wasBackupImported(backupHash(input.content));
        return { generatedAt: parsed.generatedAt ?? null, counts: summarizeBackup(parsed), alreadyImported: already };
      }),
    importManus: adminProcedure
      .input(z.object({ content: z.string().min(2).max(40_000_000) }))
      .mutation(async ({ input, ctx }) => {
        try {
          return await importManusBackup(input.content, ctx.user.id);
        } catch (error: any) {
          console.error("[Importação] Falhou:", error);
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `A importação foi cancelada e nada foi alterado. Motivo: ${error?.message ?? error}`,
          });
        }
      }),
  }),

  // ============ USERS (somente administrador) ============
  users: router({
    list: adminProcedure.query(async () => db.listUsers()),

    create: adminProcedure
      .input(
        z.object({
          name: z.string().min(2),
          email: z.string().email(),
          password: z.string().min(8, "A senha precisa ter pelo menos 8 caracteres"),
          role: z.enum(ROLES),
        })
      )
      .mutation(async ({ input }) => {
        await db.createLocalUser({
          name: input.name,
          email: input.email,
          passwordHash: await hashPassword(input.password),
          role: input.role,
        });
        return { success: true } as const;
      }),

    importCsv: adminProcedure
      .input(
        z.object({
          rows: z
            .array(
              z.object({
                id: z.number().int().positive().optional(),
                openId: z.string().max(64).optional(),
                name: z.string().max(200),
                email: z.string().max(320),
                role: z.enum(ROLES),
                createdAt: z.string().max(40).optional(),
              })
            )
            .min(1)
            .max(500),
        })
      )
      .mutation(async ({ input }) => {
        const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
        const makePassword = () => {
          const bytes = randomBytes(8);
          let plain = "Hect-";
          for (const b of Array.from(bytes)) plain += alphabet[b % alphabet.length];
          return { plain, hash: hashPassword(plain) };
        };
        const rows = input.rows.map((r) => ({
          ...r,
          createdAt: r.createdAt ? new Date(r.createdAt.replace(" ", "T") + (r.createdAt.includes("Z") ? "" : "Z")) : undefined,
        }));
        const results = await db.importUsers(rows, makePassword);
        return {
          created: results.filter((r) => r.status === "criado").length,
          skipped: results.filter((r) => r.status === "ignorado").length,
          results,
        };
      }),

    update: adminProcedure
      .input(
        z.object({
          id: z.number(),
          name: z.string().min(2).optional(),
          role: z.enum(ROLES).optional(),
          isActive: z.boolean().optional(),
        })
      )
      .mutation(async ({ input, ctx }) => {
        const { id, ...data } = input;
        const target = await db.getUserById(id);
        if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "Usuário não encontrado" });

        const losesAdmin =
          target.role === "admin" &&
          target.isActive &&
          ((data.role !== undefined && data.role !== "admin") || data.isActive === false);
        if (losesAdmin) {
          if (target.id === ctx.user.id) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Você não pode remover seu próprio acesso de administrador" });
          }
          if ((await db.countActiveAdmins()) <= 1) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "O sistema precisa de pelo menos um administrador ativo" });
          }
        }
        await db.updateUserById(id, data);
        return { success: true } as const;
      }),

    resetPassword: adminProcedure
      .input(z.object({ id: z.number(), newPassword: z.string().min(8, "A senha precisa ter pelo menos 8 caracteres") }))
      .mutation(async ({ input }) => {
        await db.updateUserById(input.id, { passwordHash: await hashPassword(input.newPassword) });
        return { success: true } as const;
      }),

    delete: adminProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ input, ctx }) => {
        if (input.id === ctx.user.id) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Você não pode excluir o seu próprio usuário." });
        }
        const target = await db.getUserById(input.id);
        if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "Usuário não encontrado." });
        if (target.role === "admin") {
          const admins = (await db.listUsers()).filter((u: any) => u.role === "admin" && u.isActive);
          if (admins.length <= 1) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Não é possível excluir o único administrador." });
          }
        }
        const activity = await db.countUserActivity(input.id);
        if (activity.total > 0) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `${target.name ?? "Este usuário"} já tem ${activity.total} registro(s) no sistema (pedidos, movimentações ou históricos). Para não perder esse histórico, ele não pode ser excluído: desligue a chave "Ativo" para bloquear o acesso.`,
          });
        }
        await db.deleteUserById(input.id);
        return { success: true } as const;
      }),

    activity: adminProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .query(async ({ input }) => db.countUserActivity(input.id)),

    transferAndDelete: adminProcedure
      .input(z.object({ id: z.number().int().positive(), targetId: z.number().int().positive() }))
      .mutation(async ({ input, ctx }) => {
        if (input.id === ctx.user.id) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Você não pode excluir o seu próprio usuário." });
        }
        if (input.id === input.targetId) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Escolha outro usuário para receber os registros." });
        }
        const source = await db.getUserById(input.id);
        if (!source) throw new TRPCError({ code: "NOT_FOUND", message: "Usuário não encontrado." });
        const target = await db.getUserById(input.targetId);
        if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "O usuário que vai receber os registros não foi encontrado." });
        if (source.role === "admin") {
          const admins = (await db.listUsers()).filter((u: any) => u.role === "admin" && u.isActive);
          if (admins.length <= 1) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Não é possível excluir o único administrador." });
          }
        }
        const result = await db.transferUserActivityAndDelete(input.id, input.targetId);
        return { success: true, moved: result.moved } as const;
      }),
  }),

  // ============ COST CENTERS ============
  costCenters: router({
    list: protectedProcedure.query(async () => {
      return await db.getCostCenters();
    }),

    create: adminOrManagerProcedure
      .input(
        z.object({
          name: z.string().min(1),
          description: z.string().optional(),
        })
      )
      .mutation(async ({ input }) => {
        return await db.createCostCenter(input);
      }),

    update: adminOrManagerProcedure
      .input(
        z.object({
          id: z.number(),
          name: z.string().optional(),
          description: z.string().optional(),
          isActive: z.boolean().optional(),
        })
      )
      .mutation(async ({ input }) => {
        const { id, ...data } = input;
        return await db.updateCostCenter(id, data);
      }),

    getById: protectedProcedure.input(z.number()).query(async ({ input }) => {
      return await db.getCostCenterById(input);
    }),
  }),

  // ============ PRODUCTS ============
  products: router({
    list: protectedProcedure
      .input(
        z.object({
          costCenterId: z.number().optional(),
          search: z.string().optional(),
        })
      )
      .query(async ({ input }) => {
        return await db.getProducts(input);
      }),

    create: protectedProcedure
      .input(
        z.object({
          description: z.string().min(1),
          localAlocacao: z.string().optional(),
          classification: z.enum(["estoque", "uso_especifico"]).optional(),
          minStock: z.number().min(0),
          maxStock: z.number().min(0),
          minStockEstoque: z.number().min(0).optional(),
          minStockUsoEspecifico: z.number().min(0).optional(),
          costCenterId: z.number(),
          initialQuantity: z.number().min(0).max(10_000_000).optional(),
          initialPricePerUnit: z.number().min(0).optional(),
          initialLote: z.string().max(100).optional(),
        })
      )
      .mutation(async ({ input, ctx }) => {
        const { initialQuantity, initialPricePerUnit, initialLote, ...product } = input;
        if (initialQuantity && initialQuantity > 0) {
          if (!can(ctx.user.role, "handleStock")) {
            throw new TRPCError({
              code: "FORBIDDEN",
              message: "Seu perfil pode cadastrar o produto, mas não dar entrada no estoque. Deixe a quantidade inicial em 0.",
            });
          }
          return await db.createProductWithInitialStock(product, {
            quantity: initialQuantity,
            pricePerUnit: initialPricePerUnit,
            lote: initialLote,
            userId: ctx.user.id,
          });
        }
        return await db.createProduct(product);
      }),

    getById: protectedProcedure.input(z.number()).query(async ({ input }) => {
      return await db.getProductById(input);
    }),

    update: protectedProcedure
      .input(
        z.object({
          id: z.number(),
          description: z.string().optional(),
          localAlocacao: z.string().optional(),
          classification: z.enum(["estoque", "uso_especifico"]).optional(),
          minStock: z.number().optional(),
          maxStock: z.number().optional(),
          minStockEstoque: z.number().optional(),
          minStockUsoEspecifico: z.number().optional(),
          costCenterId: z.number().optional(),
        })
      )
      .mutation(async ({ input }) => {
        const { id, ...data } = input;
        return await db.updateProduct(id, data);
      }),

    delete: managerProcedure
      .input(z.number())
      .mutation(async ({ input }) => {
        return await db.deleteProduct(input);
      }),

    getBelowMinStock: protectedProcedure.query(async () => {
      return await db.getProductsBelowMinStock();
    }),

    getBelowMinAlert: protectedProcedure.query(async () => {
      return await db.getProductsBelowMinAlert();
    }),
  }),

  // ============ STOCK MOVEMENTS ============
  stockMovements: router({
    list: protectedProcedure
      .input(
        z.object({
          productId: z.number().optional(),
          costCenterId: z.number().optional(),
          type: z.enum(["entrada", "saida"]).optional(),
          startDate: z.date().optional(),
          endDate: z.date().optional(),
        })
      )
      .query(async ({ input }) => {
        return await db.getStockMovements(input);
      }),

    create: handleStockProcedure
      .input(
        z.object({
          productId: z.number(),
          type: z.enum(["entrada", "saida"]),
          quantity: z.number().positive(),
          costCenterId: z.number(),
          lote: z.string().optional(),
          pricePerUnit: z.number().optional(),
          notes: z.string().optional(),
        })
      )
      .mutation(async ({ input, ctx }) => {
        // Saída de estoque acontece pela Requisição de Saída; lançamento direto só o administrador (ajustes)
        if (input.type === "saida" && !can(ctx.user.role, "directStockExit")) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "A saída de produtos é feita pela Requisição de Saída. Peça ao supervisor para abrir a requisição.",
          });
        }
        // Valida o saldo, grava a movimentação e atualiza o produto numa transação só
        const { newQuantity } = await db.applyStockMovement({ ...input, userId: ctx.user.id });
        return { success: true, newQuantity };
      }),

    update: handleStockProcedure
      .input(
        z.object({
          id: z.number(),
          quantity: z.number().positive().optional(),
          lote: z.string().optional(),
          pricePerUnit: z.number().optional(),
          notes: z.string().optional(),
        })
      )
      .mutation(async ({ input }) => {
        return await db.updateStockMovementSafe(input.id, {
          quantity: input.quantity,
          lote: input.lote,
          pricePerUnit: input.pricePerUnit,
          notes: input.notes,
        });
      }),

    delete: handleStockProcedure
      .input(z.number())
      .mutation(async ({ input }) => {
        return await db.deleteStockMovementSafe(input);
      }),
  }),

  // ============ SUPPLIERS ============
  suppliers: router({
    list: protectedProcedure.query(async () => {
      return await db.getSuppliers();
    }),

    create: manageOrdersProcedure.input(supplierCreateInput).mutation(async ({ input }) => {
      const digits = onlyDigits(input.cnpj);
      if (digits.length !== 14) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "O CNPJ precisa ter 14 números" });
      }
      const cnpj = formatCnpj(digits);
      const fields = cleanSupplierFields(input);

      const existing = (await db.getSupplierByCnpj(cnpj)) ?? (await db.getSupplierByCnpj(digits));
      if (existing && existing.isActive) {
        throw new TRPCError({ code: "CONFLICT", message: "Já existe um fornecedor cadastrado com esse CNPJ" });
      }
      if (existing) {
        // estava removido do catálogo: reativa com os dados novos
        await db.updateSupplier(existing.id, { ...fields, companyName: input.companyName.trim(), isActive: true });
        return [await db.getSupplierById(existing.id)];
      }
      return await db.createSupplier({ ...fields, cnpj, companyName: input.companyName.trim() });
    }),

    update: manageOrdersProcedure
      .input(z.object({ id: z.number(), companyName: z.string().trim().min(1).max(255).optional(), ...supplierFieldsShape }))
      .mutation(async ({ input }) => {
        const { id, companyName, ...rest } = input;
        const target = await db.getSupplierById(id);
        if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "Fornecedor não encontrado" });
        await db.updateSupplier(id, { ...cleanSupplierFields(rest), ...(companyName ? { companyName } : {}) });
        return { success: true } as const;
      }),

    // Preenche o cadastro a partir do CNPJ (dados públicos da Receita Federal)
    lookupCnpj: manageOrdersProcedure.input(z.object({ cnpj: z.string().max(30) })).mutation(async ({ input, ctx }) => {
      try {
        const data = await lookupCnpjCached(input.cnpj, ctx.user.id);
        const existing = (await db.getSupplierByCnpj(formatCnpj(data.cnpj))) ?? (await db.getSupplierByCnpj(data.cnpj));
        return {
          ...data,
          alreadyRegistered: !!existing && existing.isActive,
          existingSupplierId: existing && existing.isActive ? existing.id : null,
        };
      } catch (error) {
        if (error instanceof CnpjLookupError) {
          const code = error.code === "INVALID" ? "BAD_REQUEST" : error.code === "NOT_FOUND" ? "NOT_FOUND" : error.code === "RATE_LIMIT" ? "TOO_MANY_REQUESTS" : "SERVICE_UNAVAILABLE";
          throw new TRPCError({ code: code as "BAD_REQUEST", message: error.message });
        }
        throw error;
      }
    }),

    setFavorite: protectedProcedure
      .input(z.object({ id: z.number(), isFavorite: z.boolean() }))
      .mutation(async ({ input }) => {
        await db.updateSupplier(input.id, { isFavorite: input.isFavorite });
        return { success: true } as const;
      }),

    // "Remover" tira do catálogo, mas preserva o histórico das ordens de compra
    remove: manageOrdersProcedure.input(z.number()).mutation(async ({ input }) => {
      await db.updateSupplier(input, { isActive: false, isFavorite: false });
      return { success: true } as const;
    }),

    getById: protectedProcedure.input(z.number()).query(async ({ input }) => {
      return await db.getSupplierById(input);
    }),

    getByCnpj: protectedProcedure.input(z.string()).query(async ({ input }) => {
      return await db.getSupplierByCnpj(input);
    }),
  }),

  // ============ CATÁLOGO DE FORNECEDORES: busca externa ============
  supplierCatalog: router({
    info: protectedProcedure.query(() => getSearchInfo()),

    search: protectedProcedure
      .input(
        z.object({
          keyword: z.string().trim().min(2, "Digite pelo menos 2 letras").max(100),
          city: z.string().trim().max(100).optional(),
          radiusKm: z.number().int().min(1).max(500).nullable().optional(), // null = todo o Brasil
        })
      )
      .mutation(async ({ input, ctx }) => searchSuppliers(input, ctx.user.id)),
  }),

  // ============ PURCHASE ORDERS ============
  purchaseOrders: router({
    list: protectedProcedure
      .input(
        z.object({
          status: z.string().optional(),
          costCenterId: z.number().optional(),
          supplierId: z.number().optional(),
          startDate: z.date().optional(),
          endDate: z.date().optional(),
        })
      )
      .query(async ({ input }) => {
        return await db.getPurchaseOrders(input);
      }),

    create: manageOrdersProcedure
      .input(
        z.object({
          // o número da ordem (OC-AAAA-NNN) é gerado automaticamente pelo servidor
          supplierId: z.number(),
          costCenterId: z.number(),
          paymentMethod: z.enum(["a_vista", "parcelado"]),
          installments: z.number().optional(),
          totalValue: z.string(),
          freightValue: z.string().optional(),
          observations: z.string().optional(),
          purchaseRequestId: z.number().int().positive().optional(),
          expectedDeliveryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          installmentDetails: z.array(
            z.object({
              dueDate: z.string(),
              value: z.number(),
              paymentMethod: z.string(),
            })
          ).optional(),
        items: z.array(
          z.object({
            productId: z.number().optional(),
            productName: z.string().optional(),
            quantity: z.number().positive(),
            unitValue: z.string(),
            totalValue: z.string(),
            isSpecificUse: z.boolean().optional(),
            })
          ).optional().default([]),
        })
      )
      .mutation(async ({ input, ctx }) => {
        const supplier = await db.getSupplierById(input.supplierId);
        if (!supplier) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Supplier not found" });
        }

        // Create purchase order
        const result = await db.createPurchaseOrder({
          supplierId: input.supplierId,
          costCenterId: input.costCenterId,
          requestedBy: ctx.user.id,
          paymentMethod: input.paymentMethod,
          installments: input.installments || 1,
          totalValue: input.totalValue,
          freightValue: input.freightValue,
          observations: input.observations,
          purchaseRequestId: input.purchaseRequestId ?? null,
          expectedDeliveryDate: input.expectedDeliveryDate ?? null,
        });

        // Create order items if provided
        const orderId = (result as any).insertId || (result as any).id;
        if (input.items && input.items.length > 0) {
          for (const item of input.items) {
            await db.createPurchaseOrderItem({
              purchaseOrderId: orderId,
              productId: item.productId || null,
              productName: item.productName || null,
              quantity: item.quantity,
              unitValue: item.unitValue,
              totalValue: item.totalValue,
              isSpecificUse: item.isSpecificUse ?? false,
            });
          }
        }

        // Create installments if provided
        const validInstallments = (input.installmentDetails ?? []).filter((inst) =>
          /^\d{4}-\d{2}-\d{2}$/.test(inst.dueDate)
        );
        if (validInstallments.length > 0) {
          await db.setPurchaseOrderPayments(orderId, validInstallments);
        }

        if (input.purchaseRequestId) {
          await db.linkNewOrderToRequest(orderId, ctx.user.id);
        }

        return { success: true, orderId, orderNumber: (result as any).orderNumber as string };
      }),

    getById: protectedProcedure.input(z.number()).query(async ({ input }) => {
      return await db.getPurchaseOrderById(input);
    }),

    // Marcar como "entregue" dá entrada no estoque; sair de "entregue" desfaz a entrada.
    updateStatus: deliverOrdersProcedure
      .input(
        z.object({
          id: z.number(),
          status: z.enum(["solicitado", "entregue", "cancelada"]),
        })
      )
      .mutation(async ({ input, ctx }) => {
        if (input.status === "cancelada" && !can(ctx.user.role, "cancelOrders")) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Seu perfil não pode cancelar uma ordem de compra" });
        }
        return await db.changePurchaseOrderStatus(input.id, input.status, ctx.user.id);
      }),

    getItems: protectedProcedure.input(z.number()).query(async ({ input }) => {
      return await db.getPurchaseOrderItems(input);
    }),

    delete: manageOrdersProcedure.input(z.number()).mutation(async ({ input }) => {
      return await db.deletePurchaseOrder(input);
    }),

    update: manageOrdersProcedure
      .input(
        z.object({
          id: z.number(),
          supplierId: z.number().optional(),
          costCenterId: z.number().optional(),
          paymentMethod: z.enum(["a_vista", "parcelado"]).optional(),
          installments: z.number().optional(),
          totalValue: z.string().optional(),
          observations: z.string().optional(),
          expectedDeliveryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
          // quando enviados, os produtos da ordem são substituídos e o total é recalculado no servidor
          items: z
            .array(
              z.object({
                productId: z.number().nullable().optional(),
                description: z.string().max(500),
                quantity: z.number(),
                unitValue: z.number(),
                discount: z.number().default(0),
                isSpecificUse: z.boolean().default(false),
              })
            )
            .optional(),
          adjustment: z.number().optional(), // frete + impostos - descontos gerais (R$)
          // vencimentos do pagamento (uma linha por parcela; à vista = uma linha)
          payments: z
            .array(
              z.object({
                dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
                value: z.number().min(0),
                paymentMethod: z.string().max(100).default(""),
              })
            )
            .min(1)
            .max(60)
            .optional(),
        })
      )
      .mutation(async ({ input, ctx }) => {
        const { id, items, adjustment, totalValue, payments, ...data } = input;
        const before = await db.getPurchaseOrderById(id);
        const result = items
          ? await db.updatePurchaseOrderWithItems(id, data, items, adjustment ?? 0)
          : await db.updatePurchaseOrder(id, { ...data, totalValue });
        if (payments) {
          await db.setPurchaseOrderPayments(id, payments);
        }
        if (before) {
          await db.noteOrderChangeOnRequest(id, ctx.user.id, {
            supplierId: before.supplierId,
            expectedDeliveryDate: (before as any).expectedDeliveryDate ?? null,
          });
        }
        return result;
      }),

    getItemsForEdit: protectedProcedure.input(z.number()).query(async ({ input }) => {
      return await db.getPurchaseOrderItemsForEdit(input);
    }),
  }),

  // ============ FILES ============
  files: router({
    uploadUrl: protectedProcedure.query(async () => {
      // This will be used to get a presigned URL for S3 upload
      // Implementation depends on storage setup
      return { uploadUrl: "" };
    }),

    create: protectedProcedure
      .input(
        z.object({
          filename: z.string(),
          fileKey: z.string(),
          url: z.string(),
          mimeType: z.string().optional(),
          fileSize: z.number().optional(),
          productId: z.number().optional(),
          purchaseOrderId: z.number().optional(),
        })
      )
      .mutation(async ({ input, ctx }) => {
        return await db.createFile({
          ...input,
          uploadedBy: ctx.user.id,
        });
      }),

    getByProduct: protectedProcedure.input(z.number()).query(async ({ input }) => {
      return await db.getFilesByProduct(input);
    }),

    getByPurchaseOrder: protectedProcedure
      .input(z.number())
      .query(async ({ input }) => {
        return await db.getFilesByPurchaseOrder(input);
      }),

    delete: managerProcedure.input(z.number()).mutation(async ({ input }) => {
      return await db.deleteFile(input);
    }),
  }),

  // ============ REPORTS ============
  reports: router({
    currentStock: protectedProcedure
      .input(
        z.object({
          costCenterId: z.number().optional(),
          classification: z.string().optional(),
          search: z.string().optional(),
        }).optional()
      )
      .query(async ({ input }) => {
        const allProducts = await db.getProducts({
          costCenterId: input?.costCenterId,
          search: input?.search,
        });
        let filtered = allProducts;
        if (input?.classification) {
          filtered = filtered.filter((p) => p.classification === input.classification);
        }
        return filtered.map((p) => ({
          id: p.id,
          description: p.description,
          quantity: p.currentQuantity,
          minStock: p.minStock,
          maxStock: p.maxStock,
          classification: p.classification,
          localAlocacao: p.localAlocacao,
          costCenterId: p.costCenterId,
        }));
      }),

    movementsByPeriod: protectedProcedure
      .input(
        z.object({
          startDate: z.date(),
          endDate: z.date(),
          costCenterId: z.number().optional(),
          productId: z.number().optional(),
          type: z.enum(["entrada", "saida"]).optional(),
        })
      )
      .query(async ({ input }) => {
        return await db.getStockMovementsWithProducts({
          startDate: input.startDate,
          endDate: input.endDate,
          costCenterId: input.costCenterId,
          productId: input.productId,
          type: input.type,
        });
      }),

    spendingByCostCenter: protectedProcedure
      .input(
        z.object({
          startDate: z.date().optional(),
          endDate: z.date().optional(),
        })
      )
      .query(async ({ input }) => {
        return await db.getSpendingByCostCenter({
          startDate: input.startDate,
          endDate: input.endDate,
        });
      }),

    suggestedPurchases: protectedProcedure
      .input(
        z.object({
          classification: z.string().optional(),
          costCenterId: z.number().optional(),
          search: z.string().optional(),
        }).optional()
      )
      .query(async ({ input }) => {
        const allProducts = await db.getProducts({
          costCenterId: input?.costCenterId,
          search: input?.search,
        });
        // Filtrar apenas produtos de estoque (uso específico não entra em sugestões de compra)
        let filtered = allProducts.filter((p) => p.classification === "estoque");
        if (input?.classification) {
          filtered = filtered.filter((p) => p.classification === input.classification);
        }
        const below = filtered.filter((p) => p.currentQuantity <= p.minStock);
        // para limpar marcações antigas, considera todos os produtos abaixo do mínimo (sem filtros)
        const allBelow = (await db.getProducts({}))
          .filter((p) => p.classification === "estoque" && p.currentQuantity <= p.minStock)
          .map((p) => p.id);
        const { openOrders, marks } = await db.getPurchaseStatusForProducts(
          below.map((p) => p.id),
          allBelow
        );
        return below.map((p) => {
          const orders = openOrders.get(p.id) ?? [];
          const mark = marks.get(p.id);
          return {
            id: p.id,
            description: p.description,
            currentQuantity: p.currentQuantity,
            minStock: p.minStock,
            maxStock: p.maxStock,
            classification: p.classification,
            suggestedQuantity: p.maxStock - p.currentQuantity,
            purchase: orders.length
              ? {
                  kind: "order" as const,
                  orders: orders.map((o) => ({
                    id: o.orderId,
                    orderNumber: o.orderNumber,
                    quantity: o.quantity,
                    expectedDeliveryDate: o.expectedDeliveryDate,
                    supplier: o.supplierTradeName || o.supplierName,
                  })),
                  manual: mark ?? null,
                }
              : mark
                ? { kind: "manual" as const, orders: [], manual: mark }
                : null,
          };
        });
      }),

    markSuggestionPurchased: manageOrdersProcedure
      .input(z.object({ productId: z.number().int().positive(), note: z.string().max(255).optional() }))
      .mutation(async ({ input, ctx }) => db.markSuggestionPurchased(input.productId, ctx.user.id, input.note)),

    unmarkSuggestionPurchased: manageOrdersProcedure
      .input(z.object({ productId: z.number().int().positive() }))
      .mutation(async ({ input }) => db.unmarkSuggestionPurchased(input.productId)),

    consumptionByProduct: protectedProcedure
      .input(
        z.object({
          startDate: z.date().optional(),
          endDate: z.date().optional(),
          productId: z.number().optional(),
          costCenterId: z.number().optional(),
        }).optional()
      )
      .query(async ({ input }) => {
        return await db.getConsumptionByProduct({
          startDate: input?.startDate,
          endDate: input?.endDate,
          productId: input?.productId,
          costCenterId: input?.costCenterId,
        });
      }),

    exitRequestsBySector: protectedProcedure
      .input(
        z.object({
          startDate: z.date().optional(),
          endDate: z.date().optional(),
          status: z.string().optional(),
        }).optional()
      )
      .query(async ({ input }) => {
        return await db.getExitRequestsBySector({
          startDate: input?.startDate,
          endDate: input?.endDate,
          status: input?.status,
        });
      }),

    exitRequestsByCollaborator: protectedProcedure
      .input(
        z.object({
          startDate: z.date().optional(),
          endDate: z.date().optional(),
          sector: z.string().optional(),
        }).optional()
      )
      .query(async ({ input }) => {
        return await db.getExitRequestsByCollaborator({
          startDate: input?.startDate,
          endDate: input?.endDate,
          sector: input?.sector,
        });
      }),

    priceHistory: protectedProcedure
      .input(
        z.object({
          productId: z.number().optional(),
          startDate: z.date().optional(),
          endDate: z.date().optional(),
        }).optional()
      )
      .query(async ({ input }) => {
        return await db.getPriceHistory({
          productId: input?.productId,
          startDate: input?.startDate,
          endDate: input?.endDate,
        });
      }),

    productsWithoutMovement: protectedProcedure
      .input(
        z.object({
          startDate: z.date().optional(),
          endDate: z.date().optional(),
          classification: z.string().optional(),
        }).optional()
      )
      .query(async ({ input }) => {
        return await db.getProductsWithoutMovement({
          startDate: input?.startDate,
          endDate: input?.endDate,
          classification: input?.classification,
        });
      }),

    purchaseRequestsByStatus: protectedProcedure
      .input(
        z.object({
          startDate: z.date().optional(),
          endDate: z.date().optional(),
          sector: z.string().optional(),
        }).optional()
      )
      .query(async ({ input }) => {
        return await db.getPurchaseRequestsByStatus({
          startDate: input?.startDate,
          endDate: input?.endDate,
          sector: input?.sector,
        });
      }),
  }),

  // ============ DASHBOARD ============
  // ============ PURCHASE REQUESTS ============
  purchaseRequests: router({
    list: protectedProcedure
      .input(
        z.object({
          status: z.string().optional(),
          sector: z.string().optional(),
          priority: z.string().optional(),
          search: z.string().optional(),
          startDate: z.date().optional(),
          endDate: z.date().optional(),
        })
      )
      .query(async ({ input }) => {
        return await db.getPurchaseRequests(input);
      }),

    create: createRequestsProcedure
      .input(
        z.object({
          sector: z.string().min(1),
          costCenterId: z.number(),
          priority: z.enum(["baixa", "media", "alta", "urgente"]),
          desiredDate: z.string().optional(),
          observations: z.string().optional(),
          items: z.array(z.object({
            description: z.string().min(1),
            quantity: z.number().positive(),
            unit: z.string().min(1),
            estimatedValue: z.number().min(0),
            desiredBrand: z.string().optional(),
            suggestedSupplier: z.string().optional(),
            itemObservation: z.string().optional(),
            referenceLink: z.string().trim().max(1000).regex(/^https?:\/\/\S+$/i, "O link precisa começar com http:// ou https://").optional().or(z.literal("")),
          })).optional(),
        })
      )
      .mutation(async ({ input, ctx }) => {
        const { items, ...requestData } = input;
        const request = await db.createPurchaseRequest({
          ...requestData,
          requesterId: ctx.user.id,
        });

        // Save items if provided
        if (items && items.length > 0 && request.id) {
          for (const item of items) {
            await db.createPurchaseRequestItem({
              requestId: request.id,
              description: item.description,
              quantity: item.quantity,
              unit: item.unit,
              estimatedValue: item.estimatedValue,
              desiredBrand: item.desiredBrand,
              suggestedSupplier: item.suggestedSupplier,
              itemObservation: item.itemObservation,
              referenceLink: item.referenceLink || null,
            });
          }
        }

        return request;
      }),

    // Salva a edição da solicitação (dados e itens). Quem abriu, ou administrador/gerente/comprador.
    update: protectedProcedure
      .input(
        z.object({
          id: z.number(),
          sector: z.string().min(1),
          costCenterId: z.number(),
          priority: z.enum(["baixa", "media", "alta", "urgente"]),
          desiredDate: z.string().optional(),
          observations: z.string().optional(),
          items: z
            .array(
              z.object({
                description: z.string().min(1),
                quantity: z.number().positive(),
                unit: z.string().min(1),
                estimatedValue: z.number().min(0),
                desiredBrand: z.string().optional(),
                suggestedSupplier: z.string().optional(),
                itemObservation: z.string().optional(),
                referenceLink: z.string().trim().max(1000).regex(/^https?:\/\/\S+$/i, "O link precisa começar com http:// ou https://").optional().or(z.literal("")),
              })
            )
            .min(1, "Adicione pelo menos um item"),
        })
      )
      .mutation(async ({ input, ctx }) => {
        const request = await db.getPurchaseRequestById(input.id);
        if (!request) throw new TRPCError({ code: "NOT_FOUND", message: "Solicitação não encontrada" });
        const allowed =
          request.requesterId === ctx.user.id || ["admin", "gerente", "comprador"].includes(ctx.user.role);
        if (!allowed) throw new TRPCError({ code: "FORBIDDEN", message: "Só quem abriu a solicitação, o comprador ou a gerência podem editá-la" });
        const { id, items, ...header } = input;
        return await db.updatePurchaseRequest(id, header, items, ctx.user.id);
      }),

    getById: protectedProcedure.input(z.number()).query(async ({ input }) => {
      return await db.getPurchaseRequestWithDetails(input);
    }),

    updateStatus: updateRequestStatusProcedure
      .input(
        z.object({
          id: z.number(),
          newStatus: z.enum(REQUEST_STATUSES),
          observation: z.string().optional(),
        })
      )
      .mutation(async ({ input, ctx }) => {
        return await db.updatePurchaseRequestStatus(
          input.id,
          input.newStatus,
          ctx.user.id,
          input.observation
        );
      }),

    addItem: protectedProcedure
      .input(
        z.object({
          requestId: z.number(),
          productCode: z.string().optional(),
          description: z.string().min(1),
          quantity: z.number().positive(),
          unit: z.string().min(1),
          desiredBrand: z.string().optional(),
          suggestedSupplier: z.string().optional(),
          estimatedValue: z.number().min(0),
          itemObservation: z.string().optional(),
          referenceLink: z.string().trim().max(1000).regex(/^https?:\/\/\S+$/i, "O link precisa começar com http:// ou https://").optional().or(z.literal("")),
        })
      )
      .mutation(async ({ input }) => {
        return await db.createPurchaseRequestItem(input);
      }),

    removeItem: protectedProcedure
      .input(z.number())
      .mutation(async ({ input }) => {
        return await db.deletePurchaseRequestItem(input);
      }),

    delete: managerProcedure
      .input(z.number())
      .mutation(async ({ input }) => {
        return await db.deletePurchaseRequest(input);
      }),

    addComment: protectedProcedure
      .input(
        z.object({
          requestId: z.number(),
          message: z.string().min(1),
        })
      )
      .mutation(async ({ input, ctx }) => {
        return await db.addPurchaseRequestComment({
          ...input,
          userId: ctx.user.id,
        });
      }),

    getComments: protectedProcedure
      .input(z.number())
      .query(async ({ input }) => {
        return await db.getPurchaseRequestComments(input);
      }),

    stats: protectedProcedure
      .input(
        z.object({
          startDate: z.date().optional(),
          endDate: z.date().optional(),
        })
      )
      .query(async ({ input }) => {
        return await db.getPurchaseRequestsStats(input);
      }),

    // Anexo (PDF ou foto) enviado em base64; fica guardado no próprio banco
    uploadAttachment: protectedProcedure
      .input(
        z.object({
          requestId: z.number(),
          fileName: z.string().min(1).max(255),
          mimeType: z.string().max(100),
          base64: z.string().min(1).max(25_000_000),
        })
      )
      .mutation(async ({ input, ctx }) => {
        if (ctx.user.role === "user") {
          throw new TRPCError({ code: "FORBIDDEN", message: "Seu perfil só pode consultar" });
        }
        const mime = input.mimeType.toLowerCase();
        if (!db.ALLOWED_FILE_TYPES[mime]) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Envie apenas PDF ou foto (JPG, PNG, WEBP, GIF ou HEIC)." });
        }
        const content = Buffer.from(input.base64, "base64");
        if (content.length === 0) throw new TRPCError({ code: "BAD_REQUEST", message: "Arquivo vazio." });
        if (content.length > db.MAX_FILE_BYTES) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Arquivo muito grande: o limite é 15 MB." });
        }
        const fileName = input.fileName.replace(/[\\/\r\n"]/g, "_").slice(0, 255);
        return await db.addPurchaseRequestFile({
          requestId: input.requestId,
          fileName,
          mimeType: mime,
          content,
          uploadedBy: ctx.user.id,
        });
      }),

    getAttachments: protectedProcedure
      .input(z.number())
      .query(async ({ input }) => {
        return await db.getPurchaseRequestAttachments(input);
      }),

    deleteAttachment: protectedProcedure
      .input(z.number())
      .mutation(async ({ input, ctx }) => {
        if (ctx.user.role === "user") {
          throw new TRPCError({ code: "FORBIDDEN", message: "Seu perfil só pode consultar" });
        }
        return await db.deletePurchaseRequestAttachment(input, ctx.user.id);
      }),
  }),
  dashboard: router({
    summary: protectedProcedure.query(async () => {
      const products = await db.getProducts();
      const belowMinStock = await db.getProductsBelowMinStock();

      const totalQuantity = products.reduce(
        (sum, p) => sum + p.currentQuantity,
        0
      );

      const totalValue = 0; // unitValue removed from products

      return {
        totalProducts: products.length,
        totalQuantity,
        totalValue,
        productsBelowMinStock: belowMinStock.length,
      };
    }),

    recentMovements: protectedProcedure.query(async () => {
      const movements = await db.getStockMovements();
      return movements.slice(0, 10);
    }),
  }),

  // ============ REQUISIÇÕES DE SAÍDA ============
  exitRequests: router({
    list: protectedProcedure
      .input(
        z.object({
          status: z.string().optional(),
          sector: z.string().optional(),
          search: z.string().optional(),
        }).optional()
      )
      .query(async ({ input }) => {
        return db.getExitRequests(input || {});
      }),

    create: createExitRequestsProcedure
      .input(
        z.object({
          sector: z.string().min(1),
          collaboratorName: z.string().min(1),
          expectedDate: z.string().optional(),
          observations: z.string().optional(),
          items: z.array(
            z.object({
              productId: z.number(),
              quantityRequested: z.number().positive(),
              itemObservation: z.string().optional(),
            })
          ).min(1),
        })
      )
      .mutation(async ({ ctx, input }) => {
        return db.createExitRequest({
          supervisorId: ctx.user.id,
          sector: input.sector,
          collaboratorName: input.collaboratorName,
          expectedDate: input.expectedDate,
          observations: input.observations,
          items: input.items,
        });
      }),

    getById: protectedProcedure
      .input(z.object({ id: z.number() }))
      .query(async ({ input }) => {
        return db.getExitRequestById(input.id);
      }),

    markItemDelivered: handleStockProcedure
      .input(
        z.object({
          itemId: z.number(),
          quantityDelivered: z.number().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        return db.markExitRequestItemAsDelivered(
          input.itemId,
          ctx.user.id,
          input.quantityDelivered
        );
      }),

    delete: manageExitRequestsProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        return db.deleteExitRequest(input.id);
      }),

    cancel: manageExitRequestsProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ ctx, input }) => {
      return db.cancelExitRequest(input.id, ctx.user.id);
      }),
  }),


  // ============ GESTÃO PATRIMONIAL ============
  assets: router({
    // Dashboard
    dashboard: protectedProcedure.query(async () => {
      return await assetDb.getAssetDashboardStats();
    }),

    // CRUD Patrimônios
    list: protectedProcedure
      .input(z.object({
        search: z.string().optional(),
        categoryId: z.number().optional(),
        locationId: z.number().optional(),
        status: z.string().optional(),
        conservationState: z.string().optional(),
        responsibleId: z.number().optional(),
        supplierId: z.number().optional(),
      }).optional())
      .query(async ({ input }) => {
        return await assetDb.getAssets(input || {});
      }),

    getById: protectedProcedure
      .input(z.object({ id: z.number() }))
      .query(async ({ input }) => {
        const asset = await assetDb.getAssetById(input.id);
        if (!asset) throw new TRPCError({ code: "NOT_FOUND", message: "Patrimônio não encontrado" });
        return asset;
      }),

    create: protectedProcedure
      .input(z.object({
        description: z.string().min(1),
        categoryId: z.number().optional(),
        subcategoryId: z.number().optional(),
        brand: z.string().optional(),
        model: z.string().optional(),
        serialNumber: z.string().optional(),
        manufacturerId: z.string().optional(),
        barcode: z.string().optional(),
        status: z.string().optional(),
        conservationState: z.string().optional(),
        locationId: z.number().optional(),
        responsibleId: z.number().optional(),
        sectorId: z.number().optional(),
        acquisitionDate: z.string().optional(),
        entryDate: z.string().optional(),
        acquisitionValue: z.string().optional(),
        currentValue: z.string().optional(),
        supplierId: z.number().optional(),
        invoiceNumber: z.string().optional(),
        invoiceSeries: z.string().optional(),
        orderNumber: z.string().optional(),
        acquisitionType: z.string().optional(),
        warrantyMonths: z.number().optional(),
        warrantyStart: z.string().optional(),
        warrantyEnd: z.string().optional(),
        photoUrl: z.string().optional(),
        observations: z.string().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        const asset = await assetDb.createAsset({
          ...input,
          createdBy: ctx.user.id,
          updatedBy: ctx.user.id,
        });
        await assetDb.createAssetHistoryRecord({
          assetId: asset.id,
          userId: ctx.user.id,
          eventType: "criacao",
          description: `Patrimônio "${input.description}" cadastrado`,
        });
        return asset;
      }),

    update: protectedProcedure
      .input(z.object({
        id: z.number(),
        description: z.string().optional(),
        categoryId: z.number().optional(),
        subcategoryId: z.number().optional(),
        brand: z.string().optional(),
        model: z.string().optional(),
        serialNumber: z.string().optional(),
        manufacturerId: z.string().optional(),
        barcode: z.string().optional(),
        status: z.string().optional(),
        conservationState: z.string().optional(),
        locationId: z.number().optional(),
        responsibleId: z.number().optional(),
        sectorId: z.number().optional(),
        acquisitionDate: z.string().optional(),
        entryDate: z.string().optional(),
        acquisitionValue: z.string().optional(),
        currentValue: z.string().optional(),
        supplierId: z.number().optional(),
        invoiceNumber: z.string().optional(),
        invoiceSeries: z.string().optional(),
        orderNumber: z.string().optional(),
        acquisitionType: z.string().optional(),
        warrantyMonths: z.number().optional(),
        warrantyStart: z.string().optional(),
        warrantyEnd: z.string().optional(),
        photoUrl: z.string().optional(),
        observations: z.string().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        const { id, ...data } = input;
        const previous = await assetDb.getAssetById(id);
        const updated = await assetDb.updateAsset(id, { ...data, updatedBy: ctx.user.id });
        await assetDb.createAssetHistoryRecord({
          assetId: id,
          userId: ctx.user.id,
          eventType: "alteracao",
          description: `Patrimônio atualizado`,
          previousData: JSON.stringify(previous),
          newData: JSON.stringify(data),
        });
        return updated;
      }),

    // Movimentações
    getMovements: protectedProcedure
      .input(z.object({ assetId: z.number().optional() }).optional())
      .query(async ({ input }) => {
        return await assetDb.getAssetMovements(input?.assetId);
      }),

    createMovement: protectedProcedure
      .input(z.object({
        assetId: z.number(),
        originLocationId: z.number().optional(),
        destinationLocationId: z.number().optional(),
        previousResponsibleId: z.number().optional(),
        newResponsibleId: z.number().optional(),
        type: z.string(),
        reason: z.string().optional(),
        movementDate: z.string(),
        observations: z.string().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        const result = await assetDb.createAssetMovement({ ...input, userId: ctx.user.id });
        // Update asset location/responsible if applicable
        const updateData: any = {};
        if (input.destinationLocationId) updateData.locationId = input.destinationLocationId;
        if (input.newResponsibleId) updateData.responsibleId = input.newResponsibleId;
        if (Object.keys(updateData).length > 0) {
          await assetDb.updateAsset(input.assetId, updateData);
        }
        await assetDb.createAssetHistoryRecord({
          assetId: input.assetId,
          userId: ctx.user.id,
          eventType: "movimentacao",
          description: `Movimentação: ${input.type}`,
          newData: JSON.stringify(input),
        });
        return result;
      }),

    // Controle de retirada e devolução de ferramentas
    tools: router({
      summary: protectedProcedure.query(async () => {
        return await toolLoansDb.getToolLoanSummary();
      }),

      available: protectedProcedure
        .input(z.object({ search: z.string().optional() }).optional())
        .query(async ({ input }) => {
          return await toolLoansDb.getAvailableTools(input?.search);
        }),

      loans: protectedProcedure
        .input(z.object({
          search: z.string().optional(),
          status: z.enum(["pendente", "devolvido"]).optional(),
          collaborator: z.string().optional(),
          startDate: z.string().optional(),
          endDate: z.string().optional(),
          assetId: z.number().optional(),
        }).optional())
        .query(async ({ input }) => {
          return await toolLoansDb.getToolLoans({
            ...input,
            startDate: input?.startDate ? new Date(`${input.startDate}T00:00:00`) : undefined,
            endDate: input?.endDate ? new Date(`${input.endDate}T23:59:59`) : undefined,
          });
        }),

      checkout: protectedProcedure
        .input(z.object({
          assetId: z.number().int().positive(),
          collaboratorName: z.string().trim().min(2, "Informe o colaborador responsável"),
          collaboratorSector: z.string().trim().optional(),
          expectedReturnDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data prevista inválida"),
          withdrawalNotes: z.string().trim().optional(),
          conditionAtWithdrawal: z.enum(["novo", "excelente", "bom", "regular", "ruim", "inservivel"]).optional(),
        }))
        .mutation(async ({ input, ctx }) => {
          return await toolLoansDb.checkoutTool({ ...input, userId: ctx.user.id });
        }),

      return: protectedProcedure
        .input(z.object({
          loanId: z.number().int().positive(),
          returnNotes: z.string().trim().optional(),
          conditionAtReturn: z.enum(["novo", "excelente", "bom", "regular", "ruim", "inservivel"]).optional(),
        }))
        .mutation(async ({ input, ctx }) => {
          return await toolLoansDb.returnTool({ ...input, userId: ctx.user.id });
        }),
    }),

    // Manutenções
    getMaintenances: protectedProcedure
      .input(z.object({ assetId: z.number().optional() }).optional())
      .query(async ({ input }) => {
        return await assetDb.getAssetMaintenances(input?.assetId);
      }),

    createMaintenance: protectedProcedure
      .input(z.object({
        assetId: z.number(),
        type: z.string(),
        openDate: z.string(),
        problem: z.string().optional(),
        provider: z.string().optional(),
        technician: z.string().optional(),
        observations: z.string().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        const result = await assetDb.createAssetMaintenance({ ...input, createdBy: ctx.user.id });
        await assetDb.updateAsset(input.assetId, { status: "em_manutencao" });
        await assetDb.createAssetHistoryRecord({
          assetId: input.assetId,
          userId: ctx.user.id,
          eventType: "manutencao",
          description: `Manutenção ${input.type} aberta`,
        });
        return result;
      }),

    updateMaintenance: protectedProcedure
      .input(z.object({
        id: z.number(),
        status: z.string().optional(),
        returnDate: z.string().optional(),
        diagnosis: z.string().optional(),
        servicePerformed: z.string().optional(),
        replacedParts: z.string().optional(),
        laborCost: z.string().optional(),
        partsCost: z.string().optional(),
        totalCost: z.string().optional(),
        nextMaintenance: z.string().optional(),
        observations: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        const { id, ...data } = input;
        return await assetDb.updateAssetMaintenance(id, data);
      }),

    // Documentos
    getDocuments: protectedProcedure
      .input(z.object({ assetId: z.number() }))
      .query(async ({ input }) => {
        return await assetDb.getAssetDocuments(input.assetId);
      }),

    createDocument: protectedProcedure
      .input(z.object({
        assetId: z.number(),
        type: z.string(),
        name: z.string(),
        fileUrl: z.string(),
        documentDate: z.string().optional(),
        observation: z.string().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        return await assetDb.createAssetDocument({ ...input, userId: ctx.user.id });
      }),

    deleteDocument: protectedProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        return await assetDb.deleteAssetDocument(input.id);
      }),

    // Histórico
    getHistory: protectedProcedure
      .input(z.object({ assetId: z.number() }))
      .query(async ({ input }) => {
        return await assetDb.getAssetHistory(input.assetId);
      }),

    // Responsabilidades
    getResponsibilities: protectedProcedure
      .input(z.object({ assetId: z.number() }))
      .query(async ({ input }) => {
        return await assetDb.getAssetResponsibilities(input.assetId);
      }),

    createResponsibility: protectedProcedure
      .input(z.object({
        assetId: z.number(),
        responsibleId: z.number(),
        sectorId: z.number().optional(),
        startDate: z.string(),
        observation: z.string().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        return await assetDb.createAssetResponsibility({ ...input, createdBy: ctx.user.id });
      }),

    // Baixa
    dispose: protectedProcedure
      .input(z.object({
        assetId: z.number(),
        type: z.string(),
        reason: z.string(),
        disposalDate: z.string(),
        disposalValue: z.string().optional(),
        observations: z.string().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        await assetDb.createAssetDisposal({
          ...input,
          authorizedBy: ctx.user.id,
          executedBy: ctx.user.id,
        });
        await assetDb.updateAsset(input.assetId, { status: "baixado" });
        await assetDb.createAssetHistoryRecord({
          assetId: input.assetId,
          userId: ctx.user.id,
          eventType: "baixa",
          description: `Patrimônio baixado: ${input.type} - ${input.reason}`,
        });
        return { success: true };
      }),

    // Categorias
    categories: router({
      list: protectedProcedure.query(async () => {
        return await assetDb.getAssetCategories();
      }),
      create: protectedProcedure
        .input(z.object({ name: z.string(), description: z.string().optional(), parentId: z.number().optional() }))
        .mutation(async ({ input }) => {
          return await assetDb.createAssetCategory(input);
        }),
      update: protectedProcedure
        .input(z.object({ id: z.number(), name: z.string().optional(), description: z.string().optional(), parentId: z.number().optional(), isActive: z.boolean().optional() }))
        .mutation(async ({ input }) => {
          const { id, ...data } = input;
          return await assetDb.updateAssetCategory(id, data);
        }),
      delete: managerProcedure
        .input(z.object({ id: z.number() }))
        .mutation(async ({ input }) => {
          return await assetDb.deleteAssetCategory(input.id);
        }),
    }),

    // Localizações
    locations: router({
      list: protectedProcedure.query(async () => {
        return await assetDb.getAssetLocations();
      }),
      create: protectedProcedure
        .input(z.object({ name: z.string(), description: z.string().optional(), parentId: z.number().optional(), type: z.string().optional() }))
        .mutation(async ({ input }) => {
          return await assetDb.createAssetLocation(input);
        }),
      update: protectedProcedure
        .input(z.object({ id: z.number(), name: z.string().optional(), description: z.string().optional(), parentId: z.number().optional(), type: z.string().optional(), isActive: z.boolean().optional() }))
        .mutation(async ({ input }) => {
          const { id, ...data } = input;
          return await assetDb.updateAssetLocation(id, data);
        }),
      delete: managerProcedure
        .input(z.object({ id: z.number() }))
        .mutation(async ({ input }) => {
          return await assetDb.deleteAssetLocation(input.id);
        }),
    }),

    // Inventários
    inventories: router({
      list: protectedProcedure.query(async () => {
        return await assetDb.getAssetInventories();
      }),
      getById: protectedProcedure
        .input(z.object({ id: z.number() }))
        .query(async ({ input }) => {
          return await assetDb.getAssetInventoryById(input.id);
        }),
      create: protectedProcedure
        .input(z.object({
          name: z.string(),
          startDate: z.string(),
          expectedEndDate: z.string().optional(),
          observations: z.string().optional(),
        }))
        .mutation(async ({ input, ctx }) => {
          const code = `INV-${Date.now().toString(36).toUpperCase()}`;
          return await assetDb.createAssetInventory({ ...input, code, responsibleId: ctx.user.id });
        }),
      update: protectedProcedure
        .input(z.object({ id: z.number(), status: z.string().optional(), completionDate: z.string().optional(), observations: z.string().optional() }))
        .mutation(async ({ input }) => {
          const { id, ...data } = input;
          return await assetDb.updateAssetInventory(id, data);
        }),
      getItems: protectedProcedure
        .input(z.object({ inventoryId: z.number() }))
        .query(async ({ input }) => {
          return await assetDb.getAssetInventoryItems(input.inventoryId);
        }),
      checkItem: protectedProcedure
        .input(z.object({
          id: z.number(),
          checkStatus: z.string(),
          foundLocationId: z.number().optional(),
          foundState: z.string().optional(),
          observation: z.string().optional(),
          photoUrl: z.string().optional(),
        }))
        .mutation(async ({ input, ctx }) => {
          const { id, ...data } = input;
          return await assetDb.updateAssetInventoryItem(id, { ...data, checkedBy: ctx.user.id, checkedAt: new Date() });
        }),
    }),
  }),
});
export type AppRouter = typeof appRouter;
