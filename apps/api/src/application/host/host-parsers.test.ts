import { describe, expect, it } from 'vitest';
import { parseCrontabLines } from './cron.service.js';
import { parseAuthorizedKeys, parseSsOutput, parseUfwStatus } from './network-security.service.js';
import { parseAptUpgradable } from './packages-power.service.js';
import { parsePsOutput } from './process.service.js';
import { parseJournalJsonLines, parseSystemctlUnits } from './systemd.service.js';

describe('Host OS parsers', () => {
  it('faz parse de ps output corretamente', () => {
    const sample = [
      '  PID  PPID USER                 STAT %CPU %MEM   RSS     ELAPSED COMMAND',
      ' 1024     1 root                 Ssl  12.4  4.2 102400   12-03:11:02 /usr/local/bin/k3s server',
      ' 2048  1024 ubuntu               R+    1.2  0.5  20480       00:15 node dist/main.js',
    ].join('\n');
    const list = parsePsOutput(sample);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ pid: 1024, user: 'root', cpuPercent: 12.4 });
  });

  it('faz parse de systemctl units e journalctl JSON', () => {
    const units = parseSystemctlUnits(
      'k3s.service loaded active running Lightweight Kubernetes\ncloudflared.service loaded inactive dead Cloudflare Tunnel',
      'k3s.service enabled\ncloudflared.service disabled',
    );
    expect(units).toHaveLength(2);
    expect(units[0]).toMatchObject({ name: 'k3s.service', activeState: 'active', enabledState: 'enabled' });

    const journal = parseJournalJsonLines(
      JSON.stringify({
        __REALTIME_TIMESTAMP: '1764331200000000',
        _SYSTEMD_UNIT: 'k3s.service',
        PRIORITY: '6',
        MESSAGE: 'Cluster ready',
      }),
    );
    expect(journal).toHaveLength(1);
    expect(journal[0]).toMatchObject({ unit: 'k3s.service', message: 'Cluster ready', priority: 6 });
  });

  it('faz parse de crontab mantendo ativos, desativados e comentários (ignorando cabeçalhos Ubuntu)', () => {
    const raw = [
      '# Edit this file to introduce tasks to be run by cron.',
      '# m h  dom mon dow   command',
      '# Backup automatico Minecraft',
      '0 */6 * * * /home/ubuntu/aplicacoes/minecraft/scripts/backup-world.sh >> /tmp/b.log 2>&1',
      '# @daily /usr/local/bin/cleanup.sh',
    ].join('\n');
    const jobs = parseCrontabLines(raw);
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({ schedule: '0 */6 * * *', enabled: true, comment: 'Backup automatico Minecraft' });
    expect(jobs[1]).toMatchObject({ schedule: '@daily', enabled: false });
  });

  it('faz parse de apt list --upgradable, ss -tulpn, ufw status (incluindo FWD) e authorized_keys (com opções)', () => {
    const pkgs = parseAptUpgradable(
      'Listing...\nopenssl/noble-updates,noble-security 3.0.13-0ubuntu3.4 arm64 [upgradable from: 3.0.13-0ubuntu3.3]',
    );
    expect(pkgs).toHaveLength(1);
    expect(pkgs[0]).toMatchObject({ name: 'openssl', isSecurity: true });
    expect(
      parseAptUpgradable(
        'curl/noble-updates 8.5.0-2ubuntu10.6 arm64 [upgradable from: 8.5.0-2ubuntu10.5]',
      ),
    ).toHaveLength(1);

    const ports = parseSsOutput(
      'Netid State Recv-Q Send-Q Local Address:Port Peer Address:Port Process\ntcp LISTEN 0 4096 0.0.0.0:22 0.0.0.0:* users:(("sshd",pid=912,fd=3))',
    );
    expect(ports[0]).toMatchObject({ protocol: 'tcp', localPort: '22', processName: 'sshd', pid: 912 });

    const ufw = parseUfwStatus(
      'Status: active\n\n[ 1] 22/tcp ALLOW IN Anywhere\n[ 2] 25565/tcp ALLOW IN Anywhere\n[ 3] 10.42.0.0/16 ALLOW FWD Anywhere',
    );
    expect(ufw.active).toBe(true);
    expect(ufw.rules).toHaveLength(3);

    const keys = parseAuthorizedKeys(
      'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestKeyBlob1234567890 luis@desktop\nno-port-forwarding,no-agent-forwarding ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABgQTestBlob9999999 oracle@vm',
    );
    expect(keys[0]).toMatchObject({ type: 'ssh-ed25519', comment: 'luis@desktop' });
    expect(keys[1]).toMatchObject({ type: 'ssh-rsa', comment: 'oracle@vm' });
  });
});
