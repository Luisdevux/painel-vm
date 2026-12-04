import fs from 'node:fs';
import os from 'node:os';
import type { AuthMode, HostCapabilities, SystemStatus } from '@vmcontrol/shared';
import type { AppEnv } from '../../config/env.js';
import type { MongoManager } from '../../infrastructure/database/mongo.js';
import type { K8sClientProvider } from '../../infrastructure/k8s/k8s-client.js';

export class SystemStatusService {
  constructor(
    private readonly env: AppEnv,
    private readonly mongo: MongoManager,
    private readonly k8sProvider?: K8sClientProvider,
  ) {}

  private detectCapabilities(): HostCapabilities {
    const isLinux = process.platform === 'linux';
    return {
      systemd: isLinux && fs.existsSync('/run/systemd/system'),
      apt: isLinux && (fs.existsSync('/usr/bin/apt-get') || fs.existsSync('/bin/apt-get')),
      ufw: isLinux && (fs.existsSync('/usr/sbin/ufw') || fs.existsSync('/sbin/ufw')),
      docker: fs.existsSync(this.env.DOCKER_SOCKET_PATH),
      k8s: this.k8sProvider
        ? this.k8sProvider.isAvailable()
        : fs.existsSync(this.env.KUBECONFIG_PATH),
      cloudflared:
        isLinux &&
        (fs.existsSync('/usr/bin/cloudflared') ||
          fs.existsSync('/usr/local/bin/cloudflared') ||
          fs.existsSync('/etc/systemd/system/cloudflared.service')),
    };
  }

  getStatus(): SystemStatus {
    const effectiveAuthMode: AuthMode =
      this.env.NODE_ENV !== 'production' && this.env.DEV_AUTH_BYPASS ? 'dev' : this.env.AUTH_MODE;
    const kubeconfigPresent = this.k8sProvider
      ? this.k8sProvider.isAvailable()
      : fs.existsSync(this.env.KUBECONFIG_PATH);

    return {
      version: '2.0.0',
      environment: this.env.NODE_ENV,
      authMode: effectiveAuthMode,
      hostname: os.hostname(),
      platform: process.platform,
      arch: process.arch,
      release: os.release(),
      uptimeSeconds: Math.floor(os.uptime()),
      nodeVersion: process.version,
      panelServiceName: this.env.PANEL_SERVICE_NAME,
      aplicacoesRoot: this.env.APLICACOES_ROOT,
      capabilities: this.detectCapabilities(),
      services: {
        mongodb: this.mongo.getState(),
        cloudflareAccess: {
          enabled: effectiveAuthMode === 'cloudflare',
          teamDomain: this.env.CF_ACCESS_TEAM_DOMAIN,
        },
        k3s: {
          kubeconfigPresent,
        },
      },
    };
  }
}
