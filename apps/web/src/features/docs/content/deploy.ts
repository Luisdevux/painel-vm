import type { DocTopic } from '../lib/doc-types';

export const deployTopic: DocTopic = {
  id: 'deploy',
  label: 'Subir Projetos',
  sections: [
    {
      id: 'app-store',
      title: 'Subir pela App Store & Deploy Guiado',
      description: 'Templates prontos para Kubernetes (K3s) e Docker Compose com HTTPS opcional.',
      blocks: [
        {
          type: 'text',
          text: 'O caminho mais rápido para publicar uma nova aplicação ou serviço de suporte é o assistente em [App Store & Deploy](/deploy). Ele gera os manifestos, valida variáveis e publica o endereço com segurança.',
        },
        {
          type: 'flow',
          items: [
            { title: 'Escolha o template', text: 'Selecione entre banco de dados, automação, proxy ou aplicação customizada.' },
            { title: 'Defina runtime', text: 'Escolha K3s (padrão recomendado em cluster) ou Docker Compose.' },
            { title: 'Configure domínio', text: 'Opcionalmente crie a rota HTTPS no Cloudflare Tunnel e proteja com Access.' },
            { title: 'Aplique com PIN', text: 'A criação real sempre pede confirmação no Modo Elevado.' },
          ],
        },
        {
          type: 'note',
          tone: 'warning',
          title: 'Atenção à arquitetura da imagem.',
          text: 'Antes de subir uma imagem customizada, confirme se ela suporta a arquitetura do host (`amd64` ou `arm64`) em [Visão Geral](/).',
        },
      ],
    },
    {
      id: 'smart-start',
      title: 'Start inteligente de dependências K3s',
      description: 'Suba aplicações paradas junto com bancos e volumes faltantes na ordem certa.',
      blocks: [
        {
          type: 'text',
          text: 'Em [Projetos & CI/CD](/projects) e [Workloads & Pods](/k8s/workloads), ao ligar ou reiniciar um serviço parado (`0 -> 1` réplica), o painel analisa automaticamente as dependências via ConfigMaps, Secrets, Services e a anotação `vmcontrol.io/depends-on`.',
        },
        {
          type: 'list',
          items: [
            'Se um banco (PostgreSQL, MongoDB, Redis) estiver parado, o assistente oferece ligá-lo antes da aplicação.',
            'Se um volume PVC listado pelo workload não existir mais, é possível criá-lo na hora informando o tamanho em GB.',
            'Após aplicar manifestos no [Editor YAML](/k8s/yaml), o painel também confere dependências automaticamente.',
          ],
        },
      ],
    },
    {
      id: 'projects',
      title: 'Gerenciar namespaces e projetos',
      blocks: [
        {
          type: 'text',
          text: 'A tela [Projetos & CI/CD](/projects) agrupa workloads por namespace, separa ambientes pelo sufixo (`-prod`, `-qa`, `-dev`, `-staging`), ignora Jobs concluídos na contagem de pods ativos e exibe o menu 3-pontos com escala, logs, describe, restart e edição YAML.',
        },
      ],
    },
  ],
};
