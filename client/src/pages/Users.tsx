import { ROLES, ROLE_LABEL, type Role } from "@shared/roles";
import { useState } from "react";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FileUp, KeyRound, Plus, Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ImportUsersDialog } from "@/components/ImportUsersDialog";
import { toast } from "sonner";


export default function Users() {
  const { user: me } = useAuth();
  const utils = trpc.useUtils();
  const { data: users = [], isLoading } = trpc.users.list.useQuery(undefined, { enabled: me?.role === "admin" });

  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id: number; name: string; email: string } | null>(null);
  const deleteUser = trpc.users.delete.useMutation({
    onSuccess: () => {
      toast.success("Usuário excluído.");
      setDeleteTarget(null);
      utils.users.list.invalidate();
    },
    onError: (error) => {
      toast.error(error.message, { duration: 12000 });
      setDeleteTarget(null);
    },
  });
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "user" as Role });
  const [resetTarget, setResetTarget] = useState<{ id: number; name: string } | null>(null);
  const [newPassword, setNewPassword] = useState("");

  const refresh = () => utils.users.list.invalidate();
  const onError = (error: { message: string }) => toast.error(error.message);

  const createUser = trpc.users.create.useMutation({
    onSuccess: () => {
      toast.success("Usuário criado!");
      setCreateOpen(false);
      setForm({ name: "", email: "", password: "", role: "user" });
      refresh();
    },
    onError,
  });
  const updateUser = trpc.users.update.useMutation({ onSuccess: refresh, onError });
  const resetPassword = trpc.users.resetPassword.useMutation({
    onSuccess: () => {
      toast.success("Senha redefinida!");
      setResetTarget(null);
      setNewPassword("");
    },
    onError,
  });

  if (me?.role !== "admin") {
    return <div className="p-6 text-muted-foreground">Apenas administradores podem gerenciar usuários.</div>;
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Usuários</h1>
          <p className="text-sm text-muted-foreground">Só entra no sistema quem for cadastrado aqui.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setImportOpen(true)}>
            <FileUp className="w-4 h-4 mr-2" /> Importar usuários (CSV)
          </Button>
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="w-4 h-4 mr-2" /> Novo usuário
          </Button>
        </div>
      </div>
      <ImportUsersDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        existingEmails={(users as any[]).map((u) => u.email ?? "").filter(Boolean)}
      />

      <Card>
        <CardHeader>
          <CardTitle>Acessos</CardTitle>
          <CardDescription>
            Administrador: tudo. Gerente: tudo, menos a tela de Usuários. Comprador: solicitações, ordens de compra e fornecedores. Supervisor: abre solicitações de compra e requisições de saída. Supervisor de almoxarifado: entrega requisições e controla o estoque. Usuário: somente consulta.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nome</TableHead>
                <TableHead>E-mail</TableHead>
                <TableHead>Perfil</TableHead>
                <TableHead>Ativo</TableHead>
                <TableHead className="text-right">Senha</TableHead>
                <TableHead className="text-right">Excluir</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground">Carregando...</TableCell>
                </TableRow>
              )}
              {users.map((u) => {
                const isMe = u.id === me?.id;
                return (
                  <TableRow key={u.id}>
                    <TableCell className="font-medium">
                      {u.name} {isMe && <Badge variant="secondary" className="ml-2">você</Badge>}
                    </TableCell>
                    <TableCell>{u.email}</TableCell>
                    <TableCell>
                      <Select
                        value={u.role}
                        disabled={isMe}
                        onValueChange={(role) => updateUser.mutate({ id: u.id, role: role as Role })}
                      >
                        <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {ROLES.map((r) => (
                            <SelectItem key={r} value={r}>{ROLE_LABEL[r]}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={u.isActive}
                        disabled={isMe}
                        onCheckedChange={(isActive) => updateUser.mutate({ id: u.id, isActive })}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button variant="outline" size="sm" onClick={() => setResetTarget({ id: u.id, name: u.name ?? u.email ?? "" })}>
                        <KeyRound className="w-4 h-4 mr-2" /> Redefinir
                      </Button>
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isMe}
                        title={isMe ? "Você não pode excluir o seu próprio usuário" : "Excluir usuário"}
                        className="text-red-700 border-red-200 hover:bg-red-50 hover:text-red-800"
                        onClick={() => setDeleteTarget({ id: u.id, name: u.name ?? "", email: u.email ?? "" })}
                      >
                        <Trash2 className="w-4 h-4 mr-2" /> Excluir
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Novo usuário</DialogTitle>
            <DialogDescription>Passe o e-mail e a senha inicial para a pessoa. Ela pode trocar depois em "Minha conta".</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Nome</Label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label>E-mail</Label>
              <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label>Senha inicial (mín. 8 caracteres)</Label>
              <Input type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label>Perfil</Label>
              <Select value={form.role} onValueChange={(role) => setForm({ ...form, role: role as Role })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {ROLES.map((r) => (
                    <SelectItem key={r} value={r}>{ROLE_LABEL[r]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancelar</Button>
            <Button disabled={createUser.isPending} onClick={() => createUser.mutate(form)}>Criar usuário</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!resetTarget} onOpenChange={(open) => !open && setResetTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Redefinir senha</DialogTitle>
            <DialogDescription>Nova senha para {resetTarget?.name}.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label>Nova senha (mín. 8 caracteres)</Label>
            <Input type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResetTarget(null)}>Cancelar</Button>
            <Button
              disabled={resetPassword.isPending}
              onClick={() => resetTarget && resetPassword.mutate({ id: resetTarget.id, newPassword })}
            >
              Salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir usuário?</AlertDialogTitle>
            <AlertDialogDescription>
              Vai excluir <strong>{deleteTarget?.name}</strong> ({deleteTarget?.email}) de vez. Isso não pode ser desfeito.
              Se a pessoa já tiver feito alguma coisa no sistema, a exclusão é bloqueada para não perder o histórico — nesse
              caso, desligue a chave "Ativo".
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteUser.isPending}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteUser.isPending}
              className="bg-red-600 text-white hover:bg-red-700"
              onClick={(e) => {
                e.preventDefault();
                if (deleteTarget) deleteUser.mutate({ id: deleteTarget.id });
              }}
            >
              {deleteUser.isPending ? "Excluindo..." : "Sim, excluir"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
