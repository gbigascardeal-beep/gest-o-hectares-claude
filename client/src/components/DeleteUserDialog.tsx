import { useEffect, useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SearchPicker } from "@/components/SearchPicker";
import { Loader2, Trash2, UserRoundCog } from "lucide-react";
import { toast } from "sonner";

type Target = { id: number; name: string; email: string };

export function DeleteUserDialog({
  target,
  users,
  onClose,
}: {
  target: Target | null;
  users: { id: number; name: string | null; email: string | null; isActive?: boolean }[];
  onClose: () => void;
}) {
  const utils = trpc.useUtils();
  const [receiverId, setReceiverId] = useState("");
  const [confirmTransfer, setConfirmTransfer] = useState(false);

  useEffect(() => {
    setReceiverId("");
    setConfirmTransfer(false);
  }, [target?.id]);

  const activity = trpc.users.activity.useQuery(
    { id: target?.id ?? 0 },
    { enabled: !!target, staleTime: 0, refetchOnWindowFocus: false }
  );

  const done = (message: string) => {
    toast.success(message);
    utils.users.list.invalidate();
    onClose();
  };
  const deleteUser = trpc.users.delete.useMutation({
    onSuccess: () => done("Usuário excluído."),
    onError: (e) => toast.error(e.message, { duration: 12000 }),
  });
  const transfer = trpc.users.transferAndDelete.useMutation({
    onSuccess: (r) => done(`${r.moved} registro(s) transferido(s) e usuário excluído.`),
    onError: (e) => toast.error(e.message, { duration: 12000 }),
  });

  const total = activity.data?.total ?? 0;
  const busy = deleteUser.isPending || transfer.isPending;
  const receiver = users.find((u) => String(u.id) === receiverId);
  const options = users
    .filter((u) => u.id !== target?.id)
    .map((u) => ({
      value: String(u.id),
      label: u.name || u.email || `Usuário #${u.id}`,
      hint: u.email ?? undefined,
      keywords: u.email ?? "",
    }));

  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Excluir usuário</DialogTitle>
          <DialogDescription>
            <strong>{target?.name}</strong> ({target?.email})
          </DialogDescription>
        </DialogHeader>

        {activity.isLoading ? (
          <p className="text-sm flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Conferindo o histórico...
          </p>
        ) : total === 0 ? (
          <p className="text-sm">
            Este usuário não tem nenhum registro no sistema. Ele será excluído de vez. Isso não pode ser desfeito.
          </p>
        ) : (
          <div className="space-y-4 text-sm">
            <p>
              Este usuário tem <strong>{total} registro(s)</strong> no sistema (pedidos, movimentações, comentários ou
              históricos). Para excluir, passe esses registros para outro usuário:
            </p>
            <div className="space-y-1">
              <Label>Passar os registros para</Label>
              <SearchPicker
                options={options}
                value={receiverId}
                onChange={(v) => {
                  setReceiverId(v);
                  setConfirmTransfer(false);
                }}
                placeholder="Escolha quem vai receber os registros"
                searchPlaceholder="Pesquisar por nome ou e-mail"
                emptyText="Nenhum usuário encontrado."
              />
            </div>
            {receiver && (
              <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900">
                Depois disso, o histórico vai mostrar essas ações como feitas por <strong>{receiver.name || receiver.email}</strong>.
                Isso não pode ser desfeito.
              </div>
            )}
            <p className="text-muted-foreground">
              Se preferir manter o histórico com o nome original, feche esta janela e apenas desligue a chave "Ativo".
            </p>
          </div>
        )}

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          {!activity.isLoading && total === 0 && (
            <Button
              className="bg-red-600 text-white hover:bg-red-700"
              disabled={busy}
              onClick={() => target && deleteUser.mutate({ id: target.id })}
            >
              {deleteUser.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Trash2 className="w-4 h-4 mr-2" />}
              Sim, excluir
            </Button>
          )}
          {!activity.isLoading && total > 0 && !confirmTransfer && (
            <Button disabled={!receiverId || busy} onClick={() => setConfirmTransfer(true)}>
              <UserRoundCog className="w-4 h-4 mr-2" /> Transferir registros e excluir
            </Button>
          )}
          {!activity.isLoading && total > 0 && confirmTransfer && (
            <Button
              className="bg-red-600 text-white hover:bg-red-700"
              disabled={busy}
              onClick={() => target && transfer.mutate({ id: target.id, targetId: Number(receiverId) })}
            >
              {transfer.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Trash2 className="w-4 h-4 mr-2" />}
              Confirmar: transferir {total} e excluir
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
