import { randomUUID } from "node:crypto";
import { resolveOrderPayments, type OrderPayment } from "@shared/orderPayments";
import { calcOrderTotals, formatOrderNumber, itemTotal } from "@shared/orderTotals";
import { eq, and, gte, lte, like, desc, asc, gt, sql, or, count, sum, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import {
  users,
  costCenters,
  products,
  stockMovements,
  suppliers,
  purchaseOrders,
  purchaseOrderItems,
  purchaseOrderInstallments,
  files,
  purchaseRequests,
  purchaseRequestItems,
  purchaseRequestHistory,
  purchaseRequestAttachments,
  storedFiles,
  purchaseSuggestionMarks,
  purchaseRequestComments,
  exitRequests,
  exitRequestItems,
  exitRequestHistory,
} from "../drizzle/schema";
import { TRPCError } from "@trpc/server";

let _db: ReturnType<typeof drizzle> | null = null;

export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = drizzle(process.env.DATABASE_URL);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

// ============ USER OPERATIONS ============

export type PublicUser = Omit<typeof users.$inferSelect, "passwordHash">;

export function toPublicUser<T extends { passwordHash?: string | null }>(user: T): Omit<T, "passwordHash"> {
  const { passwordHash: _ignored, ...rest } = user;
  return rest;
}

export async function getUserByEmail(email: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db
    .select()
    .from(users)
    .where(eq(users.email, email.trim().toLowerCase()))
    .limit(1);
  return result[0];
}

export async function listUsers() {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select().from(users).orderBy(asc(users.name));
  return rows.map(toPublicUser);
}

export async function createLocalUser(data: {
  name: string;
  email: string;
  passwordHash: string;
  role: "user" | "supervisor" | "comprador" | "almoxarifado" | "almoxarife" | "gerente" | "admin";
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const email = data.email.trim().toLowerCase();
  if (await getUserByEmail(email)) {
    throw new TRPCError({ code: "CONFLICT", message: "Já existe um usuário com esse e-mail" });
  }
  await db.insert(users).values({
    openId: `local:${randomUUID()}`,
    name: data.name.trim(),
    email,
    loginMethod: "senha",
    passwordHash: data.passwordHash,
    role: data.role,
    isActive: true,
  });
}

export async function updateUserById(
  id: number,
  data: { name?: string; role?: "user" | "supervisor" | "comprador" | "almoxarifado" | "almoxarife" | "gerente" | "admin"; isActive?: boolean; passwordHash?: string }
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  if (Object.keys(data).length === 0) return;
  await db.update(users).set(data).where(eq(users.id, id));
}

export async function touchLastSignedIn(id: number) {
  const db = await getDb();
  if (!db) return;
  await db.update(users).set({ lastSignedIn: new Date() }).where(eq(users.id, id));
}

export async function countActiveAdmins() {
  const db = await getDb();
  if (!db) return 0;
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, "admin"), eq(users.isActive, true)));
  return rows.length;
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get user: database not available");
    return undefined;
  }

  const result = await db
    .select()
    .from(users)
    .where(eq(users.openId, openId))
    .limit(1);

  return result.length > 0 ? result[0] : undefined;
}

export async function getUserById(id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

// ============ COST CENTER OPERATIONS ============

export async function createCostCenter(data: {
  name: string;
  description?: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(costCenters).values({
    name: data.name,
    description: data.description,
  });

  return result;
}

export async function getCostCenters() {
  const db = await getDb();
  if (!db) return [];

  return await db.select().from(costCenters).where(eq(costCenters.isActive, true));
}

export async function getCostCenterById(id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db
    .select()
    .from(costCenters)
    .where(eq(costCenters.id, id))
    .limit(1);

  return result.length > 0 ? result[0] : undefined;
}

export async function updateCostCenter(
  id: number,
  data: { name?: string; description?: string; isActive?: boolean }
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return await db.update(costCenters).set(data).where(eq(costCenters.id, id));
}

// ============ PRODUCT OPERATIONS ============

export async function createProduct(data: {
  description: string;
  localAlocacao?: string;
  classification?: "estoque" | "uso_especifico";
  minStock: number;
  maxStock: number;
  minStockEstoque?: number;
  minStockUsoEspecifico?: number;
  costCenterId: number;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return await db.insert(products).values({
    description: data.description,
    localAlocacao: data.localAlocacao || null,
    classification: data.classification || "estoque",
    minStock: data.minStock,
    maxStock: data.maxStock,
    minStockEstoque: data.minStockEstoque || 5,
    minStockUsoEspecifico: data.minStockUsoEspecifico || 2,
    costCenterId: data.costCenterId,
    currentQuantity: 0,
  });
}

/** Cadastra o produto e já lança a entrada inicial nas movimentações (numa transação só). */
export async function createProductWithInitialStock(
  data: Parameters<typeof createProduct>[0],
  initial: { quantity: number; pricePerUnit?: number; lote?: string; userId: number }
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return await db.transaction(async (tx) => {
    const res: any = await tx.insert(products).values({
      description: data.description,
      localAlocacao: data.localAlocacao || null,
      classification: data.classification || "estoque",
      minStock: data.minStock,
      maxStock: data.maxStock,
      minStockEstoque: data.minStockEstoque || 5,
      minStockUsoEspecifico: data.minStockUsoEspecifico || 2,
      costCenterId: data.costCenterId,
      currentQuantity: initial.quantity,
    });
    const header = Array.isArray(res) ? res[0] : res;
    const productId = Number(header?.insertId);
    if (!productId) throw new Error("Não foi possível cadastrar o produto");
    await tx.insert(stockMovements).values({
      productId,
      type: "entrada",
      quantity: initial.quantity,
      costCenterId: data.costCenterId,
      userId: initial.userId,
      lote: initial.lote || null,
      pricePerUnit: initial.pricePerUnit === undefined ? undefined : String(initial.pricePerUnit),
      notes: "Entrada inicial no cadastro do produto",
    });
    return { productId };
  });
}

export async function getProducts(filters?: {
  costCenterId?: number;
  search?: string;
}) {
  const db = await getDb();
  if (!db) return [];

  let conditions: any[] = [];

  if (filters?.costCenterId) {
    conditions.push(eq(products.costCenterId, filters.costCenterId));
  }

  if (filters?.search) {
    conditions.push(like(products.description, `%${filters.search}%`));
  }

  if (conditions.length === 0) {
    return await db.select().from(products).orderBy(asc(products.description));
  }

  return await db
    .select()
    .from(products)
    .where(and(...conditions))
    .orderBy(asc(products.description));
}

export async function getProductById(id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(products).where(eq(products.id, id)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function updateProduct(
  id: number,
  data: {
    description?: string;
    localAlocacao?: string;
    classification?: "estoque" | "uso_especifico";
    minStock?: number;
    maxStock?: number;
    minStockEstoque?: number;
    minStockUsoEspecifico?: number;
    costCenterId?: number;
  }
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return await db.update(products).set(data).where(eq(products.id, id));
}

export async function updateProductQuantity(id: number, quantity: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return await db
    .update(products)
    .set({ currentQuantity: quantity })
    .where(eq(products.id, id));
}

export async function deleteProduct(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return await db.delete(products).where(eq(products.id, id));
}

export async function getProductsBelowMinStock() {
  const db = await getDb();
  if (!db) return [];

  return await db
    .select()
    .from(products)
    .where(
      and(
        eq(products.classification, "estoque"),
        lte(products.currentQuantity, products.minStock),
        gt(products.minStock, 0)
      )
    );
}

export function isProductBelowMinAlert(
  product: typeof products.$inferSelect
): boolean {
  if (product.classification === "estoque") {
    return product.currentQuantity <= product.minStockEstoque;
  }
  // uso específico: só alerta se tiver um mínimo definido (os criados pela ordem de compra ficam com 0)
  const minLimit = product.minStockUsoEspecifico ?? 0;
  return minLimit > 0 && product.currentQuantity <= minLimit;
}

export async function getProductsBelowMinAlert() {
  const db = await getDb();
  if (!db) return [];

  const allProducts = await db.select().from(products);
  return allProducts.filter(isProductBelowMinAlert);
}

// ============ STOCK MOVEMENT OPERATIONS ============

export async function getStockMovements(filters?: {
  productId?: number;
  costCenterId?: number;
  type?: "entrada" | "saida";
  startDate?: Date;
  endDate?: Date;
}) {
  const db = await getDb();
  if (!db) return [];

  let conditions: any[] = [];

  if (filters?.productId) {
    conditions.push(eq(stockMovements.productId, filters.productId));
  }

  if (filters?.costCenterId) {
    conditions.push(eq(stockMovements.costCenterId, filters.costCenterId));
  }

  if (filters?.type) {
    conditions.push(eq(stockMovements.type, filters.type));
  }

  if (filters?.startDate) {
    conditions.push(gte(stockMovements.createdAt, filters.startDate));
  }

  if (filters?.endDate) {
    conditions.push(lte(stockMovements.createdAt, filters.endDate));
  }

  if (conditions.length === 0) {
    return await db.select().from(stockMovements).orderBy(desc(stockMovements.createdAt));
  }

  return await db
    .select()
    .from(stockMovements)
    .where(and(...conditions))
    .orderBy(desc(stockMovements.createdAt));
}

const movementEffect = (type: "entrada" | "saida", quantity: number) =>
  type === "entrada" ? quantity : -quantity;

/** Arredonda quantidades a 4 casas (evita sobras como 0,30000000000000004). */
const q4 = (n: number) => Math.round((Number(n) || 0) * 10000) / 10000;

const fmtQty = (n: number) => q4(n).toLocaleString("pt-BR", { maximumFractionDigits: 4 });

function insufficientStock(current: number, needed: number) {
  return new TRPCError({
    code: "BAD_REQUEST",
    message: `Estoque insuficiente: saldo atual ${fmtQty(current)}, necessário ${fmtQty(needed)}.`,
  });
}

/** Registra uma movimentação e atualiza o saldo do produto na mesma transação (com trava na linha do produto). */
export async function applyStockMovement(data: {
  productId: number;
  type: "entrada" | "saida";
  quantity: number;
  costCenterId: number;
  userId: number;
  lote?: string;
  pricePerUnit?: string | number;
  notes?: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return await db.transaction(async (tx) => {
    const [product] = await tx.select().from(products).where(eq(products.id, data.productId)).for("update");
    if (!product) throw new TRPCError({ code: "NOT_FOUND", message: "Produto não encontrado" });

    const newQuantity = q4(product.currentQuantity + movementEffect(data.type, data.quantity));
    if (newQuantity < 0) throw insufficientStock(product.currentQuantity, data.quantity);

    await tx.insert(stockMovements).values({
      productId: data.productId,
      type: data.type,
      quantity: data.quantity,
      costCenterId: data.costCenterId,
      userId: data.userId,
      lote: data.lote,
      pricePerUnit: data.pricePerUnit === undefined ? undefined : String(data.pricePerUnit),
      notes: data.notes,
    });
    await tx.update(products).set({ currentQuantity: newQuantity }).where(eq(products.id, product.id));
    return { newQuantity };
  });
}

/** Edita uma movimentação e corrige o saldo do produto junto. */
export async function updateStockMovementSafe(
  id: number,
  data: { quantity?: number; lote?: string; pricePerUnit?: string | number; notes?: string }
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return await db.transaction(async (tx) => {
    const [movement] = await tx.select().from(stockMovements).where(eq(stockMovements.id, id)).for("update");
    if (!movement) throw new TRPCError({ code: "NOT_FOUND", message: "Movimentação não encontrada" });
    const [product] = await tx.select().from(products).where(eq(products.id, movement.productId)).for("update");
    if (!product) throw new TRPCError({ code: "NOT_FOUND", message: "Produto não encontrado" });

    const newMovementQty = data.quantity ?? movement.quantity;
    const newBalance = q4(
      product.currentQuantity -
        movementEffect(movement.type, movement.quantity) +
        movementEffect(movement.type, newMovementQty)
    );
    if (newBalance < 0) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Essa alteração deixaria o estoque negativo (${newBalance}). Ajuste a quantidade.`,
      });
    }

    const updateData: Record<string, unknown> = {};
    if (data.quantity !== undefined) updateData.quantity = data.quantity;
    if (data.lote !== undefined) updateData.lote = data.lote;
    if (data.pricePerUnit !== undefined) updateData.pricePerUnit = String(data.pricePerUnit);
    if (data.notes !== undefined) updateData.notes = data.notes;

    if (Object.keys(updateData).length > 0) {
      await tx.update(stockMovements).set(updateData).where(eq(stockMovements.id, id));
    }
    await tx.update(products).set({ currentQuantity: newBalance }).where(eq(products.id, product.id));
    return { newQuantity: newBalance };
  });
}

/** Exclui uma movimentação desfazendo o efeito dela no saldo do produto. */
export async function deleteStockMovementSafe(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return await db.transaction(async (tx) => {
    const [movement] = await tx.select().from(stockMovements).where(eq(stockMovements.id, id)).for("update");
    if (!movement) throw new TRPCError({ code: "NOT_FOUND", message: "Movimentação não encontrada" });
    const [product] = await tx.select().from(products).where(eq(products.id, movement.productId)).for("update");

    if (product) {
      const newBalance = q4(product.currentQuantity - movementEffect(movement.type, movement.quantity));
      if (newBalance < 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Não dá para excluir: essa entrada já foi consumida por saídas posteriores.",
        });
      }
      await tx.update(products).set({ currentQuantity: newBalance }).where(eq(products.id, product.id));
    }
    await tx.delete(stockMovements).where(eq(stockMovements.id, id));
    return { success: true };
  });
}

// ============ SUPPLIER OPERATIONS ============

export type SupplierInput = {
  cnpj: string;
  companyName: string;
  tradeName?: string | null;
  category?: string | null;
  contactName?: string | null;
  email?: string | null;
  phone?: string | null;
  website?: string | null;
  address?: string | null;
  cep?: string | null;
  city?: string | null;
  state?: string | null;
};

export async function createSupplier(data: SupplierInput) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.insert(suppliers).values(data);

  // Retornar o fornecedor criado
  return await db.select().from(suppliers).where(eq(suppliers.cnpj, data.cnpj)).limit(1);
}

export async function updateSupplier(
  id: number,
  data: Partial<Omit<SupplierInput, "cnpj">> & { isFavorite?: boolean; isActive?: boolean }
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  if (Object.keys(data).length === 0) return;
  await db.update(suppliers).set(data).where(eq(suppliers.id, id));
}

export async function getSuppliers() {
  const db = await getDb();
  if (!db) return [];

  return await db.select().from(suppliers).where(eq(suppliers.isActive, true));
}

export async function getSupplierById(id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db
    .select()
    .from(suppliers)
    .where(eq(suppliers.id, id))
    .limit(1);

  return result.length > 0 ? result[0] : undefined;
}

export async function getSupplierByCnpj(cnpj: string) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db
    .select()
    .from(suppliers)
    .where(eq(suppliers.cnpj, cnpj))
    .limit(1);

  return result.length > 0 ? result[0] : undefined;
}

// ============ PURCHASE ORDER OPERATIONS ============

/** Próximo número da sequência do ano (OC-2026-001, 002...). Ignora números digitados à mão que fujam do padrão. */
async function nextOrderNumber(db: NonNullable<Awaited<ReturnType<typeof getDb>>>): Promise<string> {
  const year = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric" }).format(new Date()));
  const prefix = `OC-${year}-`;
  const [row] = await db
    .select({ last: sql<number | null>`MAX(CAST(SUBSTRING(${purchaseOrders.orderNumber}, ${prefix.length + 1}) AS UNSIGNED))` })
    .from(purchaseOrders)
    .where(sql`${purchaseOrders.orderNumber} REGEXP ${`^OC-${year}-[0-9]+$`}`);
  return formatOrderNumber(year, Number(row?.last ?? 0) + 1);
}

function isDuplicateKey(error: any): boolean {
  return [error, error?.cause].some((e) => e?.code === "ER_DUP_ENTRY" || e?.errno === 1062);
}

export async function createPurchaseOrder(data: {
  supplierId: number;
  costCenterId: number;
  requestedBy: number;
  paymentMethod: "a_vista" | "parcelado";
  installments?: number;
  totalValue: string | number;
  freightValue?: string | number;
  observations?: string;
  purchaseRequestId?: number | null;
  expectedDeliveryDate?: string | null;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  // Convert totalValue to number and ensure it's valid
  const totalValueNum = typeof data.totalValue === 'string' 
    ? parseFloat(data.totalValue) 
    : data.totalValue;

  if (isNaN(totalValueNum)) {
    throw new Error("Invalid totalValue: must be a valid number");
  }

  // Convert freightValue to number if provided
  let freightValueNum: number | undefined = undefined;
  if (data.freightValue !== undefined) {
    freightValueNum = typeof data.freightValue === 'string' 
      ? parseFloat(data.freightValue) 
      : data.freightValue;
    if (isNaN(freightValueNum)) {
      freightValueNum = 0;
    }
  }

  // O número é gerado aqui. Se duas ordens saírem ao mesmo tempo e pegarem o mesmo número,
  // o banco recusa a repetida (campo único) e tentamos de novo com o próximo.
  for (let attempt = 0; attempt < 5; attempt++) {
    const orderNumber = await nextOrderNumber(db);
    try {
      await db.insert(purchaseOrders).values({
        orderNumber,
        supplierId: data.supplierId,
        costCenterId: data.costCenterId,
        requestedBy: data.requestedBy,
        paymentMethod: data.paymentMethod,
        installments: data.installments,
        totalValue: totalValueNum.toString(),
        freightValue: freightValueNum !== undefined ? freightValueNum.toString() : '0.00',
        observations: data.observations,
        purchaseRequestId: data.purchaseRequestId ?? null,
        expectedDeliveryDate: data.expectedDeliveryDate || null,
      });
    } catch (error) {
      if (isDuplicateKey(error)) continue;
      throw error;
    }
    const inserted = await db.select().from(purchaseOrders).where(eq(purchaseOrders.orderNumber, orderNumber)).limit(1);
    return inserted[0];
  }
  throw new Error("Não foi possível gerar o número da ordem. Tente de novo.");
}

export async function getPurchaseOrders(filters?: {
  status?: string;
  costCenterId?: number;
  supplierId?: number;
  startDate?: Date;
  endDate?: Date;
}) {
  const db = await getDb();
  if (!db) return [];

  let conditions: any[] = [];

  if (filters?.status) {
    conditions.push(eq(purchaseOrders.status, filters.status as any));
  }

  if (filters?.costCenterId) {
    conditions.push(eq(purchaseOrders.costCenterId, filters.costCenterId));
  }

  if (filters?.supplierId) {
    conditions.push(eq(purchaseOrders.supplierId, filters.supplierId));
  }

  if (filters?.startDate) {
    conditions.push(gte(purchaseOrders.createdAt, filters.startDate));
  }

  if (filters?.endDate) {
    conditions.push(lte(purchaseOrders.createdAt, filters.endDate));
  }

  try {
    let query: any = db
      .select({
        id: purchaseOrders.id,
        orderNumber: purchaseOrders.orderNumber,
        supplierId: purchaseOrders.supplierId,
        supplierName: suppliers.companyName,
        supplierTradeName: suppliers.tradeName,
        supplierCNPJ: suppliers.cnpj,
        supplierEmail: suppliers.email,
        supplierPhone: suppliers.phone,
        supplierAddress: suppliers.address,
        supplierCity: suppliers.city,
        supplierState: suppliers.state,
        supplierCEP: suppliers.cep,
        costCenterId: purchaseOrders.costCenterId,
        status: purchaseOrders.status,
        totalValue: purchaseOrders.totalValue,
        freightValue: purchaseOrders.freightValue,
        createdAt: purchaseOrders.createdAt,
        paymentMethod: purchaseOrders.paymentMethod,
        installments: purchaseOrders.installments,
        observations: purchaseOrders.observations,
        paymentDueDate: purchaseOrders.paymentDueDate,
        paymentMethodDetail: purchaseOrders.paymentMethodDetail,
        firstInstallmentDate: purchaseOrders.firstInstallmentDate,
        installmentInterval: purchaseOrders.installmentInterval,
      })
      .from(purchaseOrders)
      .leftJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id));

    if (conditions.length > 0) {
      query = query.where(and(...conditions));
    }

    const ordersData = await query.orderBy(desc(purchaseOrders.createdAt));

    // Get items for each order
    const ordersWithItems = await Promise.all(
      ordersData.map(async (order: any) => {
        const items = await db
          .select({
            productId: purchaseOrderItems.productId,
            productName: purchaseOrderItems.productName,
            productDescription: products.description,
            quantity: purchaseOrderItems.quantity,
            unitValue: purchaseOrderItems.unitValue,
            subtotal: purchaseOrderItems.totalValue,
          })
          .from(purchaseOrderItems)
          .leftJoin(products, eq(purchaseOrderItems.productId, products.id))
          .where(eq(purchaseOrderItems.purchaseOrderId, order.id));

        const installmentRows = await db
          .select()
          .from(purchaseOrderInstallments)
          .where(eq(purchaseOrderInstallments.purchaseOrderId, order.id));

        return {
          ...order,
          payments: resolveOrderPayments(order, installmentRows),
          items: (items || []).map((item: any) => ({
            ...item,
            productName: item.productDescription || item.productName || "Produto sem nome",
          })),
        };
      })
    );

    return ordersWithItems;
  } catch (error) {
    console.error("Error fetching purchase orders:", error);
    return [];
  }
}

export async function getPurchaseOrderById(id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db
    .select()
    .from(purchaseOrders)
    .where(eq(purchaseOrders.id, id))
    .limit(1);

  if (result.length === 0) return undefined;
  const installmentRows = await db
    .select()
    .from(purchaseOrderInstallments)
    .where(eq(purchaseOrderInstallments.purchaseOrderId, id));
  return { ...result[0], payments: resolveOrderPayments(result[0], installmentRows) };
}

/**
 * Grava os vencimentos/parcelas da ordem (substitui os anteriores).
 * Vale para ordens novas e para as importadas do Manus.
 */
export async function setPurchaseOrderPayments(purchaseOrderId: number, payments: OrderPayment[]) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  if (payments.length === 0) return;
  await db.transaction(async (tx) => {
    await tx.delete(purchaseOrderInstallments).where(eq(purchaseOrderInstallments.purchaseOrderId, purchaseOrderId));
    await tx.insert(purchaseOrderInstallments).values(
      payments.map((p, i) => ({
        purchaseOrderId,
        installmentNumber: i + 1,
        dueDate: p.dueDate,
        value: (Math.round(p.value * 100) / 100).toFixed(2),
        paymentMethod: (p.paymentMethod || "").slice(0, 100),
      }))
    );
    await tx
      .update(purchaseOrders)
      .set({
        installments: payments.length,
        paymentDueDate: payments[0].dueDate,
        ...(payments[0].paymentMethod ? { paymentMethodDetail: payments[0].paymentMethod.slice(0, 255) } : {}),
      })
      .where(eq(purchaseOrders.id, purchaseOrderId));
  });
}

export type PurchaseOrderStatus = "solicitado" | "entregue" | "cancelada";

const normalizeName = (text: string) => text.trim().replace(/\s+/g, " ");

/**
 * Troca o status da ordem de compra.
 * - Para "entregue": dá entrada de cada item no estoque (cria o produto se ainda não existir).
 *   Itens marcados como "uso específico" não entram no saldo.
 * - Saindo de "entregue": desfaz as entradas feitas por esta ordem.
 * Tudo numa transação: ou acontece por completo, ou nada muda.
 */
export async function changePurchaseOrderStatus(id: number, newStatus: PurchaseOrderStatus, userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return await db.transaction(async (tx) => {
    const [order] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)).for("update");
    if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Ordem de compra não encontrada" });
    if (order.status === newStatus) return { status: newStatus, entriesApplied: 0, entriesReverted: 0 };

    const items = await tx
      .select()
      .from(purchaseOrderItems)
      .where(eq(purchaseOrderItems.purchaseOrderId, id))
      .orderBy(asc(purchaseOrderItems.id));

    let entriesApplied = 0;
    let entriesReverted = 0;

    if (newStatus === "entregue") {
      for (const item of items) {
        if (item.stockMovementId) continue; // já tem entrada: nunca duplica

        let productId = item.productId;
        let product = productId
          ? (await tx.select().from(products).where(eq(products.id, productId)).for("update"))[0]
          : undefined;

        // Uso específico: o item sempre vai para um cadastro classificado como "Uso específico"
        // (nunca soma no produto de estoque de mesmo nome) e fica no Almoxarifado até ser retirado.
        if (item.isSpecificUse && product && product.classification !== "uso_especifico") {
          product = undefined;
        }

        if (!product) {
          const name = normalizeName(item.productName ?? "");
          if (!name) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Há um item sem produto nem nome. Corrija a ordem antes de marcar como entregue." });
          }
          // evita duplicar: usa o produto de mesmo nome (e mesma classificação), se já existir
          const classification = item.isSpecificUse ? "uso_especifico" : "estoque";
          product = (
            await tx
              .select()
              .from(products)
              .where(
                item.isSpecificUse
                  ? and(sql`lower(trim(${products.description})) = ${name.toLowerCase()}`, eq(products.classification, "uso_especifico"))
                  : sql`lower(trim(${products.description})) = ${name.toLowerCase()}`
              )
              .limit(1)
              .for("update")
          )[0];
          if (!product) {
            const [created] = await tx
              .insert(products)
              .values({
                description: name,
                classification,
                localAlocacao: "Almoxarifado",
                costCenterId: order.costCenterId,
                currentQuantity: 0,
                // item de uso específico chega para um uso certo: não gera alerta de estoque baixo
                ...(item.isSpecificUse ? { minStock: 0, maxStock: 0, minStockUsoEspecifico: 0 } : {}),
              })
              .$returningId();
            product = (await tx.select().from(products).where(eq(products.id, created.id)).for("update"))[0];
          }
          productId = product.id;
          await tx.update(purchaseOrderItems).set({ productId }).where(eq(purchaseOrderItems.id, item.id));
        }

        const [movement] = await tx
          .insert(stockMovements)
          .values({
            productId: product.id,
            type: "entrada",
            quantity: item.quantity,
            costCenterId: order.costCenterId,
            userId,
            pricePerUnit: item.unitValue,
            notes: item.isSpecificUse
              ? `Entrada - Ordem de compra ${order.orderNumber} (uso específico, aguardando retirada no almoxarifado)`
              : `Entrada - Ordem de compra ${order.orderNumber}`,
          })
          .$returningId();
        await tx
          .update(products)
          .set({ currentQuantity: q4(product.currentQuantity + item.quantity) })
          .where(eq(products.id, product.id));
        await tx.update(purchaseOrderItems).set({ stockMovementId: movement.id }).where(eq(purchaseOrderItems.id, item.id));
        entriesApplied += 1;
      }
    } else if (order.status === "entregue") {
      for (const item of items) {
        if (!item.stockMovementId) continue;

        const [movement] = await tx.select().from(stockMovements).where(eq(stockMovements.id, item.stockMovementId)).for("update");
        if (movement) {
          const [product] = await tx.select().from(products).where(eq(products.id, movement.productId)).for("update");
          if (product) {
            const newBalance = q4(product.currentQuantity - movement.quantity);
            if (newBalance < 0) {
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: `Não dá para voltar o status: parte de "${product.description}" já saiu do estoque (saldo atual ${product.currentQuantity}, a entrada desta ordem foi de ${movement.quantity}).`,
              });
            }
            await tx.update(products).set({ currentQuantity: newBalance }).where(eq(products.id, product.id));
          }
          await tx.delete(stockMovements).where(eq(stockMovements.id, movement.id));
          entriesReverted += 1;
        }
        await tx.update(purchaseOrderItems).set({ stockMovementId: null }).where(eq(purchaseOrderItems.id, item.id));
      }
    }

    await tx
      .update(purchaseOrders)
      .set({ status: newStatus, stockAppliedAt: newStatus === "entregue" ? new Date() : null })
      .where(eq(purchaseOrders.id, id));

    if (order.purchaseRequestId) {
      const label = newStatus === "entregue" ? "entregue" : newStatus === "cancelada" ? "cancelada" : "voltou para Solicitado";
      await syncPurchaseRequestFromOrders(tx, order.purchaseRequestId, userId, `Ordem de compra ${order.orderNumber} ${label}.`);
    }

    return { status: newStatus, entriesApplied, entriesReverted };
  });
}

const fmtDateBR = (iso?: string | null) => {
  if (!iso) return "";
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso);
};

/**
 * Atualiza a solicitação de compra conforme as ordens ligadas a ela e registra no histórico:
 * - alguma ordem ativa (não cancelada) e nem todas entregues → "Aguardando entrega"
 * - todas as ordens ativas entregues → "Entregue"
 * - nenhuma ordem ativa (todas canceladas) → volta para "Em cotação"
 */
export async function syncPurchaseRequestFromOrders(executor: any, requestId: number, userId: number, event: string) {
  const [request] = await executor.select().from(purchaseRequests).where(eq(purchaseRequests.id, requestId)).limit(1);
  if (!request) return;
  const orders = await executor.select().from(purchaseOrders).where(eq(purchaseOrders.purchaseRequestId, requestId));
  const active = orders.filter((o: any) => o.status !== "cancelada");
  let next: string = request.status;
  if (active.length === 0) {
    if (request.status === "aguardando_entrega" || request.status === "entregue") next = "em_cotacao";
  } else if (active.every((o: any) => o.status === "entregue")) {
    next = "entregue";
  } else {
    next = "aguardando_entrega";
  }
  if (next !== request.status) {
    await executor.update(purchaseRequests).set({ status: next as any }).where(eq(purchaseRequests.id, requestId));
  }
  await executor.insert(purchaseRequestHistory).values({
    requestId,
    oldStatus: request.status,
    newStatus: next,
    changedBy: userId,
    observation: event,
  });
}

/** Chamada logo depois de criar uma ordem ligada a uma solicitação. */
export async function linkNewOrderToRequest(orderId: number, userId: number) {
  const db = await getDb();
  if (!db) return;
  const [order] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, orderId)).limit(1);
  if (!order?.purchaseRequestId) return;
  const [supplier] = await db.select().from(suppliers).where(eq(suppliers.id, order.supplierId)).limit(1);
  const parts = [`Ordem de compra ${order.orderNumber} gerada`];
  if (supplier) parts.push(`fornecedor ${supplier.companyName}`);
  if (order.expectedDeliveryDate) parts.push(`entrega prevista para ${fmtDateBR(order.expectedDeliveryDate)}`);
  await syncPurchaseRequestFromOrders(db, order.purchaseRequestId, userId, parts.join(" — ") + ".");
}

/** Registra no histórico da solicitação mudanças feitas na ordem (fornecedor, previsão de entrega). */
export async function noteOrderChangeOnRequest(orderId: number, userId: number, before: { supplierId: number; expectedDeliveryDate: string | null }) {
  const db = await getDb();
  if (!db) return;
  const [order] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, orderId)).limit(1);
  if (!order?.purchaseRequestId) return;
  const notes: string[] = [];
  if (order.supplierId !== before.supplierId) {
    const [supplier] = await db.select().from(suppliers).where(eq(suppliers.id, order.supplierId)).limit(1);
    notes.push(`fornecedor alterado para ${supplier?.companyName ?? "#" + order.supplierId}`);
  }
  if ((order.expectedDeliveryDate ?? null) !== (before.expectedDeliveryDate ?? null)) {
    notes.push(
      order.expectedDeliveryDate
        ? `entrega prevista alterada para ${fmtDateBR(order.expectedDeliveryDate)}`
        : "previsão de entrega removida"
    );
  }
  if (!notes.length) return;
  const [request] = await db.select().from(purchaseRequests).where(eq(purchaseRequests.id, order.purchaseRequestId)).limit(1);
  if (!request) return;
  await db.insert(purchaseRequestHistory).values({
    requestId: request.id,
    oldStatus: request.status,
    newStatus: request.status,
    changedBy: userId,
    observation: `Ordem de compra ${order.orderNumber}: ${notes.join("; ")}.`,
  });
}

/** Ordens de compra ligadas a cada solicitação (para lista e detalhe). */
export async function getOrdersForRequests(requestIds: number[]) {
  const db = await getDb();
  if (!db || requestIds.length === 0) return [];
  return await db
    .select({
      id: purchaseOrders.id,
      orderNumber: purchaseOrders.orderNumber,
      status: purchaseOrders.status,
      purchaseRequestId: purchaseOrders.purchaseRequestId,
      expectedDeliveryDate: purchaseOrders.expectedDeliveryDate,
      totalValue: purchaseOrders.totalValue,
      createdAt: purchaseOrders.createdAt,
      supplierId: purchaseOrders.supplierId,
      supplierName: suppliers.companyName,
      supplierTradeName: suppliers.tradeName,
    })
    .from(purchaseOrders)
    .leftJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id))
    .where(inArray(purchaseOrders.purchaseRequestId, requestIds))
    .orderBy(asc(purchaseOrders.createdAt));
}

// ============ PURCHASE ORDER ITEMS OPERATIONS ============

export async function createPurchaseOrderItem(data: {
  purchaseOrderId: number;
  productId: number | null;
  productName?: string | null;
  quantity: number;
  unitValue: string;
  totalValue: string;
  isSpecificUse?: boolean;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return await db.insert(purchaseOrderItems).values({
    isSpecificUse: data.isSpecificUse ?? false,
    purchaseOrderId: data.purchaseOrderId,
    productId: data.productId,
    productName: data.productName || null,
    quantity: data.quantity,
    unitValue: data.unitValue,
    totalValue: data.totalValue,
  });
}

export async function getPurchaseOrderItems(purchaseOrderId: number) {
  const db = await getDb();
  if (!db) return [];

  return await db
    .select()
    .from(purchaseOrderItems)
    .where(eq(purchaseOrderItems.purchaseOrderId, purchaseOrderId));
}

/** Itens da ordem para a tela de edição: traz a descrição do produto cadastrado quando o item não tem nome próprio. */
export async function getPurchaseOrderItemsForEdit(purchaseOrderId: number) {
  const db = await getDb();
  if (!db) return [];

  const rows = await db
    .select({
      id: purchaseOrderItems.id,
      productId: purchaseOrderItems.productId,
      productName: purchaseOrderItems.productName,
      productDescription: products.description,
      quantity: purchaseOrderItems.quantity,
      unitValue: purchaseOrderItems.unitValue,
      totalValue: purchaseOrderItems.totalValue,
      isSpecificUse: purchaseOrderItems.isSpecificUse,
    })
    .from(purchaseOrderItems)
    .leftJoin(products, eq(purchaseOrderItems.productId, products.id))
    .where(eq(purchaseOrderItems.purchaseOrderId, purchaseOrderId))
    .orderBy(asc(purchaseOrderItems.id));

  return rows.map((row) => ({
    id: row.id,
    productId: row.productId,
    description: (row.productName ?? "").trim() || row.productDescription || "",
    quantity: row.quantity,
    unitValue: row.unitValue,
    totalValue: row.totalValue,
    isSpecificUse: row.isSpecificUse,
  }));
}

export type EditableOrderItem = {
  productId?: number | null;
  description: string;
  quantity: number;
  unitValue: number;
  discount: number;
  isSpecificUse: boolean;
};

/**
 * Salva a ordem e substitui os produtos dela, tudo numa transação.
 * Só vale para ordem "Solicitado": depois de entregue, os itens já deram entrada no estoque,
 * então é preciso voltar o status (o que desfaz a entrada) antes de mexer nos produtos.
 * O total é recalculado aqui: soma dos itens + ajuste (frete, impostos e descontos).
 */
export async function updatePurchaseOrderWithItems(
  id: number,
  header: {
    supplierId?: number;
    costCenterId?: number;
    paymentMethod?: "a_vista" | "parcelado";
    installments?: number;
    observations?: string;
    expectedDeliveryDate?: string | null;
  },
  items: EditableOrderItem[],
  adjustment: number
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const cleanItems = items.map((item, index) => {
    const description = normalizeName(item.description ?? "");
    if (!description) throw new TRPCError({ code: "BAD_REQUEST", message: `Produto ${index + 1}: informe a descrição` });
    if (!Number.isInteger(item.quantity) || item.quantity < 1) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `Produto ${index + 1}: a quantidade precisa ser um número inteiro maior que zero` });
    }
    if (!(item.unitValue >= 0) || !(item.discount >= 0)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `Produto ${index + 1}: valor e desconto não podem ser negativos` });
    }
    const total = itemTotal({ quantity: item.quantity, unitValue: item.unitValue, discount: item.discount });
    if (total < 0) throw new TRPCError({ code: "BAD_REQUEST", message: `Produto ${index + 1}: o desconto é maior que o valor do produto` });
    return { ...item, description, total };
  });

  const { subtotal } = calcOrderTotals({ items: cleanItems.map((i) => ({ quantity: i.quantity, unitValue: i.unitValue, discount: i.discount })) });
  const totalValue = Math.max(0, Math.round((subtotal + (Number.isFinite(adjustment) ? adjustment : 0)) * 100) / 100);

  return await db.transaction(async (tx) => {
    const [order] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)).for("update");
    if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Ordem de compra não encontrada" });
    if (order.status !== "solicitado") {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message:
          order.status === "entregue"
            ? 'Esta ordem já foi entregue e deu entrada no estoque. Volte o status para "Solicitado" (isso desfaz a entrada) para editar os produtos.'
            : "Ordens canceladas não podem ter os produtos editados.",
      });
    }

    await tx.delete(purchaseOrderItems).where(eq(purchaseOrderItems.purchaseOrderId, id));
    for (const item of cleanItems) {
      await tx.insert(purchaseOrderItems).values({
        purchaseOrderId: id,
        productId: item.productId ?? null,
        productName: item.description,
        quantity: item.quantity,
        unitValue: item.unitValue.toFixed(2),
        totalValue: item.total.toFixed(2),
        isSpecificUse: item.isSpecificUse,
      });
    }

    await tx
      .update(purchaseOrders)
      .set({ ...header, totalValue: totalValue.toFixed(2) })
      .where(eq(purchaseOrders.id, id));

    return { success: true as const, totalValue };
  });
}

export async function deletePurchaseOrder(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [order] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)).limit(1);
  if (order?.status === "entregue") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: 'Esta ordem já foi entregue e deu entrada no estoque. Volte o status para "Solicitado" (isso desfaz a entrada) antes de excluir.',
    });
  }

  // Delete order items first
  await db.delete(purchaseOrderItems).where(eq(purchaseOrderItems.purchaseOrderId, id));
  
  // Delete the order
  return await db.delete(purchaseOrders).where(eq(purchaseOrders.id, id));
}

export async function updatePurchaseOrder(
  id: number,
  data: {
    supplierId?: number;
    costCenterId?: number;
    paymentMethod?: "a_vista" | "parcelado";
    installments?: number;
    totalValue?: string;
    freightValue?: string | number;
    observations?: string;
    expectedDeliveryDate?: string | null;
  }
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const updateData: any = { ...data };
  
  // Convert freightValue to string if provided
  if (data.freightValue !== undefined) {
    const freightNum = typeof data.freightValue === 'string' 
      ? parseFloat(data.freightValue) 
      : data.freightValue;
    updateData.freightValue = isNaN(freightNum) ? '0.00' : freightNum.toString();
  }

  return await db.update(purchaseOrders).set(updateData).where(eq(purchaseOrders.id, id));
}

// ============ FILE OPERATIONS ============

export async function createFile(data: {
  filename: string;
  fileKey: string;
  url: string;
  mimeType?: string;
  fileSize?: number;
  productId?: number;
  purchaseOrderId?: number;
  uploadedBy: number;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return await db.insert(files).values(data);
}

export async function getFilesByProduct(productId: number) {
  const db = await getDb();
  if (!db) return [];

  return await db.select().from(files).where(eq(files.productId, productId));
}

export async function getFilesByPurchaseOrder(purchaseOrderId: number) {
  const db = await getDb();
  if (!db) return [];

  return await db
    .select()
    .from(files)
    .where(eq(files.purchaseOrderId, purchaseOrderId));
}

export async function deleteFile(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return await db.delete(files).where(eq(files.id, id));
}


// ============ PURCHASE ORDER INSTALLMENTS OPERATIONS ============

export async function createPurchaseOrderInstallment(data: {
  purchaseOrderId: number;
  installmentNumber: number;
  dueDate: string;
  value: string | number;
  paymentMethod: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const valueNum = typeof data.value === 'string' 
    ? parseFloat(data.value) 
    : data.value;

  return await db.insert(purchaseOrderInstallments).values({
    purchaseOrderId: data.purchaseOrderId,
    installmentNumber: data.installmentNumber,
    dueDate: data.dueDate,
    value: valueNum.toString(),
    paymentMethod: data.paymentMethod,
  });
}

export async function getPurchaseOrderInstallments(purchaseOrderId: number) {
  const db = await getDb();
  if (!db) return [];

  return await db
    .select()
    .from(purchaseOrderInstallments)
    .where(eq(purchaseOrderInstallments.purchaseOrderId, purchaseOrderId))
    .orderBy(asc(purchaseOrderInstallments.installmentNumber));
}

export async function deletePurchaseOrderInstallments(purchaseOrderId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return await db
    .delete(purchaseOrderInstallments)
    .where(eq(purchaseOrderInstallments.purchaseOrderId, purchaseOrderId));
}


// ============ PURCHASE REQUEST OPERATIONS ============

export async function generatePurchaseRequestNumber(): Promise<string> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const lastRequest = await db
    .select()
    .from(purchaseRequests)
    .orderBy(desc(purchaseRequests.id))
    .limit(1);

  const lastNumber = lastRequest.length > 0 
    ? parseInt(lastRequest[0].number.split('-')[1] || '0') 
    : 0;

  const newNumber = String(lastNumber + 1).padStart(6, '0');
  return `SR-${newNumber}`;
}

export async function createPurchaseRequest(data: {
  requesterId: number;
  sector: string;
  costCenterId: number;
  priority: "baixa" | "media" | "alta" | "urgente";
  desiredDate?: string;
  observations?: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const number = await generatePurchaseRequestNumber();

  const result = await db.insert(purchaseRequests).values({
    number,
    requesterId: data.requesterId,
    sector: data.sector,
    costCenterId: data.costCenterId,
    priority: data.priority,
    desiredDate: data.desiredDate,
    observations: data.observations,
    status: "solicitada",
  });

  // Get the created request with ID
  const created = await db.select().from(purchaseRequests).where(eq(purchaseRequests.number, number)).limit(1);
  
  if (created && created.length > 0) {
    return created[0];
  }

  throw new Error("Failed to create purchase request");
}

export async function getPurchaseRequests(filters?: {
  status?: string;
  sector?: string;
  requesterId?: number;
  priority?: string;
  startDate?: Date;
  endDate?: Date;
  search?: string;
}) {
  const db = await getDb();
  if (!db) return [];

  let conditions: any[] = [];

  if (filters?.status) {
    conditions.push(eq(purchaseRequests.status, filters.status as any));
  }

  if (filters?.sector) {
    conditions.push(eq(purchaseRequests.sector, filters.sector));
  }

  if (filters?.requesterId) {
    conditions.push(eq(purchaseRequests.requesterId, filters.requesterId));
  }

  if (filters?.priority) {
    conditions.push(eq(purchaseRequests.priority, filters.priority as any));
  }

  if (filters?.startDate) {
    conditions.push(gte(purchaseRequests.date, filters.startDate));
  }

  if (filters?.endDate) {
    conditions.push(lte(purchaseRequests.date, filters.endDate));
  }

  if (filters?.search) {
    conditions.push(like(purchaseRequests.number, `%${filters.search}%`));
  }

  try {
    let query: any = db
      .select({
        id: purchaseRequests.id,
        number: purchaseRequests.number,
        date: purchaseRequests.date,
        requesterName: users.name,
        sector: purchaseRequests.sector,
        costCenterName: costCenters.name,
        priority: purchaseRequests.priority,
        status: purchaseRequests.status,
        createdAt: purchaseRequests.createdAt,
      })
      .from(purchaseRequests)
      .leftJoin(users, eq(purchaseRequests.requesterId, users.id))
      .leftJoin(costCenters, eq(purchaseRequests.costCenterId, costCenters.id));

    if (conditions.length > 0) {
      query = query.where(and(...conditions));
    }

    const rows = await query.orderBy(desc(purchaseRequests.createdAt));
    const orders = await getOrdersForRequests(rows.map((r: any) => r.id));
    return rows.map((r: any) => {
      const mine = orders.filter((o) => o.purchaseRequestId === r.id && o.status !== "cancelada");
      const names = Array.from(new Set(mine.map((o) => o.supplierTradeName || o.supplierName).filter(Boolean)));
      const dates = mine.filter((o) => o.status !== "entregue").map((o) => o.expectedDeliveryDate).filter(Boolean).sort();
      return {
        ...r,
        supplierNames: names as string[],
        expectedDeliveryDate: (dates[0] ?? mine.map((o) => o.expectedDeliveryDate).filter(Boolean).sort().pop() ?? null) as string | null,
        orderNumbers: mine.map((o) => o.orderNumber),
      };
    });
  } catch (error) {
    console.error("[Database] Failed to get purchase requests:", error);
    return [];
  }
}

export async function getPurchaseRequestById(id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db
    .select()
    .from(purchaseRequests)
    .where(eq(purchaseRequests.id, id))
    .limit(1);

  return result.length > 0 ? result[0] : undefined;
}

export async function getPurchaseRequestWithDetails(id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const request = await getPurchaseRequestById(id);
  if (!request) return undefined;

  const items = await db
    .select()
    .from(purchaseRequestItems)
    .where(eq(purchaseRequestItems.requestId, id));

  const history = await db
    .select()
    .from(purchaseRequestHistory)
    .where(eq(purchaseRequestHistory.requestId, id))
    .orderBy(desc(purchaseRequestHistory.changedAt));

  const comments = await db
    .select()
    .from(purchaseRequestComments)
    .where(eq(purchaseRequestComments.requestId, id))
    .orderBy(desc(purchaseRequestComments.createdAt));

  const attachments = await db
    .select()
    .from(purchaseRequestAttachments)
    .where(eq(purchaseRequestAttachments.requestId, id));

  const orders = await getOrdersForRequests([id]);
  const userIds = Array.from(new Set(history.map((h) => h.changedBy)));
  const names = userIds.length
    ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, userIds))
    : [];
  const historyWithNames = history.map((h) => ({ ...h, changedByName: names.find((u) => u.id === h.changedBy)?.name ?? null }));

  return {
    ...request,
    items,
    history: historyWithNames,
    comments,
    attachments,
    orders,
  };
}

export async function updatePurchaseRequestStatus(
  id: number,
  newStatus: string,
  changedBy: number,
  observation?: string
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const request = await getPurchaseRequestById(id);
  if (!request) throw new Error("Purchase request not found");

  // Update status
  await db
    .update(purchaseRequests)
    .set({ status: newStatus as any })
    .where(eq(purchaseRequests.id, id));

  // Record history
  await db.insert(purchaseRequestHistory).values({
    requestId: id,
    oldStatus: request.status,
    newStatus,
    changedBy,
    observation: observation || null,
  });
}

export async function createPurchaseRequestItem(data: {
  requestId: number;
  productCode?: string;
  description: string;
  quantity: number;
  unit: string;
  desiredBrand?: string;
  suggestedSupplier?: string;
  estimatedValue: number;
  itemObservation?: string;
  referenceLink?: string | null;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return await db.insert(purchaseRequestItems).values({
    referenceLink: data.referenceLink || null,
    requestId: data.requestId,
    productCode: data.productCode || "SEM-CODIGO",
    description: data.description,
    quantity: data.quantity,
    unit: data.unit,
    desiredBrand: data.desiredBrand || null,
    suggestedSupplier: data.suggestedSupplier || null,
    estimatedValue: data.estimatedValue.toString(),
    itemObservation: data.itemObservation || null,
  });
}

export async function deletePurchaseRequestItem(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return await db.delete(purchaseRequestItems).where(eq(purchaseRequestItems.id, id));
}

export async function addPurchaseRequestComment(data: {
  requestId: number;
  userId: number;
  message: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  // O comentário também entra no histórico da solicitação
  return await db.transaction(async (tx) => {
    const [request] = await tx.select().from(purchaseRequests).where(eq(purchaseRequests.id, data.requestId)).limit(1);
    if (!request) throw new TRPCError({ code: "NOT_FOUND", message: "Solicitação não encontrada" });
    const result = await tx.insert(purchaseRequestComments).values(data);
    await tx.insert(purchaseRequestHistory).values({
      requestId: data.requestId,
      oldStatus: request.status,
      newStatus: request.status,
      changedBy: data.userId,
      observation: `Comentário: ${data.message}`,
    });
    return result;
  });
}

export async function getPurchaseRequestComments(requestId: number) {
  const db = await getDb();
  if (!db) return [];

  return await db
    .select({
      id: purchaseRequestComments.id,
      userName: users.name,
      userEmail: users.email,
      message: purchaseRequestComments.message,
      createdAt: purchaseRequestComments.createdAt,
    })
    .from(purchaseRequestComments)
    .leftJoin(users, eq(purchaseRequestComments.userId, users.id))
    .where(eq(purchaseRequestComments.requestId, requestId))
    .orderBy(desc(purchaseRequestComments.createdAt));
}

export async function getPurchaseRequestsStats(filters?: {
  startDate?: Date;
  endDate?: Date;
}) {
  const db = await getDb();
  if (!db) return { pending: 0, inQuotation: 0, urgent: 0, purchased: 0 };

  let conditions: any[] = [];

  if (filters?.startDate) {
    conditions.push(gte(purchaseRequests.date, filters.startDate));
  }

  if (filters?.endDate) {
    conditions.push(lte(purchaseRequests.date, filters.endDate));
  }

  try {
    const baseQuery = conditions.length > 0
      ? db.select().from(purchaseRequests).where(and(...conditions))
      : db.select().from(purchaseRequests);

    const requests = await baseQuery;

    return {
      pending: requests.filter(r => r.status === "solicitada").length,
      inNegotiation: requests.filter(r => r.status === "em_cotacao").length,
      urgent: requests.filter(r => r.priority === "urgente").length,
      finished: requests.filter(r => r.status === "entregue").length,
      awaitingDelivery: requests.filter(r => r.status === "aguardando_entrega").length,
    };
  } catch (error) {
    console.error("[Database] Failed to get purchase request stats:", error);
    return { pending: 0, inNegotiation: 0, urgent: 0, finished: 0 };
  }
}


export async function addPurchaseRequestAttachment(data: {
  requestId: number;
  fileUrl: string;
  fileName: string;
  uploadedBy: number;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return await db.insert(purchaseRequestAttachments).values(data);
}

export async function getPurchaseRequestAttachments(requestId: number) {
  const db = await getDb();
  if (!db) return [];

  return await db
    .select({
      id: purchaseRequestAttachments.id,
      fileName: purchaseRequestAttachments.fileName,
      fileUrl: purchaseRequestAttachments.fileUrl,
      uploadedBy: purchaseRequestAttachments.uploadedBy,
      uploadedAt: purchaseRequestAttachments.uploadedAt,
      userName: users.name,
    })
    .from(purchaseRequestAttachments)
    .leftJoin(users, eq(purchaseRequestAttachments.uploadedBy, users.id))
    .where(eq(purchaseRequestAttachments.requestId, requestId))
    .orderBy(desc(purchaseRequestAttachments.uploadedAt));
}

export async function deletePurchaseRequestAttachment(id: number, userId?: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [att] = await db.select().from(purchaseRequestAttachments).where(eq(purchaseRequestAttachments.id, id)).limit(1);
  if (!att) return { success: true };
  await db.delete(purchaseRequestAttachments).where(eq(purchaseRequestAttachments.id, id));
  const m = String(att.fileUrl).match(/^\/api\/files\/(\d+)$/);
  if (m) await db.delete(storedFiles).where(eq(storedFiles.id, Number(m[1])));
  if (userId) {
    const [request] = await db.select().from(purchaseRequests).where(eq(purchaseRequests.id, att.requestId)).limit(1);
    if (request) {
      await db.insert(purchaseRequestHistory).values({
        requestId: att.requestId,
        oldStatus: request.status,
        newStatus: request.status,
        changedBy: userId,
        observation: `Anexo removido: ${att.fileName}`,
      });
    }
  }
  return { success: true };
}

// ============ ARQUIVOS GUARDADOS NO BANCO ============
export const ALLOWED_FILE_TYPES: Record<string, string> = {
  "application/pdf": ".pdf",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/heic": ".heic",
};
export const MAX_FILE_BYTES = 15 * 1024 * 1024;

/** Guarda um anexo da solicitação (no banco) e registra no histórico. */
export async function addPurchaseRequestFile(data: {
  requestId: number;
  fileName: string;
  mimeType: string;
  content: Buffer;
  uploadedBy: number;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const [request] = await db.select().from(purchaseRequests).where(eq(purchaseRequests.id, data.requestId)).limit(1);
  if (!request) throw new TRPCError({ code: "NOT_FOUND", message: "Solicitação não encontrada" });
  return await db.transaction(async (tx) => {
    const [file] = await tx
      .insert(storedFiles)
      .values({
        fileName: data.fileName,
        mimeType: data.mimeType,
        size: data.content.length,
        data: data.content,
        uploadedBy: data.uploadedBy,
      })
      .$returningId();
    await tx.insert(purchaseRequestAttachments).values({
      requestId: data.requestId,
      fileUrl: `/api/files/${file.id}`,
      fileName: data.fileName,
      uploadedBy: data.uploadedBy,
    });
    await tx.insert(purchaseRequestHistory).values({
      requestId: data.requestId,
      oldStatus: request.status,
      newStatus: request.status,
      changedBy: data.uploadedBy,
      observation: `Anexo adicionado: ${data.fileName}`,
    });
    return { success: true, fileId: file.id };
  });
}

export async function getStoredFile(id: number) {
  const db = await getDb();
  if (!db) return undefined;
  const [file] = await db.select().from(storedFiles).where(eq(storedFiles.id, id)).limit(1);
  return file;
}

/** Salva a edição da solicitação: dados gerais e lista de itens (substitui os itens). */
export async function updatePurchaseRequest(
  id: number,
  header: { sector: string; costCenterId: number; priority: "baixa" | "media" | "alta" | "urgente"; desiredDate?: string; observations?: string },
  items: {
    description: string;
    quantity: number;
    unit: string;
    estimatedValue: number;
    desiredBrand?: string;
    suggestedSupplier?: string;
    itemObservation?: string;
    referenceLink?: string | null;
  }[],
  userId: number
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return await db.transaction(async (tx) => {
    const [request] = await tx.select().from(purchaseRequests).where(eq(purchaseRequests.id, id)).for("update");
    if (!request) throw new TRPCError({ code: "NOT_FOUND", message: "Solicitação não encontrada" });
    await tx
      .update(purchaseRequests)
      .set({
        sector: header.sector,
        costCenterId: header.costCenterId,
        priority: header.priority,
        desiredDate: header.desiredDate || null,
        observations: header.observations ?? null,
      })
      .where(eq(purchaseRequests.id, id));
    await tx.delete(purchaseRequestItems).where(eq(purchaseRequestItems.requestId, id));
    for (const item of items) {
      await tx.insert(purchaseRequestItems).values({
        requestId: id,
        productCode: "SEM-CODIGO",
        description: item.description,
        quantity: item.quantity,
        unit: item.unit,
        desiredBrand: item.desiredBrand || null,
        suggestedSupplier: item.suggestedSupplier || null,
        estimatedValue: item.estimatedValue.toString(),
        itemObservation: item.itemObservation || null,
        referenceLink: item.referenceLink || null,
      });
    }
    await tx.insert(purchaseRequestHistory).values({
      requestId: id,
      oldStatus: request.status,
      newStatus: request.status,
      changedBy: userId,
      observation: `Solicitação editada (${items.length} item(ns)).`,
    });
    return { success: true };
  });
}


export async function getSpendingByCostCenter(filters?: {
  startDate?: Date;
  endDate?: Date;
}) {
  const db = await getDb();
  if (!db) return [];

  try {
    let baseQuery = db
      .select({
        costCenterId: purchaseOrders.costCenterId,
        costCenterName: costCenters.name,
        totalValue: purchaseOrders.totalValue,
        status: purchaseOrders.status,
        createdAt: purchaseOrders.createdAt,
      })
      .from(purchaseOrders)
      .leftJoin(costCenters, eq(purchaseOrders.costCenterId, costCenters.id));

    let conditions: any[] = [];

    if (filters?.startDate) {
      conditions.push(gte(purchaseOrders.createdAt, filters.startDate));
    }

    if (filters?.endDate) {
      conditions.push(lte(purchaseOrders.createdAt, filters.endDate));
    }

    const query = conditions.length > 0
      ? baseQuery.where(and(...conditions))
      : baseQuery;

    const orders = await query;

    // Aggregate by cost center
    const spending: Record<string, { name: string; total: number; count: number }> = {};

    orders.forEach((order: any) => {
      const key = order.costCenterId || "sem-centro";
      if (!spending[key]) {
        spending[key] = {
          name: order.costCenterName || "Sem Centro de Custo",
          total: 0,
          count: 0,
        };
      }
      spending[key].total += parseFloat(order.totalValue || "0");
      spending[key].count += 1;
    });

    return Object.entries(spending).map(([id, data]) => ({
      costCenterId: id,
      costCenterName: data.name,
      totalSpending: data.total,
      orderCount: data.count,
      averageOrderValue: data.count > 0 ? data.total / data.count : 0,
    }));
  } catch (error) {
    console.error("[Database] Failed to get spending by cost center:", error);
    return [];
  }
}

export async function deletePurchaseRequest(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const request = await getPurchaseRequestById(id);
  if (!request) throw new Error("Purchase request not found");

  // Delete all related records first (cascading delete)
  // Delete comments
  await db
    .delete(purchaseRequestComments)
    .where(eq(purchaseRequestComments.requestId, id));

  // Delete attachments
  await db
    .delete(purchaseRequestAttachments)
    .where(eq(purchaseRequestAttachments.requestId, id));

  // Delete history
  await db
    .delete(purchaseRequestHistory)
    .where(eq(purchaseRequestHistory.requestId, id));

  // Delete items
  await db
    .delete(purchaseRequestItems)
    .where(eq(purchaseRequestItems.requestId, id));

  // Delete the request itself
  await db
    .delete(purchaseRequests)
    .where(eq(purchaseRequests.id, id));

  return { success: true };
}


// ==========================================
// REQUISIÇÕES DE SAÍDA
// ==========================================

export async function generateExitRequestNumber(): Promise<string> {
  const db = await getDb();
  if (!db) return "RS-000001";

  const [last] = await db
    .select({ number: exitRequests.number })
    .from(exitRequests)
    .orderBy(desc(exitRequests.id))
    .limit(1);

  if (!last) return "RS-000001";

  const lastNum = parseInt(last.number.replace("RS-", ""), 10);
  const nextNum = lastNum + 1;
  return `RS-${nextNum.toString().padStart(6, "0")}`;
}

export async function createExitRequest(data: {
  supervisorId: number;
  sector: string;
  collaboratorName: string;
  expectedDate?: string;
  observations?: string;
  items: Array<{
    productId: number;
    quantityRequested: number;
    itemObservation?: string;
  }>;
}) {
  const db = await getDb();
  if (!db) return null;

  const number = await generateExitRequestNumber();

  await db.insert(exitRequests).values({
    number,
    supervisorId: data.supervisorId,
    sector: data.sector,
    collaboratorName: data.collaboratorName,
    expectedDate: data.expectedDate || null,
    observations: data.observations || null,
    status: "aguardando_retirada",
  });

  // Get the created request
  const [created] = await db
    .select()
    .from(exitRequests)
    .where(eq(exitRequests.number, number))
    .limit(1);

  if (!created) return null;

  // Insert items
  for (const item of data.items) {
    await db.insert(exitRequestItems).values({
      requestId: created.id,
      productId: item.productId,
      quantityRequested: item.quantityRequested,
      itemObservation: item.itemObservation || null,
      status: "pendente",
    });
  }

  // Add history
  await db.insert(exitRequestHistory).values({
    requestId: created.id,
    action: "Requisição criada",
    performedBy: data.supervisorId,
    observation: `Requisição ${number} criada com ${data.items.length} item(ns)`,
  });

  return created;
}

export async function getExitRequests(filters?: {
  status?: string;
  sector?: string;
  search?: string;
}) {
  const db = await getDb();
  if (!db) return [];

  const conditions: any[] = [];

  if (filters?.status) {
    conditions.push(eq(exitRequests.status, filters.status as any));
  }
  if (filters?.sector) {
    conditions.push(eq(exitRequests.sector, filters.sector));
  }
  if (filters?.search) {
    conditions.push(
      or(
        like(exitRequests.number, `%${filters.search}%`),
        like(exitRequests.collaboratorName, `%${filters.search}%`),
        like(exitRequests.sector, `%${filters.search}%`)
      )
    );
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const results = await db
    .select()
    .from(exitRequests)
    .where(whereClause)
    .orderBy(desc(exitRequests.createdAt));

  // Get supervisor names and item counts
  const enriched = await Promise.all(
    results.map(async (req) => {
      const [supervisor] = await db
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, req.supervisorId))
        .limit(1);

      const items = await db
        .select()
        .from(exitRequestItems)
        .where(eq(exitRequestItems.requestId, req.id));

      return {
        ...req,
        supervisorName: supervisor?.name || "Desconhecido",
        itemCount: items.length,
        itemsDelivered: items.filter((i) => i.status === "retirado").length,
      };
    })
  );

  return enriched;
}

export async function getExitRequestById(id: number) {
  const db = await getDb();
  if (!db) return null;

  const [request] = await db
    .select()
    .from(exitRequests)
    .where(eq(exitRequests.id, id))
    .limit(1);

  if (!request) return null;

  // Get supervisor name
  const [supervisor] = await db
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, request.supervisorId))
    .limit(1);

  // Get items with product details
  const items = await db
    .select({
      id: exitRequestItems.id,
      requestId: exitRequestItems.requestId,
      productId: exitRequestItems.productId,
      quantityRequested: exitRequestItems.quantityRequested,
      quantityDelivered: exitRequestItems.quantityDelivered,
      itemObservation: exitRequestItems.itemObservation,
      status: exitRequestItems.status,
      deliveredAt: exitRequestItems.deliveredAt,
      deliveredBy: exitRequestItems.deliveredBy,
      productDescription: products.description,
      productCurrentQuantity: products.currentQuantity,
    })
    .from(exitRequestItems)
    .innerJoin(products, eq(exitRequestItems.productId, products.id))
    .where(eq(exitRequestItems.requestId, id));

  // Get history
  const history = await db
    .select()
    .from(exitRequestHistory)
    .where(eq(exitRequestHistory.requestId, id))
    .orderBy(desc(exitRequestHistory.performedAt));

  // Get history performer names
  const historyWithNames = await Promise.all(
    history.map(async (h) => {
      const [user] = await db
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, h.performedBy))
        .limit(1);
      return { ...h, performedByName: user?.name || "Desconhecido" };
    })
  );

  return {
    ...request,
    supervisorName: supervisor?.name || "Desconhecido",
    items,
    history: historyWithNames,
  };
}

export async function markExitRequestItemAsDelivered(
  itemId: number,
  deliveredBy: number,
  quantityDelivered?: number
) {
  const db = await getDb();
  if (!db) return null;

  return await db.transaction(async (tx) => {
    const [item] = await tx.select().from(exitRequestItems).where(eq(exitRequestItems.id, itemId)).for("update");
    if (!item) return null;

    if (item.status !== "pendente") {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Este item já foi retirado ou cancelado." });
    }

    const qty = quantityDelivered ?? item.quantityRequested;
    if (!Number.isInteger(qty) || qty < 1 || qty > item.quantityRequested) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Quantidade inválida: informe de 1 a ${item.quantityRequested}.`,
      });
    }

    // A requisição de saída não guarda centro de custo; usamos o "Estoque" (ou o 1º ativo).
    const activeCenters = await tx.select().from(costCenters).where(eq(costCenters.isActive, true)).orderBy(asc(costCenters.id));
    const costCenter = activeCenters.find((c) => c.name.trim().toLowerCase() === "estoque") ?? activeCenters[0];
    if (!costCenter) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Cadastre ao menos um centro de custo (Configurações) antes de registrar retiradas.",
      });
    }

    const [product] = await tx.select().from(products).where(eq(products.id, item.productId)).for("update");
    if (!product) throw new TRPCError({ code: "NOT_FOUND", message: "Produto não encontrado" });
    if (q4(product.currentQuantity) < q4(qty)) throw insufficientStock(product.currentQuantity, qty);

    await tx
      .update(exitRequestItems)
      .set({ status: "retirado", quantityDelivered: qty, deliveredAt: new Date(), deliveredBy })
      .where(eq(exitRequestItems.id, itemId));

    await tx.insert(stockMovements).values({
      productId: item.productId,
      type: "saida",
      quantity: qty,
      costCenterId: costCenter.id,
      userId: deliveredBy,
      notes: "Requisição de Saída - Item retirado",
    });
    await tx
      .update(products)
      .set({ currentQuantity: q4(product.currentQuantity - qty) })
      .where(eq(products.id, item.productId));

    const allItems = await tx.select().from(exitRequestItems).where(eq(exitRequestItems.requestId, item.requestId));
    const allDelivered = allItems.every((i) => i.id === itemId || i.status === "retirado" || i.status === "cancelado");
    const newStatus = allDelivered ? "retirado" : "parcialmente_retirado";

    await tx.update(exitRequests).set({ status: newStatus }).where(eq(exitRequests.id, item.requestId));
    await tx.insert(exitRequestHistory).values({
      requestId: item.requestId,
      action: "Item retirado",
      performedBy: deliveredBy,
      observation: `Item entregue - Quantidade: ${qty}`,
    });

    return { success: true, newStatus };
  });
}

export async function deleteExitRequest(id: number) {
  const db = await getDb();
  if (!db) return null;

  // Delete related records first
  await db.delete(exitRequestItems).where(eq(exitRequestItems.requestId, id));
  await db.delete(exitRequestHistory).where(eq(exitRequestHistory.requestId, id));
  await db.delete(exitRequests).where(eq(exitRequests.id, id));

  return { success: true };
}

export async function cancelExitRequest(id: number, userId: number) {
  const db = await getDb();
  if (!db) return null;

  await db
    .update(exitRequests)
    .set({ status: "cancelado" as any })
    .where(eq(exitRequests.id, id));

  await db.insert(exitRequestHistory).values({
    requestId: id,
    action: "Requisição cancelada",
    performedBy: userId,
    observation: "Requisição cancelada pelo usuário",
  });

  return { success: true };
}

// ============ REPORT FUNCTIONS (FASE 50) ============

/**
 * Consumo por Produto - Agrega movimentações de saída por produto
 */
export async function getConsumptionByProduct(filters?: {
  startDate?: Date;
  endDate?: Date;
  productId?: number;
  costCenterId?: number;
}) {
  const db = await getDb();
  if (!db) return [];

  try {
    const conditions: any[] = [eq(stockMovements.type, "saida" as any)];

    if (filters?.startDate) {
      conditions.push(gte(stockMovements.createdAt, filters.startDate));
    }
    if (filters?.endDate) {
      conditions.push(lte(stockMovements.createdAt, filters.endDate));
    }
    if (filters?.productId) {
      conditions.push(eq(stockMovements.productId, filters.productId));
    }
    if (filters?.costCenterId) {
      conditions.push(eq(stockMovements.costCenterId, filters.costCenterId));
    }

    const results = await db
      .select({
        productId: stockMovements.productId,
        productDescription: products.description,
        totalQuantity: sum(stockMovements.quantity),
        movementCount: count(stockMovements.id),
        totalValue: sql<string>`COALESCE(SUM(${stockMovements.quantity} * CAST(${stockMovements.pricePerUnit} AS DECIMAL(12,2))), 0)`,
      })
      .from(stockMovements)
      .innerJoin(products, eq(stockMovements.productId, products.id))
      .where(and(...conditions))
      .groupBy(stockMovements.productId, products.description)
      .orderBy(desc(sum(stockMovements.quantity)));

    return results.map((r) => ({
      productId: r.productId,
      productDescription: r.productDescription,
      totalQuantity: Number(r.totalQuantity) || 0,
      movementCount: Number(r.movementCount) || 0,
      totalValue: Number(r.totalValue) || 0,
    }));
  } catch (error) {
    console.error("[Database] Failed to get consumption by product:", error);
    return [];
  }
}

/**
 * Requisições de Saída por Setor - Agrega requisições por setor
 */
export async function getExitRequestsBySector(filters?: {
  startDate?: Date;
  endDate?: Date;
  status?: string;
}) {
  const db = await getDb();
  if (!db) return [];

  try {
    const conditions: any[] = [];

    if (filters?.startDate) {
      conditions.push(gte(exitRequests.createdAt, filters.startDate));
    }
    if (filters?.endDate) {
      conditions.push(lte(exitRequests.createdAt, filters.endDate));
    }
    if (filters?.status) {
      conditions.push(eq(exitRequests.status, filters.status as any));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const results = await db
      .select({
        sector: exitRequests.sector,
        totalRequests: count(exitRequests.id),
      })
      .from(exitRequests)
      .where(whereClause)
      .groupBy(exitRequests.sector)
      .orderBy(desc(count(exitRequests.id)));

    // Enrich with item counts
    const enriched = await Promise.all(
      results.map(async (r) => {
        // Get all exit requests for this sector
        const sectorConditions: any[] = [eq(exitRequests.sector, r.sector)];
        if (filters?.startDate) sectorConditions.push(gte(exitRequests.createdAt, filters.startDate));
        if (filters?.endDate) sectorConditions.push(lte(exitRequests.createdAt, filters.endDate));
        if (filters?.status) sectorConditions.push(eq(exitRequests.status, filters.status as any));

        const sectorRequests = await db
          .select({ id: exitRequests.id })
          .from(exitRequests)
          .where(and(...sectorConditions));

        let totalItems = 0;
        let totalDelivered = 0;

        for (const req of sectorRequests) {
          const items = await db
            .select({
              quantityRequested: exitRequestItems.quantityRequested,
              quantityDelivered: exitRequestItems.quantityDelivered,
            })
            .from(exitRequestItems)
            .where(eq(exitRequestItems.requestId, req.id));

          items.forEach((item) => {
            totalItems += item.quantityRequested;
            totalDelivered += item.quantityDelivered;
          });
        }

        return {
          sector: r.sector,
          totalRequests: Number(r.totalRequests) || 0,
          totalItemsRequested: totalItems,
          totalItemsDelivered: totalDelivered,
        };
      })
    );

    return enriched;
  } catch (error) {
    console.error("[Database] Failed to get exit requests by sector:", error);
    return [];
  }
}

/**
 * Requisições de Saída por Colaborador
 */
export async function getExitRequestsByCollaborator(filters?: {
  startDate?: Date;
  endDate?: Date;
  sector?: string;
}) {
  const db = await getDb();
  if (!db) return [];

  try {
    const conditions: any[] = [];

    if (filters?.startDate) {
      conditions.push(gte(exitRequests.createdAt, filters.startDate));
    }
    if (filters?.endDate) {
      conditions.push(lte(exitRequests.createdAt, filters.endDate));
    }
    if (filters?.sector) {
      conditions.push(eq(exitRequests.sector, filters.sector));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const results = await db
      .select({
        collaboratorName: exitRequests.collaboratorName,
        sector: exitRequests.sector,
        totalRequests: count(exitRequests.id),
      })
      .from(exitRequests)
      .where(whereClause)
      .groupBy(exitRequests.collaboratorName, exitRequests.sector)
      .orderBy(desc(count(exitRequests.id)));

    // Enrich with item counts
    const enriched = await Promise.all(
      results.map(async (r) => {
        const collabConditions: any[] = [eq(exitRequests.collaboratorName, r.collaboratorName)];
        if (filters?.startDate) collabConditions.push(gte(exitRequests.createdAt, filters.startDate));
        if (filters?.endDate) collabConditions.push(lte(exitRequests.createdAt, filters.endDate));
        if (filters?.sector) collabConditions.push(eq(exitRequests.sector, filters.sector));

        const collabRequests = await db
          .select({ id: exitRequests.id })
          .from(exitRequests)
          .where(and(...collabConditions));

        let totalItems = 0;
        for (const req of collabRequests) {
          const items = await db
            .select({ quantityRequested: exitRequestItems.quantityRequested })
            .from(exitRequestItems)
            .where(eq(exitRequestItems.requestId, req.id));
          items.forEach((item) => { totalItems += item.quantityRequested; });
        }

        return {
          collaboratorName: r.collaboratorName,
          sector: r.sector,
          totalRequests: Number(r.totalRequests) || 0,
          totalItemsRequested: totalItems,
        };
      })
    );

    return enriched;
  } catch (error) {
    console.error("[Database] Failed to get exit requests by collaborator:", error);
    return [];
  }
}

/**
 * Histórico de Preços - Movimentações de entrada com preço por unidade
 */
export async function getPriceHistory(filters?: {
  productId?: number;
  startDate?: Date;
  endDate?: Date;
}) {
  const db = await getDb();
  if (!db) return [];

  try {
    const conditions: any[] = [
      eq(stockMovements.type, "entrada" as any),
      gt(sql`CAST(${stockMovements.pricePerUnit} AS DECIMAL(12,2))`, sql`0`),
    ];

    if (filters?.productId) {
      conditions.push(eq(stockMovements.productId, filters.productId));
    }
    if (filters?.startDate) {
      conditions.push(gte(stockMovements.createdAt, filters.startDate));
    }
    if (filters?.endDate) {
      conditions.push(lte(stockMovements.createdAt, filters.endDate));
    }

    const results = await db
      .select({
        id: stockMovements.id,
        productId: stockMovements.productId,
        productDescription: products.description,
        quantity: stockMovements.quantity,
        pricePerUnit: stockMovements.pricePerUnit,
        lote: stockMovements.lote,
        notes: stockMovements.notes,
        createdAt: stockMovements.createdAt,
      })
      .from(stockMovements)
      .innerJoin(products, eq(stockMovements.productId, products.id))
      .where(and(...conditions))
      .orderBy(desc(stockMovements.createdAt));

    return results.map((r) => ({
      ...r,
      pricePerUnit: Number(r.pricePerUnit) || 0,
      totalValue: (Number(r.pricePerUnit) || 0) * r.quantity,
    }));
  } catch (error) {
    console.error("[Database] Failed to get price history:", error);
    return [];
  }
}

/**
 * Produtos Sem Movimentação - Produtos sem nenhuma movimentação no período
 */
export async function getProductsWithoutMovement(filters?: {
  startDate?: Date;
  endDate?: Date;
  classification?: string;
}) {
  const db = await getDb();
  if (!db) return [];

  try {
    // Get all products
    const allProducts = await db.select().from(products);

    // Get products that DO have movements in the period
    const movementConditions: any[] = [];
    if (filters?.startDate) {
      movementConditions.push(gte(stockMovements.createdAt, filters.startDate));
    }
    if (filters?.endDate) {
      movementConditions.push(lte(stockMovements.createdAt, filters.endDate));
    }

    const movementWhereClause = movementConditions.length > 0 ? and(...movementConditions) : undefined;

    const productsWithMovement = await db
      .select({ productId: stockMovements.productId })
      .from(stockMovements)
      .where(movementWhereClause)
      .groupBy(stockMovements.productId);

    const productIdsWithMovement = new Set(productsWithMovement.map((p) => p.productId));

    // Filter products without movement
    let result = allProducts.filter((p) => !productIdsWithMovement.has(p.id));

    if (filters?.classification) {
      result = result.filter((p) => p.classification === filters.classification);
    }

    return result.map((p) => ({
      id: p.id,
      description: p.description,
      classification: p.classification,
      currentQuantity: p.currentQuantity,
      localAlocacao: p.localAlocacao,
      costCenterId: p.costCenterId,
    }));
  } catch (error) {
    console.error("[Database] Failed to get products without movement:", error);
    return [];
  }
}

/**
 * Solicitações de Compra por Status - Contagem agrupada por status
 */
export async function getPurchaseRequestsByStatus(filters?: {
  startDate?: Date;
  endDate?: Date;
  sector?: string;
}) {
  const db = await getDb();
  if (!db) return [];

  try {
    const conditions: any[] = [];

    if (filters?.startDate) {
      conditions.push(gte(purchaseRequests.createdAt, filters.startDate));
    }
    if (filters?.endDate) {
      conditions.push(lte(purchaseRequests.createdAt, filters.endDate));
    }
    if (filters?.sector) {
      conditions.push(eq(purchaseRequests.sector, filters.sector));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const results = await db
      .select({
        status: purchaseRequests.status,
        total: count(purchaseRequests.id),
      })
      .from(purchaseRequests)
      .where(whereClause)
      .groupBy(purchaseRequests.status);

    return results.map((r) => ({
      status: r.status,
      total: Number(r.total) || 0,
    }));
  } catch (error) {
    console.error("[Database] Failed to get purchase requests by status:", error);
    return [];
  }
}

/**
 * Movimentações com detalhes do produto (enhanced para relatórios)
 */
export async function getStockMovementsWithProducts(filters?: {
  productId?: number;
  costCenterId?: number;
  type?: "entrada" | "saida";
  startDate?: Date;
  endDate?: Date;
}) {
  const db = await getDb();
  if (!db) return [];

  try {
    const conditions: any[] = [];

    if (filters?.productId) {
      conditions.push(eq(stockMovements.productId, filters.productId));
    }
    if (filters?.costCenterId) {
      conditions.push(eq(stockMovements.costCenterId, filters.costCenterId));
    }
    if (filters?.type) {
      conditions.push(eq(stockMovements.type, filters.type as any));
    }
    if (filters?.startDate) {
      conditions.push(gte(stockMovements.createdAt, filters.startDate));
    }
    if (filters?.endDate) {
      conditions.push(lte(stockMovements.createdAt, filters.endDate));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const results = await db
      .select({
        id: stockMovements.id,
        productId: stockMovements.productId,
        productDescription: products.description,
        type: stockMovements.type,
        quantity: stockMovements.quantity,
        costCenterId: stockMovements.costCenterId,
        costCenterName: costCenters.name,
        lote: stockMovements.lote,
        pricePerUnit: stockMovements.pricePerUnit,
        notes: stockMovements.notes,
        createdAt: stockMovements.createdAt,
      })
      .from(stockMovements)
      .innerJoin(products, eq(stockMovements.productId, products.id))
      .leftJoin(costCenters, eq(stockMovements.costCenterId, costCenters.id))
      .where(whereClause)
      .orderBy(desc(stockMovements.createdAt));

    return results.map((r) => ({
      ...r,
      pricePerUnit: Number(r.pricePerUnit) || 0,
      costCenterName: r.costCenterName || "Sem Centro de Custo",
    }));
  } catch (error) {
    console.error("[Database] Failed to get stock movements with products:", error);
    return [];
  }
}

// ============ IMPORTAÇÃO DE USUÁRIOS (CSV) ============
export type ImportUserRow = {
  id?: number;
  openId?: string;
  name: string;
  email: string;
  role: "user" | "supervisor" | "comprador" | "almoxarifado" | "almoxarife" | "gerente" | "admin";
  createdAt?: Date;
};

export type ImportUserResult = {
  name: string;
  email: string;
  role: string;
  status: "criado" | "ignorado";
  reason?: string;
  tempPassword?: string;
};

/** Cadastra usuários vindos de um CSV. Quem já existe (mesmo e-mail) é ignorado; senhas nunca são sobrescritas. */
export async function importUsers(
  rows: ImportUserRow[],
  makePassword: () => { plain: string; hash: Promise<string> }
): Promise<ImportUserResult[]> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const results: ImportUserResult[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const email = row.email.trim().toLowerCase();
    const name = row.name.trim() || email;
    const base = { name, email, role: row.role };
    if (!email) {
      results.push({ ...base, status: "ignorado", reason: "Sem e-mail" });
      continue;
    }
    if (seen.has(email)) {
      results.push({ ...base, status: "ignorado", reason: "E-mail repetido no arquivo" });
      continue;
    }
    seen.add(email);
    if (await getUserByEmail(email)) {
      results.push({ ...base, status: "ignorado", reason: "Já cadastrado no sistema" });
      continue;
    }
    // Mantém o número (id) e o identificador originais quando estiverem livres,
    // para que futuras importações (pedidos, requisições...) continuem ligadas à pessoa certa.
    let id: number | undefined;
    if (row.id && Number.isSafeInteger(row.id) && row.id > 0 && row.id < 2_147_483_647) {
      const taken = await db.select({ id: users.id }).from(users).where(eq(users.id, row.id)).limit(1);
      if (!taken[0]) id = row.id;
    }
    let openId = `local:${randomUUID()}`;
    if (row.openId && row.openId.length <= 64) {
      const taken = await db.select({ id: users.id }).from(users).where(eq(users.openId, row.openId)).limit(1);
      if (!taken[0]) openId = row.openId;
    }
    const pwd = makePassword();
    await db.insert(users).values({
      ...(id ? { id } : {}),
      openId,
      name,
      email,
      loginMethod: "senha",
      passwordHash: await pwd.hash,
      role: row.role,
      isActive: true,
      ...(row.createdAt && !Number.isNaN(row.createdAt.getTime()) ? { createdAt: row.createdAt } : {}),
    });
    results.push({ ...base, status: "criado", tempPassword: pwd.plain });
  }
  return results;
}


export async function wasBackupImported(hash: string): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  try {
    const res: any = await db.execute(sql`SELECT id FROM data_imports WHERE source_hash = ${hash} LIMIT 1`);
    const rows = Array.isArray(res) ? res[0] : res;
    return Array.isArray(rows) && rows.length > 0;
  } catch {
    return false;
  }
}


// ============ EXCLUSÃO DE USUÁRIO ============
const USER_REF_COLUMN = /(^user_id$|_by$|^requester_id$|^supervisor_id$|responsible_id$)/;

/** Conta em quantos registros do sistema o usuário aparece (pedidos, movimentações, históricos...). */
export async function countUserActivity(userId: number): Promise<{ total: number; tables: string[] }> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const { getTableConfig, MySqlTable } = await import("drizzle-orm/mysql-core");
  const schema = await import("../drizzle/schema");
  let total = 0;
  const tables: string[] = [];
  for (const value of Object.values(schema)) {
    if (!(value instanceof MySqlTable)) continue;
    const cfg = getTableConfig(value);
    if (cfg.name === "users") continue;
    const cols = cfg.columns.map((c) => c.name).filter((n) => USER_REF_COLUMN.test(n));
    if (!cols.length) continue;
    const where = sql.join(cols.map((c) => sql`${sql.identifier(c)} = ${userId}`), sql` OR `);
    try {
      const res: any = await db.execute(sql`SELECT COUNT(*) AS n FROM ${sql.identifier(cfg.name)} WHERE ${where}`);
      const rows = Array.isArray(res) ? res[0] : res;
      const n = Number(rows?.[0]?.n ?? 0);
      if (n > 0) {
        total += n;
        tables.push(cfg.name);
      }
    } catch (error) {
      // tabela ainda não criada: não conta
    }
  }
  return { total, tables };
}

export async function deleteUserById(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.delete(users).where(eq(users.id, id));
}


/**
 * Passa todos os registros de um usuário (pedidos, movimentações, históricos...) para outro
 * e exclui o primeiro. Tudo numa transação: ou faz tudo, ou nada muda.
 */
export async function transferUserActivityAndDelete(fromId: number, toId: number): Promise<{ moved: number }> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const { getTableConfig, MySqlTable } = await import("drizzle-orm/mysql-core");
  const schema = await import("../drizzle/schema");
  let moved = 0;
  await db.transaction(async (tx: any) => {
    for (const value of Object.values(schema)) {
      if (!(value instanceof MySqlTable)) continue;
      const cfg = getTableConfig(value);
      if (cfg.name === "users") continue;
      const cols = cfg.columns.map((c) => c.name).filter((n) => USER_REF_COLUMN.test(n));
      for (const col of cols) {
        try {
          const res: any = await tx.execute(
            sql`UPDATE ${sql.identifier(cfg.name)} SET ${sql.identifier(col)} = ${toId} WHERE ${sql.identifier(col)} = ${fromId}`
          );
          const header = Array.isArray(res) ? res[0] : res;
          moved += Number(header?.affectedRows ?? 0);
        } catch (error: any) {
          const code = error?.code ?? error?.cause?.code;
          if (code === "ER_NO_SUCH_TABLE" || code === "ER_BAD_FIELD_ERROR") continue; // tabela/coluna ainda não criada
          throw error;
        }
      }
    }
    await tx.delete(users).where(eq(users.id, fromId));
  });
  return { moved };
}


// ============ SUGESTÕES DE COMPRA: "JÁ COMPRADO" ============
/**
 * Para cada produto, diz se já está sendo comprado:
 * - automático: está numa ordem de compra em aberto (status "solicitado")
 * - manual: alguém marcou "comprado" no relatório
 * Marcações de produtos que já saíram do relatório (estoque reposto) são apagadas.
 */
export async function getPurchaseStatusForProducts(productIds: number[], stillBelowMin: number[]) {
  const db = await getDb();
  const empty = { openOrders: new Map<number, any[]>(), marks: new Map<number, any>() };
  if (!db) return empty;

  // limpa marcações de quem já foi reposto
  const marksAll = await db.select().from(purchaseSuggestionMarks);
  const below = new Set(stillBelowMin);
  const stale = marksAll.filter((m) => !below.has(m.productId)).map((m) => m.id);
  if (stale.length) await db.delete(purchaseSuggestionMarks).where(inArray(purchaseSuggestionMarks.id, stale));

  if (!productIds.length) return empty;
  const orderRows = await db
    .select({
      productId: purchaseOrderItems.productId,
      quantity: purchaseOrderItems.quantity,
      orderId: purchaseOrders.id,
      orderNumber: purchaseOrders.orderNumber,
      expectedDeliveryDate: purchaseOrders.expectedDeliveryDate,
      createdAt: purchaseOrders.createdAt,
      supplierName: suppliers.companyName,
      supplierTradeName: suppliers.tradeName,
    })
    .from(purchaseOrderItems)
    .innerJoin(purchaseOrders, eq(purchaseOrderItems.purchaseOrderId, purchaseOrders.id))
    .leftJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id))
    .where(and(eq(purchaseOrders.status, "solicitado"), inArray(purchaseOrderItems.productId, productIds)));
  const openOrders = new Map<number, any[]>();
  for (const r of orderRows) {
    if (r.productId == null) continue;
    const list = openOrders.get(r.productId) ?? [];
    list.push(r);
    openOrders.set(r.productId, list);
  }

  const markRows = await db
    .select({
      productId: purchaseSuggestionMarks.productId,
      note: purchaseSuggestionMarks.note,
      markedAt: purchaseSuggestionMarks.markedAt,
      markedByName: users.name,
    })
    .from(purchaseSuggestionMarks)
    .leftJoin(users, eq(purchaseSuggestionMarks.markedBy, users.id))
    .where(inArray(purchaseSuggestionMarks.productId, productIds));
  const marks = new Map<number, any>(markRows.map((m) => [m.productId, m]));
  return { openOrders, marks };
}

export async function markSuggestionPurchased(productId: number, userId: number, note?: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .insert(purchaseSuggestionMarks)
    .values({ productId, markedBy: userId, note: note?.trim() || null })
    .onDuplicateKeyUpdate({ set: { markedBy: userId, note: note?.trim() || null, markedAt: new Date() } });
  return { success: true };
}

export async function unmarkSuggestionPurchased(productId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.delete(purchaseSuggestionMarks).where(eq(purchaseSuggestionMarks.productId, productId));
  return { success: true };
}
