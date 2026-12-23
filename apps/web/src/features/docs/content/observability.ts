import type { DocTopic } from '../lib/doc-types';

export const observabilityTopic: DocTopic = {
  id: 'observability',
  label: 'Observabilidade',
  sections: [
    {
      id: 'monitoring',
      title: 'Métricas, Alertas, TLS e Manutenção',
      blocks: [
        {
          type: 'text',
          text: 'Em [Monitoramento](/monitoring), acompanhe séries históricas de CPU, memória, disco, I/O e rede, checks de disponibilidade SLA, monitoramento de expiração TLS e canais de alerta (Discord, Telegram, Slack, ntfy, SMTP ou webhook genérico).',
        },
        {
          type: 'list',
          items: [
            'Use janelas de manutenção para silenciar alertas previstos durante atualizações ou reinicializações.',
            'Configure a página pública de status em modo opt-in expondo somente os serviços marcados.',
          ],
        },
      ],
    },
    {
      id: 'logs',
      title: 'Central de Logs Unificada',
      blocks: [
        {
          type: 'text',
          text: 'A [Central de Logs](/logs) agrega entradas do `journald`, pods do Kubernetes e containers Docker com filtro por severidade, janela de tempo, texto ou regex.',
        },
      ],
    },
    {
      id: 'oracle',
      title: 'Oracle Cloud & Custos',
      blocks: [
        {
          type: 'text',
          text: 'Conecte sua tenancy OCI via chave API RSA-SHA256 em [Oracle Cloud & Custos](/oracle) para acompanhar gasto atual, projeção mensal e maiores serviços sem expor credenciais no navegador.',
        },
      ],
    },
    {
      id: 'radar',
      title: 'Radar de Atualizações de Imagens',
      blocks: [
        {
          type: 'text',
          text: 'Em [Disco & Imagens](/k8s/storage), o radar consulta registries OCI para detectar tags/digests mais recentes em workloads K3s e containers Docker.',
        },
      ],
    },
  ],
};
