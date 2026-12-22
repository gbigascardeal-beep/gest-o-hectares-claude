import { useAuth } from "@/_core/hooks/useAuth";
import { can } from "@shared/roles";
import { useMemo, useState, type FormEvent } from "react";
import { trpc } from "@/lib/trpc";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ArrowDown, ArrowUp, Edit2, Search, Trash2, X } from "lucide-react";
import { toast } from "sonner";

type PeriodKey = "all" | "today" | "7d" | "30d" | "month" | "lastMonth" | "custom";

type MovementFilters = {
  search: string;
  type: "all" | "entrada" | "saida";
  productId: string;
  costCenterId: string;
  period: PeriodKey;
  startDate: string;
  endDate: string;
};

const EMPTY_FILTERS: MovementFilters = {
  search: "",
  type: "all",
  productId: "all",
  costCenterId: "all",
  period: "all",
  startDate: "",
  endDate: "",
};

const toInputDate = (d: Date) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

function periodRange(period: PeriodKey): { startDate: string; endDate: string } {
  const today = new Date();
  const back = (days: number) => {
    const d = new Date(today);
    d.setDate(d.getDate() - days);
    return d;
  };
  switch (period) {
    case "today":
      return { startDate: toInputDate(today), endDate: toInputDate(today) };
    case "7d":
      return { startDate: toInputDate(back(6)), endDate: toInputDate(today) };
    case "30d":
      return { startDate: toInputDate(back(29)), endDate: toInputDate(today) };
    case "month":
      return {
        startDate: toInputDate(new Date(today.getFullYear(), today.getMonth(), 1)),
        endDate: toInputDate(today),
      };
    case "lastMonth":
      return {
        startDate: toInputDate(new Date(today.getFullYear(), today.getMonth() - 1, 1)),
        endDate: toInputDate(new Date(today.getFullYear(), today.getMonth(), 0)),
      };
    default:
      return { startDate: "", endDate: "" };
  }
}

const normalizeText = (value: unknown) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const money = (value: number) =>
  value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export default function Stock() {
  const { user } = useAuth();
  const canMove = can(user?.role, "handleStock");
  const isAdmin = user?.role === "admin";
  const [isOpen, setIsOpen] = useState(false);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [movementType, setMovementType] = useState<"entrada" | "saida">("entrada");
  const [selectedMovement, setSelectedMovement] = useState<any>(null);
  const [formData, setFormData] = useState({
    productId: "",
    quantity: "",
    costCenterId: "",
    lote: "",
    pricePerUnit: "",
    notes: "",
  });

  const { data: products = [] } = trpc.products.list.useQuery({});
  const { data: costCenters = [] } = trpc.costCenters.list.useQuery();
  const { data: movements = [], refetch: refetchMovements } = trpc.stockMovements.list.useQuery({});

  // Filtros: "draft" é o que está nos campos; "applied" só muda ao clicar em Pesquisar.
  const [draft, setDraft] = useState<MovementFilters>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<MovementFilters>(EMPTY_FILTERS);

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (applied.search.trim()) n++;
    if (applied.type !== "all") n++;
    if (applied.productId !== "all") n++;
    if (applied.costCenterId !== "all") n++;
    if (applied.startDate || applied.endDate) n++;
    return n;
  }, [applied]);

  const filteredMovements = useMemo(() => {
    const term = normalizeText(applied.search.trim());
    const start = applied.startDate ? new Date(`${applied.startDate}T00:00:00`) : null;
    const end = applied.endDate ? new Date(`${applied.endDate}T23:59:59.999`) : null;
    return (movements || []).filter((m: any) => {
      if (applied.type !== "all" && m.type !== applied.type) return false;
      if (applied.productId !== "all" && String(m.productId) !== applied.productId) return false;
      if (applied.costCenterId !== "all" && String(m.costCenterId) !== applied.costCenterId) return false;
      const when = new Date(m.createdAt);
      if (start && when < start) return false;
      if (end && when > end) return false;
      if (term) {
        const product = (products || []).find((p) => p.id === m.productId);
        const haystack = normalizeText(
          [
            product?.description,
            m.productId,
            `#${m.productId}`,
            m.id,
            `#${m.id}`,
            m.lote,
            m.notes,
          ].join(" ")
        );
        if (!term.split(/\s+/).every((word) => haystack.includes(word))) return false;
      }
      return true;
    });
  }, [movements, products, applied]);

  const summary = useMemo(() => {
    let entradas = 0;
    let saidas = 0;
    let valorEntradas = 0;
    for (const m of filteredMovements as any[]) {
      const qty = Number(m.quantity) || 0;
      if (m.type === "entrada") {
        entradas += qty;
        const price = Number(m.pricePerUnit);
        if (Number.isFinite(price)) valorEntradas += price * qty;
      } else {
        saidas += qty;
      }
    }
    return { entradas, saidas, saldo: entradas - saidas, valorEntradas };
  }, [filteredMovements]);

  const runSearch = (e?: FormEvent) => {
    e?.preventDefault();
    if (draft.startDate && draft.endDate && draft.startDate > draft.endDate) {
      toast.error("A data inicial não pode ser depois da data final");
      return;
    }
    setApplied({ ...draft });
  };

  const clearFilters = () => {
    setDraft(EMPTY_FILTERS);
    setApplied(EMPTY_FILTERS);
  };

  const changePeriod = (period: PeriodKey) => {
    if (period === "custom") {
      setDraft({ ...draft, period });
      return;
    }
    setDraft({ ...draft, period, ...periodRange(period) });
  };

  const createMovementMutation = trpc.stockMovements.create.useMutation({
    onSuccess: () => {
      toast.success(
        movementType === "entrada"
          ? "Entrada registrada com sucesso!"
          : "Saída registrada com sucesso!"
      );
      setFormData({
        productId: "",
        quantity: "",
        costCenterId: "",
        lote: "",
        pricePerUnit: "",
        notes: "",
      });
      setIsOpen(false);
      refetchMovements();
    },
    onError: (error) => {
      toast.error(error.message || "Erro ao registrar movimentação");
    },
  });

  const updateMovementMutation = trpc.stockMovements.update.useMutation({
    onSuccess: () => {
      toast.success("Movimentação atualizada com sucesso!");
      setFormData({
        productId: "",
        quantity: "",
        costCenterId: "",
        lote: "",
        pricePerUnit: "",
        notes: "",
      });
      setIsEditOpen(false);
      setSelectedMovement(null);
      refetchMovements();
    },
    onError: (error) => {
      toast.error(error.message || "Erro ao atualizar movimentação");
    },
  });

  const deleteMovementMutation = trpc.stockMovements.delete.useMutation({
    onSuccess: () => {
      toast.success("Movimentação excluída com sucesso!");
      setIsDeleteOpen(false);
      setSelectedMovement(null);
      refetchMovements();
    },
    onError: (error) => {
      toast.error(error.message || "Erro ao excluir movimentação");
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (!formData.productId || !formData.quantity || !formData.costCenterId) {
      toast.error("Preencha todos os campos obrigatórios");
      return;
    }

    const quantity = parseInt(formData.quantity);
    if (isNaN(quantity) || quantity < 1) {
      toast.error("Quantidade deve ser maior que 0");
      return;
    }

    createMovementMutation.mutate({
      productId: parseInt(formData.productId),
      type: movementType,
      quantity: quantity,
      costCenterId: parseInt(formData.costCenterId),
      lote: formData.lote || undefined,
      pricePerUnit: formData.pricePerUnit ? parseFloat(formData.pricePerUnit) : undefined,
      notes: formData.notes || undefined,
    });
  };

  const handleEditSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (!selectedMovement || !formData.quantity) {
      toast.error("Preencha todos os campos obrigatórios");
      return;
    }

    const quantity = parseInt(formData.quantity);
    if (isNaN(quantity) || quantity < 1) {
      toast.error("Quantidade deve ser maior que 0");
      return;
    }

    updateMovementMutation.mutate({
      id: selectedMovement.id,
      quantity: quantity,
      lote: formData.lote || undefined,
      pricePerUnit: formData.pricePerUnit ? parseFloat(formData.pricePerUnit) : undefined,
      notes: formData.notes || undefined,
    });
  };

  const openEditDialog = (movement: any) => {
    setSelectedMovement(movement);
    setFormData({
      productId: movement.productId.toString(),
      quantity: movement.quantity.toString(),
      costCenterId: movement.costCenterId.toString(),
      lote: movement.lote || "",
      pricePerUnit: movement.pricePerUnit || "",
      notes: movement.notes || "",
    });
    setIsEditOpen(true);
  };

  const openDeleteDialog = (movement: any) => {
    setSelectedMovement(movement);
    setIsDeleteOpen(true);
  };

  const handleDelete = () => {
    if (selectedMovement) {
      deleteMovementMutation.mutate(selectedMovement.id);
    }
  };

  const getProductName = (productId: number) => {
    return (products || []).find((p) => p.id === productId)?.description || "Produto desconhecido";
  };

  const getCostCenterName = (costCenterId: number) => {
    return (costCenters || []).find((cc) => cc.id === costCenterId)?.name || "Centro desconhecido";
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Movimentações</h1>
          <p className="text-muted-foreground mt-2">Entradas de produtos e histórico de movimentações. A saída é feita pela Requisição de Saída.</p>
        </div>
        <Dialog open={isOpen} onOpenChange={setIsOpen}>
          {canMove && (
            <DialogTrigger asChild>
              <Button>
                <ArrowUp className="w-4 h-4 mr-2" />
                Nova Movimentação
              </Button>
            </DialogTrigger>
          )}
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Registrar Movimentação</DialogTitle>
              <DialogDescription>
                Registre uma entrada ou saída de produto do estoque
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <Label htmlFor="type">Tipo de Movimentação *</Label>
                <Select value={movementType} onValueChange={(value: any) => setMovementType(value)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="entrada">Entrada</SelectItem>
                    {isAdmin && <SelectItem value="saida">Saída</SelectItem>}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label htmlFor="product">Produto *</Label>
                <Select value={formData.productId} onValueChange={(value) => setFormData({ ...formData, productId: value })}>
                  <SelectTrigger>
                    <SelectValue placeholder="Selecione um produto" />
                  </SelectTrigger>
                  <SelectContent>
                    {products.map((p) => (
                      <SelectItem key={p.id} value={p.id.toString()}>
                        {p.description}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="quantity">Quantidade *</Label>
                  <Input
                    id="quantity"
                    type="number"
                    placeholder="0"
                    value={formData.quantity}
                    onChange={(e) => setFormData({ ...formData, quantity: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor="costCenter">Centro de Custo *</Label>
                  <Select value={formData.costCenterId} onValueChange={(value) => setFormData({ ...formData, costCenterId: value })}>
                    <SelectTrigger>
                      <SelectValue placeholder="Selecione" />
                    </SelectTrigger>
                    <SelectContent>
                      {costCenters.map((cc) => (
                        <SelectItem key={cc.id} value={cc.id.toString()}>
                          {cc.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="lote">Lote</Label>
                  <Input
                    id="lote"
                    placeholder="Ex: LOT-2025-001"
                    value={formData.lote}
                    onChange={(e) => setFormData({ ...formData, lote: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor="pricePerUnit">Preço do Produto (R$)</Label>
                  <Input
                    id="pricePerUnit"
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={formData.pricePerUnit}
                    onChange={(e) => setFormData({ ...formData, pricePerUnit: e.target.value })}
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="notes">Observações</Label>
                <Input
                  id="notes"
                  placeholder="Adicione observações sobre a movimentação"
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                />
              </div>

              <Button type="submit" className="w-full" disabled={createMovementMutation.isPending}>
                {createMovementMutation.isPending ? "Registrando..." : "Registrar Movimentação"}
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      {/* Filtros */}
      <Card>
        <CardHeader className="pb-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle>Filtros de movimentações</CardTitle>
              <CardDescription className="mt-1">
                Combine os filtros e clique em Pesquisar para atualizar o histórico e os resumos.
              </CardDescription>
            </div>
            <span
              className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                activeFilterCount > 0 ? "border-primary bg-primary text-primary-foreground" : "bg-background"
              }`}
            >
              {activeFilterCount === 0
                ? "Sem filtros ativos"
                : `${activeFilterCount} filtro${activeFilterCount > 1 ? "s" : ""} ativo${activeFilterCount > 1 ? "s" : ""}`}
            </span>
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={runSearch} className="space-y-4">
            <div className="grid gap-4 md:grid-cols-4">
              <div className="md:col-span-3">
                <Label htmlFor="filter-search">Pesquisar movimentações</Label>
                <Input
                  id="filter-search"
                  placeholder="Produto, código (ID), lote ou observações"
                  value={draft.search}
                  onChange={(e) => setDraft({ ...draft, search: e.target.value })}
                />
              </div>
              <div>
                <Label>Tipo de movimentação</Label>
                <Select value={draft.type} onValueChange={(value: any) => setDraft({ ...draft, type: value })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos os tipos</SelectItem>
                    <SelectItem value="entrada">Entradas</SelectItem>
                    <SelectItem value="saida">Saídas</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <Label>Produto</Label>
                <Select value={draft.productId} onValueChange={(value) => setDraft({ ...draft, productId: value })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos os produtos</SelectItem>
                    {[...products]
                      .sort((a, b) => a.description.localeCompare(b.description, "pt-BR"))
                      .map((p) => (
                        <SelectItem key={p.id} value={p.id.toString()}>
                          {p.description}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Centro de custo</Label>
                <Select value={draft.costCenterId} onValueChange={(value) => setDraft({ ...draft, costCenterId: value })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos os centros de custo</SelectItem>
                    {costCenters.map((cc) => (
                      <SelectItem key={cc.id} value={cc.id.toString()}>
                        {cc.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-4">
              <div className="md:col-span-2">
                <Label>Período</Label>
                <Select value={draft.period} onValueChange={(value: any) => changePeriod(value)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Tudo</SelectItem>
                    <SelectItem value="today">Hoje</SelectItem>
                    <SelectItem value="7d">Últimos 7 dias</SelectItem>
                    <SelectItem value="30d">Últimos 30 dias</SelectItem>
                    <SelectItem value="month">Este mês</SelectItem>
                    <SelectItem value="lastMonth">Mês passado</SelectItem>
                    <SelectItem value="custom">Personalizado (escolher datas)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="filter-start">Data inicial</Label>
                <Input
                  id="filter-start"
                  type="date"
                  value={draft.startDate}
                  onChange={(e) => setDraft({ ...draft, startDate: e.target.value, period: "custom" })}
                />
              </div>
              <div>
                <Label htmlFor="filter-end">Data final</Label>
                <Input
                  id="filter-end"
                  type="date"
                  value={draft.endDate}
                  onChange={(e) => setDraft({ ...draft, endDate: e.target.value, period: "custom" })}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="text-sm text-muted-foreground">
                O histórico e os resumos mostram os filtros aplicados.
              </p>
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={clearFilters}>
                  <X className="w-4 h-4 mr-2" />
                  Limpar filtros
                </Button>
                <Button type="submit">
                  <Search className="w-4 h-4 mr-2" />
                  Pesquisar
                </Button>
              </div>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Resumos */}
      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Movimentações</CardDescription>
            <CardTitle className="text-2xl">{filteredMovements.length}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1">
              <ArrowUp className="w-4 h-4 text-green-700" /> Entradas (unidades)
            </CardDescription>
            <CardTitle className="text-2xl text-green-800">{summary.entradas}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1">
              <ArrowDown className="w-4 h-4 text-red-700" /> Saídas (unidades)
            </CardDescription>
            <CardTitle className="text-2xl text-red-800">{summary.saidas}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Valor das entradas</CardDescription>
            <CardTitle className="text-2xl">{money(summary.valorEntradas)}</CardTitle>
          </CardHeader>
        </Card>
      </div>

      {/* Movements List */}
      <Card>
        <CardHeader>
          <CardTitle>Histórico de Movimentações</CardTitle>
          <CardDescription>
            {activeFilterCount > 0
              ? `${filteredMovements.length} de ${movements.length} movimentação(ões) com os filtros aplicados`
              : `${movements.length} movimentação(ões) registrada(s)`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {filteredMovements.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b">
                    <th className="text-left py-3 px-2">Código</th>
                    <th className="text-left py-3 px-2">Produto</th>
                    <th className="text-center py-3 px-2">Tipo</th>
                    <th className="text-right py-3 px-2">Quantidade</th>
                    <th className="text-left py-3 px-2">Centro de Custo</th>
                    <th className="text-left py-3 px-2">Lote</th>
                    <th className="text-left py-3 px-2">Data</th>
                    <th className="text-left py-3 px-2">Observações</th>
                    <th className="text-center py-3 px-2">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredMovements.map((movement) => (
                    <tr key={movement.id} className="border-b hover:bg-muted/50">
                      <td className="py-3 px-2 text-muted-foreground">#{movement.productId}</td>
                      <td className="py-3 px-2">{getProductName(movement.productId)}</td>
                      <td className="text-center py-3 px-2">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium ${
                            movement.type === "entrada"
                              ? "bg-green-100 text-green-800"
                              : "bg-red-100 text-red-800"
                          }`}
                        >
                          {movement.type === "entrada" ? (
                            <ArrowUp className="w-3 h-3" />
                          ) : (
                            <ArrowDown className="w-3 h-3" />
                          )}
                          {movement.type === "entrada" ? "Entrada" : "Saída"}
                        </span>
                      </td>
                      <td className="text-right py-3 px-2 font-medium">{movement.quantity}</td>
                      <td className="py-3 px-2">{getCostCenterName(movement.costCenterId)}</td>
                      <td className="py-3 px-2">{movement.lote || "-"}</td>
                      <td className="py-3 px-2 text-xs text-muted-foreground">
                        {new Date(movement.createdAt).toLocaleDateString("pt-BR")}
                      </td>
                      <td className="py-3 px-2 text-xs text-muted-foreground">
                        {movement.notes || "-"}
                      </td>
                      <td className="text-center py-3 px-2">
                        {canMove && (
<div className="flex gap-2 justify-center">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openEditDialog(movement)}
                            title="Editar movimentação"
                          >
                            <Edit2 className="w-4 h-4 text-blue-600" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openDeleteDialog(movement)}
                            title="Excluir movimentação"
                          >
                            <Trash2 className="w-4 h-4 text-red-600" />
                          </Button>
                        </div>
)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground text-center py-8">
              {movements.length > 0
                ? "Nenhuma movimentação encontrada com estes filtros. Tente mudar ou limpar os filtros."
                : "Nenhuma movimentação registrada"}
            </p>
          )}
        </CardContent>
      </Card>

      {/* Edit Dialog */}
      <Dialog open={isEditOpen} onOpenChange={setIsEditOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Editar Movimentação</DialogTitle>
            <DialogDescription>
              Atualize os dados da movimentação
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleEditSubmit} className="space-y-4">
            <div>
              <Label htmlFor="edit-product">Produto</Label>
              <Input
                id="edit-product"
                value={getProductName(parseInt(formData.productId))}
                disabled
              />
            </div>

            <div>
              <Label htmlFor="edit-quantity">Quantidade</Label>
              <Input
                id="edit-quantity"
                type="number"
                placeholder="0"
                value={formData.quantity}
                onChange={(e) => setFormData({ ...formData, quantity: e.target.value })}
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="edit-lote">Lote</Label>
                <Input
                  id="edit-lote"
                  placeholder="Ex: LOT-2025-001"
                  value={formData.lote}
                  onChange={(e) => setFormData({ ...formData, lote: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="edit-pricePerUnit">Preço do Produto (R$)</Label>
                <Input
                  id="edit-pricePerUnit"
                  type="number"
                  step="0.01"
                  placeholder="0.00"
                  value={formData.pricePerUnit}
                  onChange={(e) => setFormData({ ...formData, pricePerUnit: e.target.value })}
                />
              </div>
            </div>

            <div>
              <Label htmlFor="edit-notes">Observações</Label>
              <Input
                id="edit-notes"
                placeholder="Adicione observações"
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
              />
            </div>

            <Button
              type="submit"
              className="w-full"
              disabled={updateMovementMutation.isPending}
            >
              {updateMovementMutation.isPending ? "Atualizando..." : "Atualizar Movimentação"}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Alert Dialog */}
      <AlertDialog open={isDeleteOpen} onOpenChange={setIsDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirmar Exclusão</AlertDialogTitle>
            <AlertDialogDescription>
              Tem certeza que deseja excluir a movimentação de {selectedMovement?.quantity} unidades de "{getProductName(selectedMovement?.productId)}"? Esta ação não pode ser desfeita.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex gap-4">
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={deleteMovementMutation.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleteMovementMutation.isPending ? "Excluindo..." : "Excluir"}
            </AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
