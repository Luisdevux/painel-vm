import type { DocTopic } from '../lib/doc-types';

export const cicdTopic: DocTopic = {
  id: 'cicd',
  label: 'Git & CI/CD',
  sections: [
    {
      id: 'git',
      title: 'Repositórios Git e Webhooks HMAC',
      blocks: [
        {
          type: 'text',
          text: 'A tela [Git & Auto-Deploy](/host/git) lista repositórios locais, permite fetch/pull, troca de branch, rollback e configuração de webhooks assinados com HMAC-SHA256 para acionar atualizações automáticas.',
        },
      ],
    },
    {
      id: 'self-update',
      title: 'Atualização do próprio painel',
      blocks: [
        {
          type: 'text',
          text: 'O VM Control verifica novas versões no repositório configurado e permite atualizar ou reverter diretamente em [Git & Auto-Deploy](/host/git) com proteção por PIN.',
        },
      ],
    },
  ],
};
