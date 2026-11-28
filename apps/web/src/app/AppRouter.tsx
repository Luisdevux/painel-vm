import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { AuditPage } from '@/features/audit/pages/AuditPage';
import { CronPage } from '@/features/host/pages/CronPage';
import { NetworkSecurityPage } from '@/features/host/pages/NetworkSecurityPage';
import { PackagesPowerPage } from '@/features/host/pages/PackagesPowerPage';
import { ProcessesPage } from '@/features/host/pages/ProcessesPage';
import { ServicesPage } from '@/features/host/pages/ServicesPage';
import { TerminalPage } from '@/features/host/pages/TerminalPage';
import { MonitoringPage } from '@/features/monitoring/pages/MonitoringPage';
import { OverviewPage } from '@/features/overview/pages/OverviewPage';
import { ModulePlaceholderPage } from '@/features/roadmap/ModulePlaceholderPage';
import { SettingsPage } from '@/features/settings/pages/SettingsPage';

export function AppRouter() {
  return (
    <BrowserRouter>
      <AppShell>
        <Routes>
          <Route path="/" element={<OverviewPage />} />
          <Route path="/monitoring" element={<MonitoringPage />} />
          <Route path="/host/terminal" element={<TerminalPage />} />
          <Route path="/host/processes" element={<ProcessesPage />} />
          <Route path="/host/services" element={<ServicesPage />} />
          <Route path="/host/cron" element={<CronPage />} />
          <Route path="/host/packages" element={<PackagesPowerPage />} />
          <Route path="/host/network" element={<NetworkSecurityPage />} />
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
