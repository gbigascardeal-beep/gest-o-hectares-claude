import { useMemo, useRef, useState } from "react";
import { ROLES, ROLE_LABEL, type Role } from "@shared/roles";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Copy, Download, FileUp, Loader2 } from "lucide-react";
import { toast } from "sonner";

type ParsedRow = {
  id?: number;
  openId?: string;
  name: string;
  email: string;
  role: Role;
  createdAt?: string;
  exists: boolean;
};

type ImportResult = {
  name: string;
  email: string;
  role: string;
  status: "criado" | "ignorado";
  reason?: string;
  tempPassword?: string;
};

/** Lê CSV com vírgula ou ponto e vírgula, aceitando campos entre aspas. */
function parseCsv(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (quoted) {
      if (c === '"' && clean[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && clean[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((v) => v.trim() !== "")) rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  row.push(field);
  if (row.some((v) => v.trim() !== "")) rows.push(row);
  return rows;
}

const normalizeHeader = (h: string) =>
  h.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();

export function ImportUsersDialog({
  open,
  onOpenChange,
  existingEmails,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existingEmails: string[];
}) {
  const utils = trpc.useUtils();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [results, setResults] = useState<ImportResult[] | null>(null);

  const existing = useMemo(() => new Set(existingEmails.map((e) => e.trim().toLowerCase())), [existingEmails]);

  const importMutation = trpc.users.importCsv.useMutation({
    onSuccess: (data) => {
      setResults(data.results as ImportResult[]);
      utils.users.list.invalidate();
      toast.success(`${data.created} usuário(s) importado(s)${data.skipped ? `, ${data.skipped} ignorado(s)` : ""}.`);
    },
    onError: (error) => toast.error(error.message || "Não foi possível importar"),
  });

  const reset = () => {
    setRows([]);
    setResults(null);
    setFileName("");
    if (fileRef.current) fileRef.current.value = "";
  };

  const handleFile = async (file: File) => {
    setResults(null);
    setFileName(file.name);
    const table = parseCsv(await file.text());
    if (table.length < 2) {
      toast.error("O arquivo não tem linhas de usuários.");
      setRows([]);
      return;
    }
    const header = table[0].map(normalizeHeader);
    const col = (...names: string[]) => header.findIndex((h) => names.includes(h));
    const iName = col("name", "nome");
    const iEmail = col("email", "e-mail");
    const iRole = col("role", "perfil", "funcao");
    const iId = col("id");
    const iOpen = col("openid");
    const iCreated = col("createdat", "criado em");
    if (iEmail < 0) {
      toast.error('Não encontrei a coluna de e-mail ("email") no arquivo.');
      setRows([]);
      return;
    }
    const parsed: ParsedRow[] = table.slice(1).map((r) => {
      const email = (r[iEmail] ?? "").trim().toLowerCase();
      const rawRole = (iRole >= 0 ? r[iRole] : "user")?.trim().toLowerCase() as Role;
      const idNum = iId >= 0 ? Number(r[iId]) : NaN;
      return {
        id: Number.isSafeInteger(idNum) && idNum > 0 ? idNum : undefined,
        openId: iOpen >= 0 ? r[iOpen]?.trim() || undefined : undefined,
        name: (iName >= 0 ? r[iName] : "")?.trim() || email,
        email,
        role: (ROLES as readonly string[]).includes(rawRole) ? rawRole : "user",
        createdAt: iCreated >= 0 ? r[iCreated]?.trim() || undefined : undefined,
        exists: existing.has(email),
      };
    });
    setRows(parsed.filter((r) => r.email));
  };

  const toImport = rows.filter((r) => !r.exists);

  const runImport = () => {
    importMutation.mutate({
      rows: rows.map(({ exists, ...r }) => r),
    });
  };

  const created = (results ?? []).filter((r) => r.status === "criado");

  const passwordsText = created.map((r) => `${r.name} — ${r.email} — senha provisória: ${r.tempPassword}`).join("\n");

  const downloadPasswords = () => {
    const csv =
      "nome;email;perfil;senha_provisoria\n" +
      created.map((r) => `${r.name};${r.email};${ROLE_LABEL[r.role as Role] ?? r.role};${r.tempPassword}`).join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "senhas-provisorias-usuarios.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Importar usuários (CSV)</DialogTitle>
          <DialogDescription>
            Escolha o arquivo exportado. Quem já tem cadastro (mesmo e-mail) é ignorado. Cada novo usuário recebe uma senha
            provisória, que aparece só uma vez no final.
          </DialogDescription>
        </DialogHeader>

        {!results && (
          <div className="space-y-4">
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFile(f);
              }}
            />
            <Button variant="outline" onClick={() => fileRef.current?.click()}>
              <FileUp className="w-4 h-4 mr-2" />
              {fileName ? "Escolher outro arquivo" : "Escolher arquivo CSV"}
            </Button>
            {fileName && <p className="text-sm text-muted-foreground">Arquivo: {fileName}</p>}

            {rows.length > 0 && (
              <>
                <p className="text-sm">
                  <strong>{toImport.length}</strong> usuário(s) serão cadastrados
                  {rows.length - toImport.length > 0 && (
                    <> e <strong>{rows.length - toImport.length}</strong> já existe(m) e será(ão) ignorado(s)</>
                  )}
                  .
                </p>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Nome</TableHead>
                      <TableHead>E-mail</TableHead>
                      <TableHead>Perfil</TableHead>
                      <TableHead>Situação</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((r) => (
                      <TableRow key={r.email}>
                        <TableCell>{r.name}</TableCell>
                        <TableCell>{r.email}</TableCell>
                        <TableCell>{ROLE_LABEL[r.role]}</TableCell>
                        <TableCell>
                          {r.exists ? <Badge variant="secondary">Já cadastrado</Badge> : <Badge>Novo</Badge>}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </>
            )}
          </div>
        )}

        {results && (
          <div className="space-y-4">
            {created.length > 0 ? (
              <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                <strong>Anote ou baixe as senhas agora.</strong> Por segurança, elas não aparecem de novo. Envie para cada
                pessoa a senha dela; depois de entrar, ela pode trocar a senha. Se perder, use "Redefinir senha" na lista de
                usuários.
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Nenhum usuário novo foi cadastrado.</p>
            )}
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nome</TableHead>
                  <TableHead>E-mail</TableHead>
                  <TableHead>Resultado</TableHead>
                  <TableHead>Senha provisória</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {results.map((r) => (
                  <TableRow key={r.email}>
                    <TableCell>{r.name}</TableCell>
                    <TableCell>{r.email}</TableCell>
                    <TableCell>
                      {r.status === "criado" ? <Badge>Cadastrado</Badge> : <Badge variant="secondary">{r.reason}</Badge>}
                    </TableCell>
                    <TableCell className="font-mono">{r.tempPassword ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        <DialogFooter className="gap-2">
          {!results ? (
            <Button onClick={runImport} disabled={toImport.length === 0 || importMutation.isPending}>
              {importMutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Importar {toImport.length > 0 ? `${toImport.length} usuário(s)` : ""}
            </Button>
          ) : (
            <>
              {created.length > 0 && (
                <>
                  <Button
                    variant="outline"
                    onClick={() => {
                      void navigator.clipboard.writeText(passwordsText).then(() => toast.success("Senhas copiadas"));
                    }}
                  >
                    <Copy className="w-4 h-4 mr-2" /> Copiar senhas
                  </Button>
                  <Button variant="outline" onClick={downloadPasswords}>
                    <Download className="w-4 h-4 mr-2" /> Baixar senhas
                  </Button>
                </>
              )}
              <Button
                onClick={() => {
                  reset();
                  onOpenChange(false);
                }}
              >
                Concluir
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
