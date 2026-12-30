import { useState, useEffect, useRef } from "react";
import { formatQty } from "@shared/quantity";
import { ACCEPTED_ATTACHMENTS, MAX_ATTACHMENT_MB, fileMime, fileToBase64, formatBytes, validateAttachment } from "@/lib/fileUpload";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useLocation } from "wouter";
import { Trash2, Plus, ArrowLeft } from "lucide-react";
import { toast } from "sonner";

interface RequestItem {
  id?: string;
  productCode?: string;
  description: string;
  quantity: number;
  unit: string;
  desiredBrand?: string;
  suggestedSupplier?: string;
  estimatedValue: number;
  itemObservation?: string;
  referenceLink?: string;
}

const normalizeLink = (value?: string) => {
  const v = (value || "").trim();
  if (!v) return "";
  return /^https?:\/\//i.test(v) ? v : `https://${v}`;
};

export default function NewPurchaseRequest() {
  const [, navigate] = useLocation();
  const [formData, setFormData] = useState({
    sector: "",
    costCenterId: "",
    priority: "media" as "baixa" | "media" | "alta" | "urgente",
    desiredDate: "",
    observations: "",
  });

  const [items, setItems] = useState<RequestItem[]>([]);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const uploadAttachment = trpc.purchaseRequests.uploadAttachment.useMutation();
  const [currentItem, setCurrentItem] = useState<RequestItem>({
    productCode: "",
    description: "",
    quantity: 1,
    unit: "UND",
    estimatedValue: 0,
  });

  const [deleteItemId, setDeleteItemId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitInProgressRef = useRef(false);

  const { data: costCenters = [] } = trpc.costCenters.list.useQuery();
  const createRequest = trpc.purchaseRequests.create.useMutation();

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      submitInProgressRef.current = false;
    };
  }, []);

  const handleFormChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleSelectChange = (name: string, value: string) => {
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleItemChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setCurrentItem((prev) => ({
      ...prev,
      [name]: name === "quantity" || name === "estimatedValue" 
        ? parseFloat(value) || 0 
        : value,
    }));
  };

  const handleItemSelectChange = (name: string, value: string) => {
    setCurrentItem((prev) => ({
      ...prev,
      [name]: name === "quantity" || name === "estimatedValue" 
        ? parseFloat(value) || 0 
        : value,
    }));
  };

  const addItem = () => {
    if (!currentItem.description || currentItem.quantity <= 0 || currentItem.estimatedValue < 0) {
      toast.error("Preencha todos os campos obrigatórios do item");
      return;
    }

    const newItem: RequestItem = {
      ...currentItem,
      referenceLink: normalizeLink(currentItem.referenceLink),
      id: Math.random().toString(36).substr(2, 9),
    };

    setItems((prev) => [...prev, newItem]);
    setCurrentItem({
      productCode: "",
      description: "",
      quantity: 1,
      unit: "UND",
      estimatedValue: 0,
    });
    toast.success("Item adicionado");
  };

  const removeItem = (id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
    setDeleteItemId(null);
    toast.success("Item removido");
  };

  const handleSubmit = async () => {
    // Prevent double submission
    if (submitInProgressRef.current || isSubmitting) return;
    submitInProgressRef.current = true;

    if (!formData.sector || !formData.costCenterId) {
      toast.error("Preencha os dados da solicitação");
      submitInProgressRef.current = false;
      return;
    }

    if (items.length === 0) {
      toast.error("Adicione pelo menos um item à solicitação");
      submitInProgressRef.current = false;
      return;
    }

    setIsSubmitting(true);

    try {
      // Create request with items in a single call
      const created: any = await createRequest.mutateAsync({
        sector: formData.sector,
        costCenterId: parseInt(formData.costCenterId),
        priority: formData.priority,
        desiredDate: formData.desiredDate,
        observations: formData.observations,
        items: items.map((item) => ({
          description: item.description,
          quantity: item.quantity,
          unit: item.unit,
          estimatedValue: item.estimatedValue,
          desiredBrand: item.desiredBrand || undefined,
          suggestedSupplier: item.suggestedSupplier || undefined,
          itemObservation: item.itemObservation || undefined,
          referenceLink: item.referenceLink || undefined,
        })),
      });

      let failed = 0;
      if (created?.id && pendingFiles.length) {
        for (const f of pendingFiles) {
          try {
            await uploadAttachment.mutateAsync({
              requestId: created.id,
              fileName: f.name,
              mimeType: fileMime(f),
              base64: await fileToBase64(f),
            });
          } catch {
            failed++;
          }
        }
      }
      if (failed) {
        toast.warning(`Solicitação criada, mas ${failed} anexo(s) não foram enviados. Tente de novo na aba Anexos.`);
      } else {
        toast.success("Solicitação criada com sucesso!");
      }
      navigate(created?.id ? `/purchase-requests/${created.id}` : "/purchase-requests");
    } catch (error) {
      console.error("[PurchaseRequest] Error:", error);
      toast.error("Erro ao criar solicitação: " + (error as any)?.message);
    } finally {
      setIsSubmitting(false);
      submitInProgressRef.current = false;
    }
  };

  const totalItems = items.length;
  const totalValue = items.reduce((sum, item) => sum + item.estimatedValue * item.quantity, 0);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => navigate("/purchase-requests")}
        >
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div>
          <h1 className="text-3xl font-bold">Nova Solicitação de Compra</h1>
          <p className="text-gray-600 mt-1">Crie uma nova solicitação de compra com itens</p>
        </div>
      </div>

      {/* Form */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main Form */}
        <div className="lg:col-span-2 space-y-6">
          {/* Dados da Solicitação */}
          <Card>
            <CardHeader>
              <CardTitle>Dados da Solicitação</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-2">
                    Setor *
                  </label>
                  <Input
                    name="sector"
                    value={formData.sector}
                    onChange={handleFormChange}
                    placeholder="Ex: Administrativo"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium mb-2">
                    Centro de Custo *
                  </label>
                  <Select
                    value={formData.costCenterId}
                    onValueChange={(value) =>
                      handleSelectChange("costCenterId", value)
                    }
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Selecione um centro" />
                    </SelectTrigger>
                    <SelectContent>
                      {costCenters.map((cc: any) => (
                        <SelectItem key={cc.id} value={cc.id.toString()}>
                          {cc.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div>
                  <label className="block text-sm font-medium mb-2">
                    Prioridade
                  </label>
                  <Select
                    value={formData.priority}
                    onValueChange={(value) =>
                      handleSelectChange("priority", value)
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="baixa">Baixa</SelectItem>
                      <SelectItem value="media">Média</SelectItem>
                      <SelectItem value="alta">Alta</SelectItem>
                      <SelectItem value="urgente">Urgente</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div>
                  <label className="block text-sm font-medium mb-2">
                    Data Desejada
                  </label>
                  <Input
                    type="date"
                    name="desiredDate"
                    value={formData.desiredDate}
                    onChange={handleFormChange}
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">
                  Observações
                </label>
                <Textarea
                  name="observations"
                  value={formData.observations}
                  onChange={handleFormChange}
                  placeholder="Adicione observações gerais sobre a solicitação"
                  rows={3}
                />
              </div>
            </CardContent>
          </Card>

          {/* Itens da Solicitação */}
          <Card>
            <CardHeader>
              <CardTitle>Itens da Solicitação</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div className="sm:col-span-2 lg:col-span-1">
                  <label className="block text-sm font-medium mb-2">
                    Descrição *
                  </label>
                  <Input
                    name="description"
                    value={currentItem.description}
                    onChange={handleItemChange}
                    placeholder="Descrição do produto"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium mb-2">
                    Quantidade *
                  </label>
                  <Input
                    type="number" step="any"
                    name="quantity"
                    value={currentItem.quantity}
                    onChange={handleItemChange}
                    placeholder="0"
                    min="1"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium mb-2">
                    Unidade
                  </label>
                  <Select
                    value={currentItem.unit}
                    onValueChange={(value) =>
                      handleItemSelectChange("unit", value)
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="UND">Unidade</SelectItem>
                      <SelectItem value="CX">Caixa</SelectItem>
                      <SelectItem value="KG">Quilograma</SelectItem>
                      <SelectItem value="L">Litro</SelectItem>
                      <SelectItem value="M">Metro</SelectItem>
                      <SelectItem value="PCT">Pacote</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div>
                  <label className="block text-sm font-medium mb-2">
                    Valor Estimado (R$) *
                  </label>
                  <Input
                    type="number"
                    name="estimatedValue"
                    value={currentItem.estimatedValue}
                    onChange={handleItemChange}
                    placeholder="0.00"
                    min="0"
                    step="0.01"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium mb-2">
                    Marca Desejada
                  </label>
                  <Input
                    name="desiredBrand"
                    value={currentItem.desiredBrand || ""}
                    onChange={handleItemChange}
                    placeholder="Ex: Brand A"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium mb-2">
                    Fornecedor Sugerido
                  </label>
                  <Input
                    name="suggestedSupplier"
                    value={currentItem.suggestedSupplier || ""}
                    onChange={handleItemChange}
                    placeholder="Ex: Supplier A"
                  />
                </div>

                <div className="sm:col-span-2 lg:col-span-1">
                  <label className="block text-sm font-medium mb-2">
                    Observação do Item
                  </label>
                  <Input
                    name="itemObservation"
                    value={currentItem.itemObservation || ""}
                    onChange={handleItemChange}
                    placeholder="Notas especiais"
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-3">
                  <label className="block text-sm font-medium mb-2">
                    Link de referência
                  </label>
                  <Input
                    name="referenceLink"
                    type="url"
                    value={currentItem.referenceLink || ""}
                    onChange={handleItemChange}
                    placeholder="Cole aqui o link do produto (ex.: https://www.loja.com.br/produto)"
                  />
                </div>
              </div>

              <Button
                onClick={addItem}
                className="gap-2 bg-green-600 hover:bg-green-700 w-full sm:w-auto"
              >
                <Plus className="h-4 w-4" />
                Adicionar Item
              </Button>
            </CardContent>
          </Card>

          {/* Anexos */}
          <Card>
            <CardHeader>
              <CardTitle>Anexos (opcional)</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <label className="block border-2 border-dashed border-gray-300 rounded-lg p-5 text-center hover:bg-gray-50 cursor-pointer">
                <input
                  type="file"
                  multiple
                  accept={ACCEPTED_ATTACHMENTS}
                  className="hidden"
                  onChange={(e) => {
                    const chosen = Array.from(e.target.files ?? []);
                    const ok: File[] = [];
                    for (const f of chosen) {
                      const problem = validateAttachment(f);
                      if (problem) toast.error(problem);
                      else ok.push(f);
                    }
                    setPendingFiles((prev) => [...prev, ...ok]);
                    e.target.value = "";
                  }}
                />
                <p className="font-medium">Clique para escolher PDF ou fotos do produto</p>
                <p className="text-sm text-gray-600">Até {MAX_ATTACHMENT_MB} MB cada. Eles são enviados quando você criar a solicitação.</p>
              </label>
              {pendingFiles.length > 0 && (
                <ul className="divide-y rounded-md border">
                  {pendingFiles.map((f, idx) => (
                    <li key={idx} className="flex items-center justify-between p-2 text-sm">
                      <span className="truncate">{f.name} <span className="text-gray-500">({formatBytes(f.size)})</span></span>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => setPendingFiles((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 className="h-4 w-4 text-red-600" />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {/* Itens Adicionados */}
          {items.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Itens ({items.length})</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-gray-50">
                        <TableHead className="font-semibold">Descrição</TableHead>
                        <TableHead className="font-semibold text-right">
                          Qtd
                        </TableHead>
                        <TableHead className="font-semibold text-right">
                          Valor Unit.
                        </TableHead>
                        <TableHead className="font-semibold text-right">
                          Subtotal
                        </TableHead>
                        <TableHead className="font-semibold text-right">
                          Ação
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {items.map((item) => (
                        <TableRow key={item.id} className="hover:bg-gray-50">
                          <TableCell className="font-medium">
                            {item.description}
                            {item.referenceLink && (
                              <a
                                href={item.referenceLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="block text-sm font-normal text-blue-700 underline"
                              >
                                Abrir link de referência
                              </a>
                            )}
                          </TableCell>
                          <TableCell className="text-right">{formatQty(item.quantity)}</TableCell>
                          <TableCell className="text-right">
                            R$ {item.estimatedValue.toFixed(2)}
                          </TableCell>
                          <TableCell className="text-right font-semibold">
                            R$ {(item.estimatedValue * item.quantity).toFixed(2)}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => setDeleteItemId(item.id || null)}
                            >
                              <Trash2 className="h-4 w-4 text-red-600" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                <AlertDialog open={!!deleteItemId} onOpenChange={() => setDeleteItemId(null)}>
                  <AlertDialogContent>
                    <AlertDialogTitle>Remover Item</AlertDialogTitle>
                    <AlertDialogDescription>
                      Tem certeza que deseja remover este item da solicitação?
                    </AlertDialogDescription>
                    <div className="flex gap-2 justify-end">
                      <AlertDialogCancel>Cancelar</AlertDialogCancel>
                      <AlertDialogAction
                        onClick={() => {
                          if (deleteItemId) removeItem(deleteItemId);
                        }}
                        className="bg-red-600 hover:bg-red-700"
                      >
                        Remover
                      </AlertDialogAction>
                    </div>
                  </AlertDialogContent>
                </AlertDialog>
              </CardContent>
            </Card>
          )}
        </div>

        {/* Resumo */}
        <div className="space-y-4">
          <Card className="sticky top-4">
            <CardHeader>
              <CardTitle>Resumo</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <p className="text-sm text-gray-600">Total de Itens</p>
                <p className="text-2xl font-bold">{totalItems}</p>
              </div>

              <div>
                <p className="text-sm text-gray-600">Valor Total Estimado</p>
                <p className="text-2xl font-bold">
                  R$ {totalValue.toFixed(2)}
                </p>
              </div>

              <div className="space-y-2 border-t pt-4">
                <div className="flex justify-between text-sm">
                  <span>Prioridade:</span>
                  <Badge
                    variant="outline"
                    className={
                      formData.priority === "urgente"
                        ? "bg-red-100 text-red-800"
                        : formData.priority === "alta"
                        ? "bg-orange-100 text-orange-800"
                        : formData.priority === "media"
                        ? "bg-yellow-100 text-yellow-800"
                        : "bg-green-100 text-green-800"
                    }
                  >
                    {formData.priority.charAt(0).toUpperCase() +
                      formData.priority.slice(1)}
                  </Badge>
                </div>
              </div>

              <div className="pt-4 space-y-2">
                <Button
                  onClick={handleSubmit}
                  disabled={isSubmitting || items.length === 0}
                  className="w-full bg-green-600 hover:bg-green-700"
                >
                  {isSubmitting ? "Salvando..." : "Salvar Solicitação"}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => navigate("/purchase-requests")}
                  className="w-full"
                >
                  Cancelar
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
