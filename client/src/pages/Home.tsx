import { useAuth } from "@/_core/hooks/useAuth";
import { formatQty } from "@shared/quantity";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { trpc } from "@/lib/trpc";
import { Package, AlertTriangle, TrendingUp, DollarSign, ArrowDownToLine, ArrowUpFromLine, Sparkles } from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, PieChart, Pie, Cell } from "recharts";

const COLORS = ["#3f8f70", "#c76b4b", "#4d9db1", "#d5a94b"];

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
};

export default function Home() {
  const { user } = useAuth();
  const { data: summary, isLoading: summaryLoading } = trpc.dashboard.summary.useQuery();
  const { data: movements, isLoading: movementsLoading } = trpc.dashboard.recentMovements.useQuery();
  const { data: suggestedPurchases } = trpc.reports.suggestedPurchases.useQuery();
  const { data: products } = trpc.products.list.useQuery({});

  const recentMovementsData = (movements || []).slice(0, 7).map((m) => ({
    date: new Date(m.createdAt).toLocaleDateString("pt-BR"),
    type: m.type,
  }));

  const movementCounts = recentMovementsData.reduce(
    (acc, m) => {
      if (m.type === "entrada") acc.entrada++;
      else acc.saida++;
      return acc;
    },
    { entrada: 0, saida: 0 }
  );

  const chartData = [
    { name: "Entradas", value: movementCounts.entrada },
    { name: "Saídas", value: movementCounts.saida },
  ];

  if (summaryLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"></div>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-8">
      {/* Abertura institucional */}
      <section className="hectares-surface relative overflow-hidden rounded-2xl border border-primary/15 px-6 py-6 shadow-[0_18px_40px_-28px_rgba(23,52,42,0.8)] sm:px-8 sm:py-7">
        <div className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full border border-primary/10" />
        <div className="pointer-events-none absolute -right-8 -top-12 h-40 w-40 rounded-full border border-primary/10" />
        <div className="relative max-w-2xl">
          <p className="hectares-kicker flex items-center gap-2"><Sparkles className="h-3.5 w-3.5" /> Central de operações</p>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">Uma visão clara para cuidar de cada detalhe.</h1>
          <p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground sm:text-base">
            {greeting()}, {user?.name?.split(" ")[0] || "usuário"}. Acompanhe o estoque, as compras e o patrimônio do Hectares em um só lugar.
          </p>
        </div>
      </section>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
        <Card className="hectares-card relative overflow-hidden border-l-4 border-l-primary">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total em Estoque</CardTitle>
            <Package className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{summary?.totalQuantity || 0}</div>
            <p className="text-xs text-muted-foreground">Unidades</p>
          </CardContent>
        </Card>

        <Card className="hectares-card relative overflow-hidden border-l-4 border-l-chart-2">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Valor Total</CardTitle>
            <DollarSign className="h-4 w-4 text-chart-2" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              R$ {(summary?.totalValue || 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}
            </div>
            <p className="text-xs text-muted-foreground">Valor em estoque</p>
          </CardContent>
        </Card>

        <Card className="hectares-card relative overflow-hidden border-l-4 border-l-destructive">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Abaixo do Mínimo</CardTitle>
            <AlertTriangle className="h-4 w-4 text-destructive" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-destructive">
              {summary?.productsBelowMinStock || 0}
            </div>
            <p className="text-xs text-muted-foreground">Produtos</p>
          </CardContent>
        </Card>

        <Card className="hectares-card relative overflow-hidden border-l-4 border-l-chart-3">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total de Produtos</CardTitle>
            <TrendingUp className="h-4 w-4 text-chart-3" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{summary?.totalProducts || 0}</div>
            <p className="text-xs text-muted-foreground">Cadastrados</p>
          </CardContent>
        </Card>

        <Card className="hectares-card relative overflow-hidden border-l-4 border-l-chart-4">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Alertas Ativados</CardTitle>
            <AlertTriangle className="h-4 w-4 text-orange-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-orange-600">
              {(products || []).filter((p: any) => {
                if (p.classification !== "estoque") return false;
                const minLimit = p.minStockEstoque || p.minStock;
                return p.currentQuantity <= minLimit && minLimit > 0;
              }).length}
            </div>
            <p className="text-xs text-muted-foreground">Produtos em alerta</p>
          </CardContent>
        </Card>
      </div>

      {/* Alerts */}
      {(suggestedPurchases || []).length > 0 && (
        <Alert className="border-chart-3/30 bg-chart-3/10">
          <AlertTriangle className="h-4 w-4 text-chart-3" />
          <AlertDescription className="text-foreground/80">
            <strong>{(suggestedPurchases || []).length} produto(s)</strong> abaixo do estoque mínimo.
            Verifique as sugestões de compra no módulo de relatórios.
          </AlertDescription>
        </Alert>
      )}

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Entradas e Saídas */}
        <Card className="hectares-card">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><ArrowDownToLine className="h-4 w-4 text-primary" /> Movimentações Recentes</CardTitle>
            <CardDescription>Últimas 7 movimentações de estoque</CardDescription>
          </CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={300}>
              <PieChart>
                <Pie
                  data={chartData}
                  cx="50%"
                  cy="50%"
                  labelLine={false}
                  label={({ name, value }) => `${name}: ${value}`}
                  outerRadius={80}
                  fill="#8884d8"
                  dataKey="value"
                >
                  {chartData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        {/* Produtos Abaixo do Mínimo */}
        <Card className="hectares-card">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><ArrowUpFromLine className="h-4 w-4 text-chart-4" /> Produtos com Alerta</CardTitle>
            <CardDescription>Itens que precisam de reposição</CardDescription>
          </CardHeader>
          <CardContent>
            {(suggestedPurchases || []).length > 0 ? (
              <div className="space-y-4">
                {(suggestedPurchases || []).slice(0, 5).map((product) => (
                  <div key={product.id} className="flex items-center justify-between border-b border-border/70 pb-2">
                    <div className="flex-1">
                      <p className="font-medium text-sm">{product.description}</p>
                      <p className="text-xs text-muted-foreground">
                        Estoque: {formatQty(product.currentQuantity)} / Mínimo: {formatQty(product.minStock)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="font-bold text-sm text-destructive">
                        {product.suggestedQuantity}
                      </p>
                      <p className="text-xs text-muted-foreground">Sugerir</p>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground text-center py-8">
                Nenhum produto abaixo do estoque mínimo
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Resumo de Produtos */}
      <Card className="hectares-card">
        <CardHeader>
          <CardTitle>Resumo de Produtos</CardTitle>
          <CardDescription>Distribuição de produtos por centro de custo</CardDescription>
        </CardHeader>
        <CardContent>
          {(products || []).length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b">
                    <th className="text-left py-2 px-2">Descrição</th>
                    <th className="text-right py-2 px-2">Quantidade</th>
                  </tr>
                </thead>
                <tbody>
                  {(products || []).slice(0, 10).map((product) => (
                    <tr key={product.id} className="border-b hover:bg-muted/50">
                      <td className="py-2 px-2">{product.description}</td>
                      <td className="text-right py-2 px-2">{formatQty(product.currentQuantity)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground text-center py-8">
              Nenhum produto cadastrado
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
