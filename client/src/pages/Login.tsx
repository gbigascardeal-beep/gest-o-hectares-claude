import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ArrowRight, Check, Loader2, ShieldCheck, Trees } from "lucide-react";
import { toast } from "sonner";

const HECTARES_LOGO = "/hectares-logo-full.png";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const loginMutation = trpc.auth.login.useMutation({
    // Recarrega a página para o sistema abrir já com a sessão ativa
    onSuccess: () => {
      window.location.href = "/";
    },
    onError: (error) => toast.error(error.message || "Não foi possível entrar"),
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) {
      toast.error("Informe e-mail e senha");
      return;
    }
    loginMutation.mutate({ email, password });
  };

  return (
    <main className="min-h-screen bg-[#edf3ee] p-3 text-foreground sm:p-6 lg:p-8">
      <div className="mx-auto grid min-h-[calc(100vh-1.5rem)] max-w-7xl overflow-hidden rounded-[1.75rem] border border-white/70 bg-card shadow-[0_28px_80px_-40px_rgba(20,52,39,0.7)] sm:min-h-[calc(100vh-3rem)] lg:grid-cols-[1.05fr_0.95fr]">
        <section className="relative hidden overflow-hidden bg-[#17382f] px-10 py-12 text-white lg:flex lg:flex-col lg:justify-between xl:px-16">
          <div className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full border border-white/10" />
          <div className="pointer-events-none absolute -bottom-36 -left-24 h-[30rem] w-[30rem] rounded-full border border-[#8bbd9e]/15" />
          <div className="relative">
            <div className="flex items-center gap-3">
              <img src={HECTARES_LOGO} alt="Hectares Park & Resort" className="h-16 w-24 object-contain object-center drop-shadow-lg" />
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[#a9cbb5]">Ambiente Hectares</p>
                <p className="mt-1 text-sm font-bold tracking-[0.16em]">GESTÃO OPERACIONAL</p>
              </div>
            </div>
            <div className="mt-20 max-w-lg xl:mt-28">
              <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.24em] text-[#a9cbb5]">
                <Trees className="h-4 w-4" /> Cuidar de cada detalhe
              </p>
              <h1 className="mt-5 text-4xl font-semibold leading-[1.1] tracking-tight xl:text-5xl">A operação Hectares em um só lugar.</h1>
              <p className="mt-6 max-w-md text-base leading-7 text-white/75">
                Estoque, compras, patrimônio e relatórios com clareza para apoiar as decisões do dia a dia.
              </p>
            </div>
          </div>
          <div className="relative flex items-center gap-3 text-sm text-white/65">
            <ShieldCheck className="h-4 w-4 text-[#a9cbb5]" />
            <span>Ambiente seguro para a rotina do condomínio</span>
          </div>
        </section>

        <section className="hectares-surface flex items-center justify-center px-5 py-10 sm:px-10 lg:px-14">
          <div className="w-full max-w-md">
            <div className="mb-8 text-center lg:text-left">
              <div className="mb-5 flex items-center justify-center gap-2 lg:hidden">
                <img src={HECTARES_LOGO} alt="Hectares Park & Resort" className="h-16 w-24 object-contain" />
                <span className="text-sm font-bold uppercase tracking-[0.18em] text-primary">Gestão Hectares</span>
              </div>
              <p className="hectares-kicker">Acesso ao sistema</p>
              <h2 className="mt-3 text-3xl font-semibold tracking-tight">Bem-vindo de volta.</h2>
              <p className="mt-2 text-base leading-6 text-muted-foreground">Entre para acompanhar a operação com uma visão clara e segura.</p>
            </div>

            <Card className="hectares-card border-border/70 shadow-[0_20px_50px_-35px_rgba(23,52,42,0.7)]">
              <CardHeader className="space-y-2 pb-4">
                <CardTitle className="text-lg">Entrar no sistema</CardTitle>
                <CardDescription className="text-sm">Use o e-mail e a senha cadastrados pelo administrador.</CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleSubmit} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="email" className="text-sm font-semibold">E-mail</Label>
                    <Input
                      id="email"
                      type="email"
                      autoComplete="username"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="voce@empresa.com"
                      className="h-12 text-base"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="password" className="text-sm font-semibold">Senha</Label>
                    <Input
                      id="password"
                      type="password"
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="h-12 text-base"
                    />
                  </div>
                  <Button
                    type="submit"
                    disabled={loginMutation.isPending}
                    className="h-12 w-full justify-between rounded-xl px-5 text-base font-semibold shadow-[0_12px_24px_-14px_rgba(33,104,75,0.9)]"
                  >
                    {loginMutation.isPending ? (
                      <span className="flex w-full justify-center"><Loader2 className="h-5 w-5 animate-spin" /></span>
                    ) : (
                      <>
                        Entrar
                        <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </Button>
                  <div className="grid gap-3 pt-1 text-xs font-medium text-muted-foreground sm:grid-cols-3">
                    <div className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-primary" /> Controle centralizado</div>
                    <div className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-primary" /> Histórico rastreável</div>
                    <div className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-primary" /> Acesso protegido</div>
                  </div>
                </form>
              </CardContent>
            </Card>

            <p className="mt-7 text-center text-sm leading-5 text-muted-foreground lg:text-left">
              Não tem acesso? Peça para um administrador criar o seu usuário.
            </p>
            <p className="mt-8 text-center text-xs text-muted-foreground/80 lg:text-left">© 2026 Gestão Hectares. Todos os direitos reservados.</p>
          </div>
        </section>
      </div>
    </main>
  );
}
