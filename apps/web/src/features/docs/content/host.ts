import type { DocTopic } from '../lib/doc-types';

export const hostTopic: DocTopic = {
  id: 'host',
  label: 'Host Linux',
  sections: [
    {
      id: 'security',
      title: 'Firewall UFW, SSH e Fail2ban',
      blocks: [
        {
          type: 'text',
          text: 'Em [Rede & Firewall](/host/network), revise portas abertas (`ss`), regras UFW, postura SSH e bloqueios ativos do fail2ban.',
        },
        {
          type: 'note',
          tone: 'warning',
          title: 'Evite perder acesso SSH.',
          text: 'Antes de ativar ou alterar regras UFW, garanta que a porta SSH (ou túnel Cloudflare Access) esteja explicitamente liberada.',
        },
      ],
    },
    {
      id: 'systemd',
      title: 'Serviços, Pacotes e Manutenção',
      blocks: [
        {
          type: 'table',
          head: ['Módulo', 'Uso principal'],
          rows: [
            ['[Systemd & Logs](/host/services)', 'Reiniciar daemons e acompanhar journalctl ao vivo.'],
            ['[Processos](/host/processes)', 'Inspecionar consumo por PID e enviar SIGTERM/SIGKILL.'],
            ['[Pacotes APT](/host/packages)', 'Atualizar sistema e revisar upgrades disponíveis.'],
            ['[Sistema & Manutenção](/host/system)', 'Ajustar swap, hostname, timezone, dmesg e energia.'],
            ['[Cron & Agendamentos](/host/cron)', 'Gerenciar crontabs e timers do host.'],
            ['[Terminal Host](/host/terminal)', 'Shell PTY interativo protegido pelo Modo Elevado (PIN).'],
          ],
        },
      ],
    },
    {
      id: 'minecraft',
      title: 'Hub Minecraft',
      blocks: [
        {
          type: 'text',
          text: 'Para servidores Minecraft gerenciados, o [Hub Minecraft](/minecraft) reúne console RCON, gerenciamento de jogadores, ícone do servidor, MOTD, mods via Modrinth, diagnósticos JVM, crash reports e backups.',
        },
      ],
    },
  ],
};
