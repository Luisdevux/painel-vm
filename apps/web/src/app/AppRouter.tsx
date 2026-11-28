import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { AuditPage } from '@/features/audit/pages/AuditPage';
import { OverviewPage } from '@/features/overview/pages/OverviewPage';
import { ModulePlaceholderPage } from '@/features/roadmap/ModulePlaceholderPage';
import { SettingsPage } from '@/features/settings/pages/SettingsPage';

export function AppRouter() {
  return (
    <BrowserRouter>
      <AppShell>
        <Routes>
          <Route path="/" element={<OverviewPage />} />
          <Route
            path="/monitoring"
            element={
              <ModulePlaceholderPage
                title="Monitoramento & Histórico"
                phase={2}
                description="Séries temporais no MongoDB Atlas (15m a 30d), gráficos interativos e health-checks."
                plannedFeatures={[
                  'Gráficos Recharts com janelas de 15m, 1h, 6h, 24h, 7d e 30d',
                  'Breakdown de CPU por núcleo, RAM/Cache/Shmem/Swap e I/O de disco',
                  'Status do Cloudflare Tunnel (conexões QUIC, versão e logs) e health-checks HTTP',
                ]}
              />
            }
          />
          <Route
            path="/host/terminal"
            element={
              <ModulePlaceholderPage
                title="Terminal Host (PTY)"
                phase={3}
                description="Shell interativo nativo no Ubuntu via node-pty + Xterm.js."
                plannedFeatures={[
                  'Múltiplas abas com redimensionamento real (cols/rows)',
                  'Sessão ubuntu padrão ou elevação para root protegida por PIN',
                  'Barra de snippets favoritos integrada ao MongoDB Atlas',
                ]}
              />
            }
          />
          <Route
            path="/host/processes"
            element={
              <ModulePlaceholderPage
                title="Processos (htop Web)"
                phase={3}
                description="Inspeção em tempo real de processos do Ubuntu com busca e sinais."
                plannedFeatures={[
                  'Ordenação por CPU%, RAM%, PID e usuário',
                  'Envio controlado de SIGTERM e SIGKILL protegido por PIN',
                ]}
              />
            }
          />
          <Route
            path="/host/services"
            element={
              <ModulePlaceholderPage
                title="Systemd & Journalctl"
                phase={3}
                description="Gerenciamento de serviços do sistema e logs ao vivo do journald."
                plannedFeatures={[
                  'Start, stop, restart, enable e disable de units systemd (k3s, ssh, cron, cloudflared)',
                  'Streaming de logs do journalctl com filtro por unit e severidade',
                ]}
              />
            }
          />
          <Route
            path="/host/cron"
            element={
              <ModulePlaceholderPage
                title="Cron & Agendamentos"
                phase={3}
                description="Editor visual de crontabs, execução sob demanda e logs."
                plannedFeatures={[
                  'Visualizar, criar, editar e remover jobs do crontab',
                  'Testar execução manual e acompanhar saída de logs (ex: backup Minecraft)',
                ]}
              />
            }
          />
          <Route
            path="/host/packages"
            element={
              <ModulePlaceholderPage
                title="Pacotes APT & Energia"
                phase={3}
                description="Atualizações do Ubuntu e controle de reinicialização da VM."
                plannedFeatures={[
                  'Verificar pacotes atualizáveis e executar apt upgrade com log em streaming',
                  'Limpeza de cache APT e reboot da VM com dupla confirmação + PIN',
                ]}
              />
            }
          />
          <Route
            path="/host/network"
            element={
              <ModulePlaceholderPage
                title="Rede, Firewall & SSH"
                phase={3}
                description="Portas em escuta, regras UFW, chaves autorizadas e logins recentes."
                plannedFeatures={[
                  'Tabela viva de portas TCP/UDP (ss -tulpn) e interfaces de rede',
                  'Gestão de regras UFW, authorized_keys e auditoria de auth.log',
                ]}
              />
            }
          />
          <Route
            path="/k8s/cluster"
            element={
              <ModulePlaceholderPage
                title="Cluster K3s & Events"
                phase={4}
                description="API oficial @kubernetes/client-node: nó rede-luis, namespaces e eventos em tempo real."
                plannedFeatures={[
                  'Feed de eventos do cluster para diagnosticar pods rapidamente',
                  'Criação e exclusão de Namespaces com proteção contra namespaces de sistema',
                ]}
              />
            }
          />
          <Route
            path="/k8s/workloads"
            element={
              <ModulePlaceholderPage
                title="Workloads & Pods"
                phase={4}
                description="Deployments, StatefulSets, DaemonSets, CronJobs, Logs e Exec interativo."
                plannedFeatures={[
                  'Controle individual por workload (escala, rollout restart, rollback, troca de imagem)',
                  'Logs multi-container com busca/download e terminal exec via WebSocket',
                ]}
              />
            }
          />
          <Route
            path="/k8s/configs"
            element={
              <ModulePlaceholderPage
                title="ConfigMaps, Secrets & Ingresses"
                phase={4}
                description="CRUD seguro de variáveis de ambiente, segredos mascarados e rotas Traefik."
                plannedFeatures={[
                  'Secrets mascarados com botão de revelar e import/export .env',
                  'Gestão completa de Services e Ingresses Traefik',
                ]}
              />
            }
          />
          <Route
            path="/k8s/storage"
            element={
              <ModulePlaceholderPage
                title="PVCs & Imagens containerd"
                phase={4}
                description="Armazenamento persistente e limpeza granular via crictl."
                plannedFeatures={[
                  'Listagem de PVs/PVCs e uso de disco por diretório',
                  'Gerenciamento individual de imagens containerd e prune',
                ]}
              />
            }
          />
          <Route
            path="/k8s/yaml"
            element={
              <ModulePlaceholderPage
                title="Editor YAML & Apply"
                phase={4}
                description="Edite recursos K3s ao vivo ou faça deploy de novos manifestos direto no navegador."
                plannedFeatures={[
                  'Editor CodeMirror 6 com syntax highlighting YAML',
                  'Apply/diff direto contra a API do K3s',
                ]}
              />
            }
          />
          <Route
            path="/files"
            element={
              <ModulePlaceholderPage
                title="Explorador de Arquivos"
                phase={5}
                description="Mini-IDE com CodeMirror 6, streaming upload/download, zip/unzip e modo Raiz /."
                plannedFeatures={[
                  'Navegação em /home/ubuntu/aplicacoes e modo Raiz / protegido por PIN',
                  'Upload/download streaming real sem limite de base64 em memória',
                ]}
              />
            }
          />
          <Route
            path="/minecraft"
            element={
              <ModulePlaceholderPage
                title="Hub Minecraft (valley-server)"
                phase={5}
                description="Console RCON + Logs ao vivo, Mods, Configs e Backups corrigidos."
                plannedFeatures={[
                  'Console RCON + stream de logs lado a lado',
                  'Gerenciador de Mods (.jar) com ativar/desativar e upload',
                  'Backups corrigidos (bug de path no restore resolvido + download streaming)',
                ]}
              />
            }
          />
          <Route
            path="/projects"
            element={
              <ModulePlaceholderPage
                title="Hub Projetos & CI/CD"
                phase={5}
                description="Gestão consolidada de rotardv-prod, rotardv-qa e gitlab-runner."
                plannedFeatures={[
                  'Controle individual de rotardv-api, rotardv-painel e mongodb',
                  'Status do GitLab Runner e health-checks dos subdomínios',
                ]}
              />
            }
          />
          <Route path="/audit" element={<AuditPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AppShell>
    </BrowserRouter>
  );
}
