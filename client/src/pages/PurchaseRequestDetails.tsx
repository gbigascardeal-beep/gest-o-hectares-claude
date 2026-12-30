import { trpc } from "@/lib/trpc";
import { formatQty } from "@shared/quantity";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLocation } from "wouter";
import { ArrowLeft, Send, Download, FileUp, Trash2, ShoppingCart, Truck, CalendarDays } from "lucide-react";
import { REQUEST_STATUSES, REQUEST_STATUS_LABEL, REQUEST_STATUS_COLOR } from "@shared/purchaseRequestStatus";
import { useAuth } from "@/_core/hooks/useAuth";
import { RequestAttachments } from "@/components/RequestAttachments";
import { can } from "@shared/roles";
import { toast } from "sonner";
import { useState, useEffect, useRef } from "react";

interface RouteProps {
  id: string;
}

export default function PurchaseRequestDetails({ params }: any) {
  const id = params?.id;
  const [, navigate] = useLocation();
  const { user } = useAuth();
  const canBuy = can(user?.role, "manageOrders");
  const [newComment, setNewComment] = useState("");
  const [newStatus, setNewStatus] = useState("");
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);

  const { data: request, isLoading } = trpc.purchaseRequests.getById.useQuery(
    parseInt(id)
  );

  const { data: comments = [] } = trpc.purchaseRequests.getComments.useQuery(
    parseInt(id)
  );

  const addCommentMutation = trpc.purchaseRequests.addComment.useMutation();
  const utils = trpc.useUtils();
  const updateStatusMutation = trpc.purchaseRequests.updateStatus.useMutation();

  const handleAddComment = async () => {
    if (!newComment.trim()) {
      toast.error("Digite um comentário");
      return;
    }

    try {
      await addCommentMutation.mutateAsync({
        requestId: parseInt(id),
        message: newComment,
      });
      setNewComment("");
      await utils.purchaseRequests.getComments.invalidate();
      await utils.purchaseRequests.getById.invalidate();
      toast.success("Comentário adicionado e salvo no histórico");
    } catch (error) {
      console.error("Error adding comment:", error);
      toast.error("Erro ao adicionar comentário");
    }
  };

  const handleUpdateStatus = async () => {
    if (!newStatus) {
      toast.error("Selecione um novo status");
      return;
    }

    setIsUpdatingStatus(true);

    try {
      await updateStatusMutation.mutateAsync({
        id: parseInt(id),
        newStatus: newStatus as any,
      });
      setNewStatus("");
      toast.success("Status atualizado com sucesso");
    } catch (error) {
      console.error("Error updating status:", error);
      toast.error("Erro ao atualizar status");
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex justify-center items-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-green-600"></div>
      </div>
    );
  }

  if (!request) {
    return (
      <div className="flex flex-col items-center justify-center h-64">
        <p className="text-lg font-medium text-gray-900">
          Solicitação não encontrada
        </p>
        <Button
          variant="outline"
          onClick={() => navigate("/purchase-requests")}
          className="mt-4"
        >
          Voltar para Solicitações
        </Button>
      </div>
    );
  }

  const statusLabels = REQUEST_STATUS_LABEL;

  const statusColors = REQUEST_STATUS_COLOR;

  const priorityLabels: Record<string, string> = {
    baixa: "Baixa",
    media: "Média",
    alta: "Alta",
    urgente: "Urgente",
  };

  const priorityColors: Record<string, string> = {
    baixa: "bg-blue-100 text-blue-800",
    media: "bg-yellow-100 text-yellow-800",
    alta: "bg-orange-100 text-orange-800",
    urgente: "bg-red-100 text-red-800",
  };

  const formatDate = (date: Date | string) => {
    const d =
      typeof date === "string"
        ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(date) ? date + "T12:00:00" : date)
        : date;
    return d.toLocaleDateString("pt-BR");
  };
  const formatDateTime = (date: Date | string) =>
    new Date(date).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const orders: any[] = (request as any).orders ?? [];
  const activeOrders = orders.filter((o) => o.status !== "cancelada");
  const orderStatusLabel: Record<string, string> = { solicitado: "Aguardando entrega", entregue: "Entregue", cancelada: "Cancelada" };
  const nextDelivery = activeOrders
    .filter((o) => o.status !== "entregue")
    .map((o) => o.expectedDeliveryDate)
    .filter(Boolean)
    .sort()[0];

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
        <div className="flex-1">
          <h1 className="text-3xl font-bold">{request.number}</h1>
          <p className="text-gray-600 mt-1">
            Criada em {formatDate(request.createdAt)}
          </p>
        </div>
        {canBuy && !["entregue", "cancelada", "nao_autorizada"].includes(request.status) && (
          <Button className="gap-2" onClick={() => navigate(`/purchase-orders/new?solicitacao=${request.id}`)}>
            <ShoppingCart className="h-4 w-4" />
            Gerar ordem de compra
          </Button>
        )}
        <Button variant="outline" className="gap-2">
          <Download className="h-4 w-4" />
          Exportar
        </Button>
      </div>

      {/* Status and Priority */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-gray-600 mb-2">Status Atual</p>
            <Badge className={statusColors[request.status]}>
              {statusLabels[request.status]}
            </Badge>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-gray-600 mb-2">Prioridade</p>
            <Badge className={priorityColors[request.priority]}>
              {priorityLabels[request.priority]}
            </Badge>
          </CardContent>
        </Card>
      </div>

      {/* Compra */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-lg">
            <ShoppingCart className="h-5 w-5" /> Compra
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <p className="text-sm text-gray-600 flex items-center gap-1"><CalendarDays className="h-4 w-4" /> Data da solicitação</p>
              <p className="font-semibold">{formatDate(request.date ?? request.createdAt)}</p>
            </div>
            <div>
              <p className="text-sm text-gray-600 flex items-center gap-1"><Truck className="h-4 w-4" /> Fornecedor</p>
              <p className="font-semibold">
                {activeOrders.length
                  ? Array.from(new Set(activeOrders.map((o) => o.supplierTradeName || o.supplierName))).join(", ")
                  : "Ainda não comprado"}
              </p>
            </div>
            <div>
              <p className="text-sm text-gray-600 flex items-center gap-1"><CalendarDays className="h-4 w-4" /> Entrega prevista</p>
              <p className="font-semibold">
                {nextDelivery ? formatDate(nextDelivery) : activeOrders.length ? "Não informada" : "—"}
              </p>
            </div>
          </div>
          {orders.length > 0 && (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-gray-50">
                    <TableHead className="font-semibold">Ordem de compra</TableHead>
                    <TableHead className="font-semibold">Fornecedor</TableHead>
                    <TableHead className="font-semibold">Comprada em</TableHead>
                    <TableHead className="font-semibold">Entrega prevista</TableHead>
                    <TableHead className="font-semibold">Situação</TableHead>
                    <TableHead className="font-semibold text-right">Valor</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {orders.map((o) => (
                    <TableRow
                      key={o.id}
                      className="cursor-pointer hover:bg-gray-50"
                      onClick={() => navigate(`/purchase-orders/edit/${o.id}`)}
                    >
                      <TableCell className="font-medium">{o.orderNumber}</TableCell>
                      <TableCell>{o.supplierTradeName || o.supplierName || "-"}</TableCell>
                      <TableCell>{formatDate(o.createdAt)}</TableCell>
                      <TableCell>{o.expectedDeliveryDate ? formatDate(o.expectedDeliveryDate) : "—"}</TableCell>
                      <TableCell>{orderStatusLabel[o.status] ?? o.status}</TableCell>
                      <TableCell className="text-right">
                        {parseFloat(o.totalValue || "0").toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {orders.length === 0 && canBuy && !["entregue", "cancelada", "nao_autorizada"].includes(request.status) && (
            <p className="text-sm text-gray-600">
              Quando o comprador fechar a compra, clique em <strong>"Gerar ordem de compra"</strong>: o fornecedor, a previsão de
              entrega e o status aparecem aqui sozinhos.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Main Content */}
      <Tabs defaultValue="items" className="space-y-4">
        <TabsList>
          <TabsTrigger value="items">Itens</TabsTrigger>
          <TabsTrigger value="history">Histórico</TabsTrigger>
          <TabsTrigger value="comments">Comentários</TabsTrigger>
          <TabsTrigger value="attachments">
            Anexos{(request as any).attachments?.length ? ` (${(request as any).attachments.length})` : ""}
          </TabsTrigger>
          <TabsTrigger value="details">Detalhes</TabsTrigger>
        </TabsList>

        {/* Items Tab */}
        <TabsContent value="items">
          <Card>
            <CardHeader>
              <CardTitle>Itens da Solicitação</CardTitle>
            </CardHeader>
            <CardContent>
              {request.items && request.items.length > 0 ? (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-gray-50">
                        <TableHead className="font-semibold">
                          Descrição
                        </TableHead>
                        <TableHead className="font-semibold text-right">
                          Qtd
                        </TableHead>
                        <TableHead className="font-semibold text-right">
                          Valor Unit.
                        </TableHead>
                        <TableHead className="font-semibold text-right">
                          Subtotal
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {request.items.map((item: any) => (
                        <TableRow key={item.id} className="hover:bg-gray-50">
                          <TableCell>
                            <div>
                              <p className="font-medium">{item.description}</p>
                              {item.desiredBrand && (
                                <p className="text-sm text-gray-600">
                                  Marca: {item.desiredBrand}
                                </p>
                              )}
                              {item.suggestedSupplier && (
                                <p className="text-sm text-gray-600">
                                  Fornecedor sugerido: {item.suggestedSupplier}
                                </p>
                              )}
                              {item.referenceLink && (
                                <a
                                  href={item.referenceLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-sm text-blue-700 underline"
                                >
                                  Abrir link de referência
                                </a>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="text-right">
                            {formatQty(item.quantity)} {item.unit}
                          </TableCell>
                          <TableCell className="text-right">
                            R$ {parseFloat(item.estimatedValue).toFixed(2)}
                          </TableCell>
                          <TableCell className="text-right font-medium">
                            R${" "}
                            {(
                              item.quantity * parseFloat(item.estimatedValue)
                            ).toFixed(2)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ) : (
                <p className="text-gray-600 text-center py-8">
                  Nenhum item adicionado
                </p>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* History Tab */}
        <TabsContent value="history">
          <Card>
            <CardHeader>
              <CardTitle>Histórico de Alterações</CardTitle>
            </CardHeader>
            <CardContent>
              {request.history && request.history.length > 0 ? (
                <div className="space-y-4">
                  {request.history.map((entry: any) => (
                    <div
                      key={entry.id}
                      className="border-l-4 border-blue-500 pl-4 py-2"
                    >
                      <div className="flex justify-between items-start gap-4">
                        <div>
                          <p className="font-medium">
                            {entry.oldStatus && entry.oldStatus !== entry.newStatus
                              ? `${statusLabels[entry.oldStatus] ?? entry.oldStatus} → ${statusLabels[entry.newStatus] ?? entry.newStatus}`
                              : String(entry.observation ?? "").startsWith("Comentário:")
                                ? "💬 Comentário"
                                : String(entry.observation ?? "").startsWith("Anexo")
                                  ? "📎 Anexo"
                                  : entry.oldStatus === entry.newStatus
                                    ? "Atualização"
                                    : statusLabels[entry.newStatus] ?? entry.newStatus}
                          </p>
                          {entry.observation && (
                            <p className="text-sm text-gray-700 mt-1 whitespace-pre-wrap">
                              {String(entry.observation).startsWith("Comentário:")
                                ? String(entry.observation).slice("Comentário:".length).trim()
                                : entry.observation}
                            </p>
                          )}
                          {entry.changedByName && (
                            <p className="text-xs text-gray-500 mt-1">por {entry.changedByName}</p>
                          )}
                        </div>
                        <p className="text-sm text-gray-500 whitespace-nowrap">
                          {formatDateTime(entry.changedAt)}
                        </p>
                      </div>
                    </div>
                  ))}
                  <div className="border-l-4 border-gray-300 pl-4 py-2">
                    <div className="flex justify-between items-start gap-4">
                      <p className="font-medium">Solicitação criada</p>
                      <p className="text-sm text-gray-500 whitespace-nowrap">{formatDateTime(request.createdAt)}</p>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-gray-600 text-center py-8">
                  Nenhuma alteração registrada
                </p>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Comments Tab */}
        <TabsContent value="comments">
          <Card>
            <CardHeader>
              <CardTitle>Comentários</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Add Comment */}
              <div className="space-y-2">
                <Textarea
                  value={newComment}
                  onChange={(e) => setNewComment(e.target.value)}
                  placeholder="Adicione um comentário..."
                  rows={3}
                />
                <Button
                  onClick={handleAddComment}
                  className="gap-2 bg-green-600 hover:bg-green-700"
                >
                  <Send className="h-4 w-4" />
                  Enviar Comentário
                </Button>
              </div>

              {/* Comments List */}
              <div className="border-t pt-4 space-y-4">
                {comments && comments.length > 0 ? (
                  comments.map((comment: any) => (
                    <div
                      key={comment.id}
                      className="bg-gray-50 rounded-lg p-4"
                    >
                      <div className="flex justify-between items-start mb-2">
                        <p className="font-medium">{comment.userName}</p>
                        <p className="text-sm text-gray-500">
                          {formatDate(comment.createdAt)}
                        </p>
                      </div>
                      <p className="text-gray-700">{comment.message}</p>
                    </div>
                  ))
                ) : (
                  <p className="text-gray-600 text-center py-8">
                    Nenhum comentário ainda
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Attachments Tab */}
        <TabsContent value="attachments">
          <Card>
            <CardHeader>
              <CardTitle>Anexos</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <RequestAttachments requestId={request.id} canEdit={!!user && user.role !== "user"} />
            </CardContent>
          </Card>
        </TabsContent>

        {/* Details Tab */}
        <TabsContent value="details">
          <Card>
            <CardHeader>
              <CardTitle>Detalhes da Solicitação</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <p className="text-sm text-gray-600">Setor</p>
                  <p className="font-medium">{request.sector}</p>
                </div>

                <div>
                  <p className="text-sm text-gray-600">Centro de Custo</p>
                  <p className="font-medium">-</p>
                </div>

                <div>
                  <p className="text-sm text-gray-600">Solicitante</p>
                  <p className="font-medium">-</p>
                </div>

                <div>
                  <p className="text-sm text-gray-600">Data Desejada</p>
                  <p className="font-medium">
                    {request.desiredDate
                      ? formatDate(request.desiredDate)
                      : "-"}
                  </p>
                </div>
              </div>

              {request.observations && (
                <div>
                  <p className="text-sm text-gray-600 mb-2">Observações</p>
                  <p className="text-gray-700 bg-gray-50 p-3 rounded">
                    {request.observations}
                  </p>
                </div>
              )}

              {/* Status Update */}
              <div className="border-t pt-4">
                <p className="text-sm font-medium mb-3">Atualizar Status</p>
                <div className="flex gap-2">
                  <Select value={newStatus} onValueChange={setNewStatus}>
                    <SelectTrigger className="flex-1">
                      <SelectValue placeholder="Selecione novo status" />
                    </SelectTrigger>
                    <SelectContent>
                      {REQUEST_STATUSES.map((st) => (
                        <SelectItem key={st} value={st}>{REQUEST_STATUS_LABEL[st]}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    onClick={handleUpdateStatus}
                    disabled={isUpdatingStatus || !newStatus}
                    className="bg-green-600 hover:bg-green-700"
                  >
                    {isUpdatingStatus ? "Atualizando..." : "Atualizar"}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
