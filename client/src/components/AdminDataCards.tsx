import { useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Download, History, Loader2, ShieldCheck } from "lucide-react";

/* ---------------- Backup completo ---------------- */

export function FullBackupCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-xl">
          <ShieldCheck className="w-5 h-5" /> Backup completo do sistema
        </CardTitle>
        <CardDescription className="text-base">
          Baixa um arquivo com <strong>todos os dados</strong> do Gestão Hectares: ordens de compra, produtos,
          movimentações, fornecedores, patrimônio, solicitações, requisições, históricos, anexos e o registro de atividades.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">
          O arquivo tem dados da empresa e das pessoas cadastradas. Guarde em local seguro e não compartilhe.
          As senhas dos usuários <strong>não</strong> vão no arquivo.
        </p>
        <Button asChild className="h-11 text-base font-semibold gap-2">
          <a href="/api/backup" download>
            <Download className="w-5 h-5" /> Baixar backup completo
          </a>
        </Button>
      </CardContent>
    </Card>
  );
}

/* ---------------- Registro de atividades ---------------- */

const AREA: Record<string, string> = {
  auth: "Acesso",
  users: "Usuário",
  products: "Produto",
  stockMovements: "Movimentação de estoque",
  purchaseOrders: "Ordem de compra",
  purchaseRequests: "Solicitação de compra",
  exitRequests: "Requisição de saída",
  suppliers: "Fornecedor",
  supplierCatalog: "Catálogo de fornecedores",
  costCenters: "Centro de custo",
  files: "Arquivo",
  reports: "Sugestão de compra",
  dataImport: "Importação de backup",
  assets: "Patrimônio",
  categories: "Categoria de patrimônio",
  locations: "Local de patrimônio",
  tools: "Empréstimo de ferramenta",
  inventories: "Inventário",
  system: "Sistema",
};

const EXACT: Record<string, string> = {
  "auth.login": "Entrou no sistema",
  "auth.logout": "Saiu do sistema",
  "auth.changePassword": "Trocou a própria senha",
  "users.resetPassword": "Redefiniu a senha de um usuário",
  "users.importCsv": "Importou usuários (planilha)",
  "users.transferAndDelete": "Transferiu registros e excluiu um usuário",
  "purchaseOrders.updateStatus": "Mudou o status de uma ordem de compra",
  "purchaseRequests.updateStatus": "Mudou o status de uma solicitação de compra",
  "purchaseRequests.addComment": "Comentou numa solicitação de compra",
  "purchaseRequests.uploadAttachment": "Anexou arquivo numa solicitação de compra",
  "purchaseRequests.deleteAttachment": "Removeu anexo de uma solicitação de compra",
  "purchaseRequests.addItem": "Adicionou item numa solicitação de compra",
  "purchaseRequests.removeItem": "Removeu item de uma solicitação de compra",
  "exitRequests.markItemDelivered": "Marcou item como retirado (requisição de saída)",
  "exitRequests.cancel": "Cancelou uma requisição de saída",
  "reports.markSuggestionPurchased": "Marcou sugestão de compra como já comprada",
  "reports.unmarkSuggestionPurchased": "Desmarcou sugestão de compra",
  "suppliers.setFavorite": "Favoritou/desfavoritou fornecedor",
  "suppliers.lookupCnpj": "Consultou CNPJ",
  "supplierCatalog.search": "Pesquisou no catálogo de fornecedores",
  "dataImport.importManus": "Importou backup do Manus",
  "dataImport.previewManus": "Conferiu backup do Manus antes de importar",
  "system.backupDownload": "Baixou o backup completo",
  "assets.dispose": "Deu baixa num patrimônio",
};

const VERB: Record<string, string> = {
  create: "Cadastrou",
  update: "Alterou",
  delete: "Excluiu",
  remove: "Excluiu",
};

export function describeAction(action: string): string {
  if (EXACT[action]) return EXACT[action];
  const parts = action.split(".");
  const last = parts[parts.length - 1];
  const areaKey = [...parts].reverse().find((p, i) => i > 0 && AREA[p]) ?? parts[0];
  const area = AREA[areaKey] ?? areaKey;
  const verbKey = Object.keys(VERB).find((v) => last.toLowerCase().startsWith(v));
  if (verbKey) {
    const rest = last.slice(verbKey.length);
    const extra: Record<string, string> = {
      Document: "documento",
      Maintenance: "manutenção",
      Movement: "movimentação",
      Responsibility: "responsável",
    };
    return `${VERB[verbKey]} ${extra[rest] ? `${extra[rest]} de ` : ""}${area.toLowerCase()}`;
  }
  return `${area}: ${last}`;
}

export function ActivityLogCard() {
  const [userFilter, setUserFilter] = useState<string>("");
  const { data: users = [] } = trpc.users.list.useQuery() as any;
  const { data: events = [], isLoading } = trpc.audit.list.useQuery({
    limit: 300,
    userId: userFilter ? Number(userFilter) : undefined,
  }) as any;

  const rows = useMemo(() => events as any[], [events]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-xl">
          <History className="w-5 h-5" /> Registro de atividades
        </CardTitle>
        <CardDescription className="text-base">
          Quem fez cada ação no sistema (as 300 mais recentes). O registro começa a contar a partir desta atualização.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm font-semibold text-gray-700" htmlFor="audit-user">Filtrar por usuário:</label>
          <select
            id="audit-user"
            value={userFilter}
            onChange={(e) => setUserFilter(e.target.value)}
            className="h-11 min-w-[240px] rounded-md border border-gray-300 bg-white px-3 text-base"
          >
            <option value="">Todos os usuários</option>
            {(users as any[]).map((u) => (
              <option key={u.id} value={u.id}>{u.name || u.email}</option>
            ))}
          </select>
        </div>

        {isLoading ? (
          <div className="flex items-center gap-2 text-base text-gray-600"><Loader2 className="w-5 h-5 animate-spin" /> Carregando...</div>
        ) : rows.length === 0 ? (
          <p className="text-base text-gray-600">Nenhuma atividade registrada ainda.</p>
        ) : (
          <div className="max-h-[520px] overflow-auto rounded-md border">
            <table className="w-full text-base">
              <thead className="sticky top-0 bg-gray-100">
                <tr className="text-left">
                  <th className="px-3 py-2 font-bold">Data e hora</th>
                  <th className="px-3 py-2 font-bold">Usuário</th>
                  <th className="px-3 py-2 font-bold">Ação</th>
                  <th className="px-3 py-2 font-bold">Resultado</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((ev) => (
                  <tr key={ev.id} className="border-t">
                    <td className="px-3 py-2 whitespace-nowrap font-medium">
                      {new Date(ev.createdAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}
                    </td>
                    <td className="px-3 py-2 font-semibold">{ev.userName || ev.userEmail || "—"}</td>
                    <td className="px-3 py-2">{describeAction(ev.action)}</td>
                    <td className="px-3 py-2">
                      {ev.success ? (
                        <span className="font-semibold text-green-700">Feito</span>
                      ) : (
                        <span className="font-semibold text-red-700">Não concluído</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
