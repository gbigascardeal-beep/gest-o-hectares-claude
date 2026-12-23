/** Status das Solicitações de Compra (ordem do caminho normal da compra). */
export const REQUEST_STATUSES = [
  "solicitada",
  "em_cotacao",
  "aguardando_aprovacao",
  "aguardando_entrega",
  "entregue",
  "aguardando_detalhes",
  "nao_autorizada",
  "cancelada",
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const REQUEST_STATUS_LABEL: Record<string, string> = {
  solicitada: "Solicitada",
  em_cotacao: "Em cotação",
  aguardando_aprovacao: "Aguardando aprovação",
  aguardando_entrega: "Aguardando entrega",
  entregue: "Entregue",
  aguardando_detalhes: "Aguardando detalhes",
  nao_autorizada: "Não autorizada",
  cancelada: "Cancelada",
  // nomes antigos (aparecem só em históricos antigos)
  mercado_livre: "Solicitada",
  em_negociacao: "Em cotação",
  finalizado: "Entregue",
};

export const REQUEST_STATUS_COLOR: Record<string, string> = {
  solicitada: "bg-slate-100 text-slate-800",
  em_cotacao: "bg-blue-100 text-blue-800",
  aguardando_aprovacao: "bg-purple-100 text-purple-800",
  aguardando_entrega: "bg-amber-100 text-amber-900",
  entregue: "bg-green-100 text-green-800",
  aguardando_detalhes: "bg-orange-100 text-orange-800",
  nao_autorizada: "bg-red-100 text-red-800",
  cancelada: "bg-gray-200 text-gray-700",
};

/** Converte nomes antigos para os novos. */
export const LEGACY_REQUEST_STATUS: Record<string, RequestStatus> = {
  mercado_livre: "solicitada",
  em_negociacao: "em_cotacao",
  finalizado: "entregue",
};

export const requestStatusLabel = (s: string | null | undefined) => (s ? REQUEST_STATUS_LABEL[s] ?? s : "");
