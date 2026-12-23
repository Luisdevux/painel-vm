import type { DocTopic } from '../lib/doc-types';

export const panelTopic: DocTopic = {
  id: 'panel',
  label: 'Sobre o Painel',
  sections: [
    {
      id: 'security',
      title: 'PIN, Owners e Auditoria',
      blocks: [
        {
          type: 'text',
          text: 'Cada usuário autenticado configura um **PIN pessoal** para desbloquear o Modo Elevado temporário antes de executar ações destrutivas ou sensíveis.',
        },
        {
          type: 'list',
          items: [
            'Todas as ações elevadas ficam gravadas em [Auditoria](/audit) com ator, IP, recurso e status.',
            'Segredos em cofres são criptografados em repouso com AES-256-GCM e jamais enviados sem solicitação explícita.',
            'Gerencie usuários autorizados, banco MongoDB do painel e backups de configuração em [Configurações](/settings).',
          ],
        },
      ],
    },
    {
      id: 'customization',
      title: 'Aparência, Temas e Visão Geral personalizáveis',
      blocks: [
        {
          type: 'text',
          text: 'Na [Visão Geral](/), clique em **Temas & Estilo** para escolher entre 8 paletas prontas (incluindo **Original (Zinc)**, claro e escuro), criar um tema **Personalizado** (cores individuais com contraste WCAG automático, raio em `px` e exportar/importar JSON), ajustar largura das páginas, densidade, tipografia, barra lateral e cor das barrinhas, além de 6 estilos visuais e 6 presets prontos — incluindo o **Original VM Control**. Clique em **Personalizar** para reordenar, redimensionar (`P`/`M`/`G`) ou escolher os widgets exibidos. As mesmas opções também estão em [Configurações](/settings) na aba **Aparência & Temas**, junto da aba **Menu Lateral** (itens ocultos continuam acessíveis pelo `Ctrl+K`).',
        },
      ],
    },
    {
      id: 'ai-ready',
      title: 'Acesso por agentes (llms.txt e WebMCP)',
      blocks: [
        {
          type: 'text',
          text: 'A documentação é exportada automaticamente em `/llms.txt` e `/docs/<topico>.md`. Em navegadores compatíveis com WebMCP, o painel expõe exclusivamente ferramentas de **leitura e navegação** — nenhuma mutação ou segredo é exposto.',
        },
      ],
    },
  ],
};
