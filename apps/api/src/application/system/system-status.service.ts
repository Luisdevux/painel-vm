import fs from 'node:fs';
import os from 'node:os';
import type { SystemStatus } from '@vmcontrol/shared';
import type { AppEnv } from '../../config/env.js';
import type { MongoManager } from '../../infrastructure/database/mongo.js';

export class SystemStatusService {
  constructor(
    private readonly env: AppEnv,
    private readonly mongo: MongoManager,
  ) {}

  getStatus(): SystemStatus {
    return {
      version: '2.0.0',
      environment: this.env.NODE_ENV,
      hostname: os.hostname(),
      platform: process.platform,
      arch: process.arch,
      release: os.release(),
      uptimeSeconds: Math.floor(os.uptime()),
      nodeVersion: process.version,
      services: {
        mongodb: this.mongo.getState(),
        cloudflareAccess: {
          enabled: !(this.env.NODE_ENV !== 'production' && this.env.DEV_AUTH_BYPASS),
          teamDomain: this.env.CF_ACCESS_TEAM_DOMAIN,
        },
        k3s: {
          kubeconfigPresent: fs.existsSync(this.env.KUBECONFIG_PATH),
        },
      },
    };
  }
}
