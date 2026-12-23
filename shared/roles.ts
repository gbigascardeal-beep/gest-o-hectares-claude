export const ROLES = ["user", "supervisor", "comprador", "almoxarifado", "almoxarife", "gerente", "admin"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  admin: "Administrador",
  gerente: "Gerente (tudo, menos Usuários)",
  supervisor: "Supervisor (centro de custo)",
  comprador: "Comprador",
  almoxarifado: "Supervisor de almoxarifado",
  almoxarife: "Almoxarife (estoque, patrimônio, requisições e status das ordens)",
  user: "Usuário (somente consulta)",
};

/** Quem pode fazer cada tipo de ação. O servidor confere sempre; a tela só esconde botões. */
export const PERMISSIONS = {
  // criar/editar ordens de compra e cadastrar fornecedores
  manageOrders: ["admin", "gerente", "comprador"],
  // marcar a ordem como Entregue (dá entrada no estoque) ou voltar o status (desfaz a entrada)
  deliverOrders: ["admin", "gerente", "comprador", "almoxarifado", "almoxarife"],
  // cancelar a ordem de compra (status "Cancelado")
  cancelOrders: ["admin", "gerente", "comprador", "almoxarife"],
  // abrir solicitação de compra
  createRequests: ["admin", "gerente", "supervisor"],
  // abrir requisição de saída
  createExitRequests: ["admin", "gerente", "supervisor", "almoxarife"],
  // sinalizar o andamento (status) das solicitações de compra
  updateRequestStatus: ["admin", "gerente", "comprador"],
  // entrega de requisição de saída, entradas e correções de estoque
  handleStock: ["admin", "gerente", "almoxarifado", "almoxarife"],
  // lançar saída direta de estoque nas Movimentações (ajustes), sem requisição
  directStockExit: ["admin", "gerente", "almoxarife"],
  // cancelar ou excluir requisições de saída
  manageExitRequests: ["admin", "gerente", "supervisor", "almoxarifado", "almoxarife"],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export const can = (role: string | undefined | null, permission: Permission): boolean =>
  !!role && (PERMISSIONS[permission] as readonly string[]).includes(role);

/** Administrador e Gerente: acesso total, exceto a tela de Usuários (só Administrador). */
export const isAdminOrManager = (role: string | undefined | null): boolean => role === "admin" || role === "gerente";
