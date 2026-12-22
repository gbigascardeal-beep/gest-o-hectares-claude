import { useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Database, Download, FileUp, Loader2 } from "lucide-react";
import { toast } from "sonner";

const TABLE_LABEL: Record<string, string> = {
  users: "Usuários",
  cost_centers: "Centros de custo",
  suppliers: "Fornecedores",
  products: "Produtos",
  stock_movements: "Movimentações de estoque",
  purchase_orders: "Ordens de compra",
  purchase_order_items: "Itens das ordens de compra",
  purchase_order_installments: "Parcelas das ordens de compra",
  purchase_requests: "Solicitações de compra",
  purchase_request_items: "Itens das solicitações",
  purchase_request_history: "Histórico das solicitações",
  purchase_request_comments: "Comentários das solicitações",
  purchase_request_attachments: "Anexos das solicitações",
  exit_requests: "Requisições de saída",
  exit_request_items: "Itens das requisições de saída",
  exit_request_history: "Histórico das requisições de saída",
  assets: "Bens patrimoniais",
  asset_categories: "Categorias de patrimônio",
  asset_locations: "Locais de patrimônio",
  asset_movements: "Movimentações de patrimônio",
  asset_history: "Histórico do patrimônio",
  asset_tool_loans: "Empréstimos de ferramentas",
  audit_logs: "Registro de ações",
  supplier_catalog_profiles: "Perfis do catálogo de fornecedores",
  document_sequences: "Numeração de documentos",
};
const label = (t: string) => TABLE_LABEL[t] ?? t;

type ImportResult = {
  tables: { table: string; total: number; inserted: number; merged: number; renumbered: number }[];
  newUsers: { name: string; email: string; tempPassword: string }[];
  notes: string[];
};

export function ImportBackupCard() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [content, setContent] = useState<string>("");
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<{ generatedAt: string | null; counts: Record<string, number>; alreadyImported: boolean } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const utils = trpc.useUtils();

  const previewMutation = trpc.dataImport.previewManus.useMutation({
    onSuccess: (data) => setPreview(data),
    onError: (e) => {
      toast.error(e.message);
      setPreview(null);
    },
  });
  const importMutation = trpc.dataImport.importManus.useMutation({
    onSuccess: (data) => {
      setResult(data as ImportResult);
      setConfirming(false);
      utils.invalidate();
      toast.success("Backup importado com sucesso!");
    },
    onError: (e) => {
      setConfirming(false);
      toast.error(e.message, { duration: 15000 });
    },
  });

  const pick = async (file: File) => {
    setResult(null);
    setPreview(null);
    setFileName(file.name);
    const text = await file.text();
    setContent(text);
    previewMutation.mutate({ content: text });
  };

  const downloadPasswords = () => {
    if (!result) return;
    const csv =
      "nome;email;senha_provisoria\n" + result.newUsers.map((u) => `${u.name};${u.email};${u.tempPassword}`).join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "senhas-provisorias-importacao.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const counts = preview ? Object.entries(preview.counts).filter(([, n]) => n > 0) : [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Database className="w-5 h-5" /> Importar backup do sistema antigo (Manus)
        </CardTitle>
        <CardDescription>
          Traz produtos, fornecedores, movimentações, ordens e solicitações de compra, requisições, patrimônio e históricos,
          juntando com o que já está cadastrado aqui. Itens repetidos (mesmo e-mail, centro de custo, CNPJ ou nome de
          produto) não são duplicados. Se der qualquer erro, nada é alterado.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void pick(f);
          }}
        />

        {!result && (
          <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={importMutation.isPending}>
            <FileUp className="w-4 h-4 mr-2" />
            {fileName ? "Escolher outro arquivo" : "Escolher arquivo de backup (.json)"}
          </Button>
        )}
        {fileName && !result && <p className="text-sm text-muted-foreground">Arquivo: {fileName}</p>}
        {previewMutation.isPending && (
          <p className="text-sm flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Lendo o arquivo...
          </p>
        )}

        {preview && !result && (
          <div className="space-y-3">
            {preview.generatedAt && (
              <p className="text-sm">
                Backup gerado em <strong>{new Date(preview.generatedAt).toLocaleString("pt-BR")}</strong>.
              </p>
            )}
            {preview.alreadyImported ? (
              <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                Este backup <strong>já foi importado</strong>. Para não duplicar os dados, ele não pode ser importado de novo.
              </div>
            ) : (
              <>
                <div className="max-h-72 overflow-y-auto rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>O que tem no arquivo</TableHead>
                        <TableHead className="text-right">Registros</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {counts.map(([t, n]) => (
                        <TableRow key={t}>
                          <TableCell>{label(t)}</TableCell>
                          <TableCell className="text-right">{n.toLocaleString("pt-BR")}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {!confirming ? (
                  <Button onClick={() => setConfirming(true)}>Importar estes dados</Button>
                ) : (
                  <div className="rounded-md border p-3 space-y-3">
                    <p className="text-sm">
                      Confirma a importação? Os dados serão <strong>somados</strong> aos que já existem. As ordens de compra
                      antigas entram como <strong>Entregue</strong>, sem mexer no estoque. Isso pode levar até 1 minuto: não
                      feche a página.
                    </p>
                    <div className="flex gap-2">
                      <Button variant="outline" onClick={() => setConfirming(false)} disabled={importMutation.isPending}>
                        Voltar
                      </Button>
                      <Button onClick={() => importMutation.mutate({ content })} disabled={importMutation.isPending}>
                        {importMutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                        {importMutation.isPending ? "Importando..." : "Sim, importar agora"}
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {result && (
          <div className="space-y-4">
            <div className="rounded-md border border-green-300 bg-green-50 p-3 text-sm text-green-900">
              Importação concluída. Confira o resumo abaixo.
            </div>
            <div className="max-h-80 overflow-y-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tabela</TableHead>
                    <TableHead className="text-right">No arquivo</TableHead>
                    <TableHead className="text-right">Cadastrados</TableHead>
                    <TableHead className="text-right">Juntados com existentes</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {result.tables.map((r) => (
                    <TableRow key={r.table}>
                      <TableCell>{label(r.table)}</TableCell>
                      <TableCell className="text-right">{r.total}</TableCell>
                      <TableCell className="text-right">{r.inserted}</TableCell>
                      <TableCell className="text-right">{r.merged}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {result.newUsers.length > 0 && (
              <div className="space-y-2">
                <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                  <strong>{result.newUsers.length} usuário(s) novo(s) receberam senha provisória.</strong> Baixe agora: as senhas
                  não aparecem de novo.
                </div>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Nome</TableHead>
                      <TableHead>E-mail</TableHead>
                      <TableHead>Senha provisória</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {result.newUsers.map((u) => (
                      <TableRow key={u.email}>
                        <TableCell>{u.name}</TableCell>
                        <TableCell>{u.email}</TableCell>
                        <TableCell className="font-mono">{u.tempPassword}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <Button variant="outline" onClick={downloadPasswords}>
                  <Download className="w-4 h-4 mr-2" /> Baixar senhas
                </Button>
              </div>
            )}
            {result.notes.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer font-medium">Observações ({result.notes.length})</summary>
                <ul className="list-disc pl-5 mt-2 space-y-1 text-muted-foreground">
                  {result.notes.map((n, i) => (
                    <li key={i}>{n}</li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
