# Observabilidade

## Métricas, Alertas, TLS e Manutenção

Em [Monitoramento](/monitoring), acompanhe séries históricas de CPU, memória, disco, I/O e rede, checks de disponibilidade SLA, monitoramento de expiração TLS e canais de alerta (Discord, Telegram, Slack, ntfy, SMTP ou webhook genérico).

- Use janelas de manutenção para silenciar alertas previstos durante atualizações ou reinicializações.
- Configure a página pública de status em modo opt-in expondo somente os serviços marcados.

## Central de Logs Unificada

A [Central de Logs](/logs) agrega entradas do `journald`, pods do Kubernetes e containers Docker com filtro por severidade, janela de tempo, texto ou regex.

## Oracle Cloud & Custos

Conecte sua tenancy OCI via chave API RSA-SHA256 em [Oracle Cloud & Custos](/oracle) para acompanhar gasto atual, projeção mensal e maiores serviços sem expor credenciais no navegador.

## Radar de Atualizações de Imagens

Em [Disco & Imagens](/k8s/storage), o radar consulta registries OCI para detectar tags/digests mais recentes em workloads K3s e containers Docker.
