# Host Linux

## Firewall UFW, SSH e Fail2ban

Em [Rede & Firewall](/host/network), revise portas abertas (`ss`), regras UFW, postura SSH e bloqueios ativos do fail2ban.

> **Evite perder acesso SSH.** Antes de ativar ou alterar regras UFW, garanta que a porta SSH (ou túnel Cloudflare Access) esteja explicitamente liberada.

## Serviços, Pacotes e Manutenção

| Módulo | Uso principal |
| --- | --- |
| [Systemd & Logs](/host/services) | Reiniciar daemons e acompanhar journalctl ao vivo. |
| [Processos](/host/processes) | Inspecionar consumo por PID e enviar SIGTERM/SIGKILL. |
| [Pacotes APT](/host/packages) | Atualizar sistema e revisar upgrades disponíveis. |
| [Sistema & Manutenção](/host/system) | Ajustar swap, hostname, timezone, dmesg e energia. |
| [Cron & Agendamentos](/host/cron) | Gerenciar crontabs e timers do host. |
| [Terminal Host](/host/terminal) | Shell PTY interativo protegido pelo Modo Elevado (PIN). |

## Hub Minecraft

Para servidores Minecraft gerenciados, o [Hub Minecraft](/minecraft) reúne console RCON, gerenciamento de jogadores, ícone do servidor, MOTD, mods via Modrinth, diagnósticos JVM, crash reports e backups.
