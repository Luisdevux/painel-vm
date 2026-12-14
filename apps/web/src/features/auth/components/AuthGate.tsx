import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, EyeOff, KeyRound, Loader2, LogIn, RefreshCw, Server, ShieldAlert, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ApiClientError, registerUnauthorizedHandler } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { authApi } from '../api/auth.api';
import { useAuthSession } from '../hooks/use-session';

export function AuthGate({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const sessionQuery = useAuthSession();

  useEffect(() => {
    registerUnauthorizedHandler(() => {
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
      void qc.resetQueries({ queryKey: queryKeys.auth.session });
    });
    return () => registerUnauthorizedHandler(null);
  }, [qc]);

  const isUnauthorized =
    sessionQuery.isError &&
    sessionQuery.error instanceof ApiClientError &&
    sessionQuery.error.status === 401;

  const isForbidden =
    sessionQuery.isError &&
    sessionQuery.error instanceof ApiClientError &&
    sessionQuery.error.status === 403;

  const localStatusQuery = useQuery({
    queryKey: queryKeys.auth.localStatus,
    queryFn: authApi.getLocalStatus,
    enabled: isUnauthorized,
    retry: false,
  });

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const setupMutation = useMutation({
    mutationFn: () => authApi.setupLocalOwner({ email: email.trim(), password }),
    onSuccess: async () => {
      toast.success('Conta de administrador local criada! Bem-vindo ao VM Control.');
      setPassword('');
      setConfirmPassword('');
      void qc.invalidateQueries({ queryKey: queryKeys.auth.localStatus });
      await qc.resetQueries({ queryKey: queryKeys.auth.session });
      void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao configurar conta local.');
    },
  });

  const loginMutation = useMutation({
    mutationFn: () => authApi.loginLocal({ email: email.trim(), password }),
    onSuccess: async () => {
      toast.success('Sessão iniciada com sucesso.');
      setPassword('');
      await qc.resetQueries({ queryKey: queryKeys.auth.session });
      void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'E-mail ou senha inválidos.');
    },
  });

  // 403 Forbidden (checado ANTES de sessionQuery.data para derrubar sessões revogadas)
  if (isForbidden) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
        <Card className="w-full max-w-md border-rose-500/30">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-rose-500">
              <ShieldAlert className="h-5 w-5" /> Acesso não autorizado
            </CardTitle>
            <CardDescription className="text-xs">
              {sessionQuery.error instanceof Error
                ? sessionQuery.error.message
                : 'Seu usuário não está na lista de e-mails autorizados deste painel.'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              variant="outline"
              className="w-full"
              onClick={() => void qc.resetQueries({ queryKey: queryKeys.auth.session })}
            >
              <RefreshCw className="h-4 w-4" /> Tentar novamente
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // 401 Unauthorized (checado ANTES de sessionQuery.data para reagir imediatamente a expiração/logout)
  if (isUnauthorized) {
    if (localStatusQuery.isPending) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground">
          <div className="flex items-center gap-3 rounded-xl border bg-card px-5 py-4 text-sm text-muted-foreground shadow-sm">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            <span>Identificando modo de autenticação...</span>
          </div>
        </div>
      );
    }

    if (localStatusQuery.isError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
          <Card className="w-full max-w-md">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldAlert className="h-5 w-5 text-amber-500" /> Não foi possível conectar à API
              </CardTitle>
              <CardDescription className="text-xs">
                {localStatusQuery.error instanceof Error
                  ? localStatusQuery.error.message
                  : 'Falha ao consultar o modo de autenticação do servidor.'}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button className="w-full" onClick={() => void localStatusQuery.refetch()}>
                <RefreshCw className="h-4 w-4" /> Tentar novamente
              </Button>
            </CardContent>
          </Card>
        </div>
      );
    }

    const localStatus = localStatusQuery.data;

    if (localStatus?.authMode === 'local') {
      const isSetup = localStatus.setupRequired;
      const busy = setupMutation.isPending || loginMutation.isPending;

      const handleSubmit = (e: FormEvent) => {
        e.preventDefault();
        if (!email.trim() || !password) return;
        if (isSetup) {
          if (password.length < 8) {
            toast.error('A senha deve ter no mínimo 8 caracteres.');
            return;
          }
          if (password !== confirmPassword) {
            toast.error('As senhas informadas não conferem.');
            return;
          }
          setupMutation.mutate();
        } else {
          loginMutation.mutate();
        }
      };

      return (
        <div className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
          <Card className="w-full max-w-md shadow-lg">
            <CardHeader className="space-y-2 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-primary-foreground">
                <Server className="h-5 w-5" />
              </div>
              <CardTitle className="text-lg">
                {isSetup ? 'Configuração Inicial — VM Control' : 'Entrar no VM Control'}
              </CardTitle>
              <CardDescription className="text-xs">
                {isSetup
                  ? 'Crie a conta do Proprietário (Owner) para administrar esta VM em modo de autenticação local.'
                  : 'Autenticação local ativa (AUTH_MODE=local). Informe suas credenciais para continuar.'}
              </CardDescription>
            </CardHeader>

            <CardContent>
              <form onSubmit={handleSubmit} className="space-y-3.5">
                <div className="space-y-1">
                  <label htmlFor="local-auth-email" className="text-xs font-medium text-muted-foreground">
                    E-mail
                  </label>
                  <Input
                    id="local-auth-email"
                    type="email"
                    autoComplete="username"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@exemplo.com"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="local-auth-password" className="text-xs font-medium text-muted-foreground">
                    {isSetup ? 'Senha do Administrador (mín. 8 caracteres)' : 'Senha'}
                  </label>
                  <div className="relative">
                    <Input
                      id="local-auth-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={isSetup ? 'new-password' : 'current-password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="pr-10"
                    />
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
                      aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {isSetup && (
                  <div className="space-y-1">
                    <label htmlFor="local-auth-confirm" className="text-xs font-medium text-muted-foreground">
                      Confirmar Senha
                    </label>
                    <Input
                      id="local-auth-confirm"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="••••••••"
                    />
                  </div>
                )}

                <Button type="submit" className="w-full" disabled={busy}>
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : isSetup ? (
                    <UserPlus className="h-4 w-4" />
                  ) : (
                    <LogIn className="h-4 w-4" />
                  )}
                  {isSetup ? 'Criar Conta Owner e Entrar' : 'Entrar'}
                </Button>

                <p className="text-center text-[11px] text-muted-foreground">
                  Sessão protegida com cookie HttpOnly assinado (HMAC-SHA256) e hash scrypt.
                </p>
              </form>
            </CardContent>
          </Card>
        </div>
      );
    }

    // AUTH_MODE=cloudflare sem token/expirado
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <KeyRound className="h-5 w-5 text-primary" /> Autenticação Cloudflare Access necessária
            </CardTitle>
            <CardDescription className="text-xs">
              Sua sessão Cloudflare Zero Trust expirou ou o token não foi enviado nesta requisição. Recarregue a página para autenticar novamente.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button className="w-full" onClick={() => window.location.reload()}>
              <RefreshCw className="h-4 w-4" /> Recarregar e Autenticar
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Autenticado (e sem erro 401/403): renderiza normalmente
  if (sessionQuery.data?.authenticated) {
    return <>{children}</>;
  }

  // Carregamento inicial rápido da sessão
  if (sessionQuery.isPending) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground">
        <div className="flex items-center gap-3 rounded-xl border bg-card px-5 py-4 text-sm text-muted-foreground shadow-sm">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          <span>Verificando sessão do VM Control...</span>
        </div>
      </div>
    );
  }

  // Erro transitório de rede/5xx antes de possuir sessão em cache
  if (sessionQuery.isError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldAlert className="h-5 w-5 text-amber-500" /> API temporariamente indisponível
            </CardTitle>
            <CardDescription className="text-xs">
              {sessionQuery.error instanceof Error
                ? sessionQuery.error.message
                : 'Não foi possível comunicar com o servidor do VM Control.'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button className="w-full" onClick={() => void sessionQuery.refetch()}>
              <RefreshCw className="h-4 w-4" /> Tentar novamente
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Fail-closed: nunca renderiza children se a sessão não estiver explicitamente autenticada
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldAlert className="h-5 w-5 text-amber-500" /> Sessão não confirmada
          </CardTitle>
          <CardDescription className="text-xs">
            Não foi possível confirmar sua autenticação. Recarregue ou tente validar a sessão novamente.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button className="w-full" onClick={() => void sessionQuery.refetch()}>
            <RefreshCw className="h-4 w-4" /> Validar sessão
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
