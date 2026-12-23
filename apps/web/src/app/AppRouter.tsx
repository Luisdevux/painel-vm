import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { ErrorBoundary } from '@/components/layout/ErrorBoundary';
import { Skeleton } from '@/components/ui/skeleton';
import { AuthGate } from '@/features/auth/components/AuthGate';
import { OverviewPage } from '@/features/overview/pages/OverviewPage';
import { SudoProvider } from './providers/SudoProvider';

const MonitoringPage = lazy(() =>
  import('@/features/monitoring/pages/MonitoringPage').then((m) => ({ default: m.MonitoringPage })),
);
const PublicStatusPage = lazy(() =>
  import('@/features/monitoring/pages/PublicStatusPage').then((m) => ({
    default: m.PublicStatusPage,
  })),
);
const LogExplorerPage = lazy(() =>
  import('@/features/monitoring/pages/LogExplorerPage').then((m) => ({
    default: m.LogExplorerPage,
  })),
);
const DomainsCloudflarePage = lazy(() =>
  import('@/features/monitoring/pages/DomainsCloudflarePage').then((m) => ({
    default: m.DomainsCloudflarePage,
  })),
);
const OracleCloudPage = lazy(() =>
  import('@/features/oci/pages/OracleCloudPage').then((m) => ({
    default: m.OracleCloudPage,
  })),
);
const TerminalPage = lazy(() =>
  import('@/features/host/pages/TerminalPage').then((m) => ({ default: m.TerminalPage })),
);
const ProcessesPage = lazy(() =>
  import('@/features/host/pages/ProcessesPage').then((m) => ({ default: m.ProcessesPage })),
);
const ServicesPage = lazy(() =>
  import('@/features/host/pages/ServicesPage').then((m) => ({ default: m.ServicesPage })),
);
const CronPage = lazy(() =>
  import('@/features/host/pages/CronPage').then((m) => ({ default: m.CronPage })),
);
const PackagesPowerPage = lazy(() =>
  import('@/features/host/pages/PackagesPowerPage').then((m) => ({ default: m.PackagesPowerPage })),
);
const SystemMaintenancePage = lazy(() =>
  import('@/features/host/pages/SystemMaintenancePage').then((m) => ({
    default: m.SystemMaintenancePage,
  })),
);
const NetworkSecurityPage = lazy(() =>
  import('@/features/host/pages/NetworkSecurityPage').then((m) => ({ default: m.NetworkSecurityPage })),
);
const GitDeployPage = lazy(() =>
  import('@/features/host/pages/GitDeployPage').then((m) => ({ default: m.GitDeployPage })),
);
const ClusterPage = lazy(() =>
  import('@/features/kubernetes/pages/ClusterPage').then((m) => ({ default: m.ClusterPage })),
);
const WorkloadsPage = lazy(() =>
  import('@/features/kubernetes/pages/WorkloadsPage').then((m) => ({ default: m.WorkloadsPage })),
);
const ConfigsNetworkPage = lazy(() =>
  import('@/features/kubernetes/pages/ConfigsNetworkPage').then((m) => ({
    default: m.ConfigsNetworkPage,
  })),
);
const StorageImagesPage = lazy(() =>
  import('@/features/kubernetes/pages/StorageImagesPage').then((m) => ({
    default: m.StorageImagesPage,
  })),
);
const YamlEditorPage = lazy(() =>
  import('@/features/kubernetes/pages/YamlEditorPage').then((m) => ({ default: m.YamlEditorPage })),
);
const DockerContainersPage = lazy(() =>
  import('@/features/docker/pages/DockerContainersPage').then((m) => ({
    default: m.DockerContainersPage,
  })),
);
const DockerStacksPage = lazy(() =>
  import('@/features/docker/pages/DockerStacksPage').then((m) => ({
    default: m.DockerStacksPage,
  })),
);
const DockerResourcesPage = lazy(() =>
  import('@/features/docker/pages/DockerResourcesPage').then((m) => ({
    default: m.DockerResourcesPage,
  })),
);
const FilesPage = lazy(() =>
  import('@/features/files/pages/FilesPage').then((m) => ({ default: m.FilesPage })),
);
const AppStoreDeployPage = lazy(() =>
  import('@/features/deploy/pages/AppStoreDeployPage').then((m) => ({
    default: m.AppStoreDeployPage,
  })),
);
const MinecraftHubPage = lazy(() =>
  import('@/features/apps/pages/MinecraftHubPage').then((m) => ({ default: m.MinecraftHubPage })),
);
const ProjectsHubPage = lazy(() =>
  import('@/features/apps/pages/ProjectsHubPage').then((m) => ({ default: m.ProjectsHubPage })),
);
const BackupsPage = lazy(() =>
  import('@/features/backups/pages/BackupsPage').then((m) => ({ default: m.BackupsPage })),
);
const DatabasesPage = lazy(() =>
  import('@/features/databases/pages/DatabasesPage').then((m) => ({ default: m.DatabasesPage })),
);
const BucketsPage = lazy(() =>
  import('@/features/buckets/pages/BucketsPage').then((m) => ({ default: m.BucketsPage })),
);
const AuditPage = lazy(() =>
  import('@/features/audit/pages/AuditPage').then((m) => ({ default: m.AuditPage })),
);
const SettingsPage = lazy(() =>
  import('@/features/settings/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const MapPage = lazy(() =>
  import('@/features/map/pages/MapPage').then((m) => ({ default: m.MapPage })),
);
const DocsPage = lazy(() =>
  import('@/features/docs/pages/DocsPage').then((m) => ({ default: m.DocsPage })),
);

function RouteFallback() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-72 w-full" />
    </div>
  );
}

function RoutedContent() {
  const location = useLocation();
  return (
    <ErrorBoundary key={location.pathname}>
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<OverviewPage />} />
          <Route path="/map" element={<MapPage />} />
          <Route path="/docs" element={<DocsPage />} />
          <Route path="/monitoring" element={<MonitoringPage />} />
          <Route path="/logs" element={<LogExplorerPage />} />
          <Route path="/domains" element={<DomainsCloudflarePage />} />
          <Route path="/oracle" element={<OracleCloudPage />} />
          <Route path="/host/terminal" element={<TerminalPage />} />
          <Route path="/host/processes" element={<ProcessesPage />} />
          <Route path="/host/services" element={<ServicesPage />} />
          <Route path="/host/cron" element={<CronPage />} />
          <Route path="/host/packages" element={<PackagesPowerPage />} />
          <Route path="/host/system" element={<SystemMaintenancePage />} />
          <Route path="/host/network" element={<NetworkSecurityPage />} />
          <Route path="/host/git" element={<GitDeployPage />} />
          <Route path="/k8s/cluster" element={<ClusterPage />} />
          <Route path="/k8s/workloads" element={<WorkloadsPage />} />
          <Route path="/k8s/configs" element={<ConfigsNetworkPage />} />
          <Route path="/k8s/storage" element={<StorageImagesPage />} />
          <Route path="/k8s/yaml" element={<YamlEditorPage />} />
          <Route path="/docker/containers" element={<DockerContainersPage />} />
          <Route path="/docker/stacks" element={<DockerStacksPage />} />
          <Route path="/docker/resources" element={<DockerResourcesPage />} />
          <Route path="/files" element={<FilesPage />} />
          <Route path="/deploy" element={<AppStoreDeployPage />} />
          <Route path="/minecraft" element={<MinecraftHubPage />} />
          <Route path="/projects" element={<ProjectsHubPage />} />
          <Route path="/databases" element={<DatabasesPage />} />
          <Route path="/buckets" element={<BucketsPage />} />
          <Route path="/backups" element={<BackupsPage />} />
          <Route path="/audit" element={<AuditPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}

export function AppRouter() {
  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/status"
          element={
            <Suspense
              fallback={
                <div className="mx-auto max-w-4xl space-y-4 p-6">
                  <Skeleton className="h-12 w-64" />
                  <Skeleton className="h-48 w-full" />
                </div>
              }
            >
              <PublicStatusPage />
            </Suspense>
          }
        />
        <Route
          path="/*"
          element={
            <AuthGate>
              <SudoProvider>
                <AppShell>
                  <RoutedContent />
                </AppShell>
              </SudoProvider>
            </AuthGate>
          }
        />
      </Routes>
    </BrowserRouter>
  );
}
