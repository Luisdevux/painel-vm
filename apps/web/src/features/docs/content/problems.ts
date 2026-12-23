import type { DocTopic } from '../lib/doc-types';

export const problemsTopic: DocTopic = {
  id: 'problems',
  label: 'Problemas Comuns',
  sections: [
    {
      id: 'oomkilled',
      title: 'OOMKilled (Memória insuficiente)',
      description: 'Container encerrado pelo kernel ao atingir o limite de RAM.',
      blocks: [
        {
          type: 'steps',
          items: [
            { title: 'Confirme no describe', text: 'Abra [Workloads & Pods](/k8s/workloads) e verifique `Last State: Terminated / Reason: OOMKilled`.' },
            { title: 'Revise limites YAML', text: 'Ajuste `resources.limits.memory` no [Editor YAML](/k8s/yaml) ou verifique vazamentos na aplicação.' },
            { title: 'Confira RAM do host', text: 'Valide memória disponível e swap em [Sistema & Manutenção](/host/system).' },
          ],
        },
      ],
    },
    {
      id: 'crashloop',
      title: 'CrashLoopBackOff',
      blocks: [
        {
          type: 'list',
          items: [
            'Abra os logs do container anterior em [Workloads & Pods](/k8s/workloads) ou na [Central de Logs](/logs).',
            'Verifique variáveis obrigatórias em [Configs, Secrets & Rede](/k8s/configs) e se dependências como banco de dados estão no ar.',
          ],
        },
      ],
    },
    {
      id: 'imagepull',
      title: 'ImagePullBackOff / ErrImagePull',
      blocks: [
        {
          type: 'list',
          items: [
            'Confirme o nome e a tag da imagem, bem como compatibilidade com a arquitetura da CPU (`amd64`/`arm64`).',
            'Para repositórios privados, crie ou atualize o Pull Secret em [Configs, Secrets & Rede](/k8s/configs).',
          ],
        },
      ],
    },
    {
      id: 'bad-gateway',
      title: '502 Bad Gateway / Erro DNS',
      blocks: [
        {
          type: 'list',
          items: [
            'Confira se o serviço de destino no [Domínios & Cloudflare](/domains) aponta para o endereço e porta corretos.',
            'Valide se os pods estão `Ready` em [Projetos & CI/CD](/projects) e inspecione a rota em [Mapa da VPS](/map).',
          ],
        },
      ],
    },
  ],
};
