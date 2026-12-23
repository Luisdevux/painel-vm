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
          text: 'Na [Visão Geral](/), clique em **Temas & Estilo** para escolher entre 8 paletas de cores (incluindo **Original (Zinc)**, claro e escuro), 6 estilos visuais (`Cards`, `Original`, `Clássico`, `Minimalista`, `Vidro` e `Compacto NOC`), 3 raios de borda e 6 presets prontos de layout — incluindo o **Original VM Control** (visual exato pré-reforma com barrinhas verdes). Clique em **Personalizar** para reordenar, redimensionar (`P`/`M`/`G`) ou escolher os widgets exibidos. As mesmas opções também estão em [Configurações](/settings) na aba **Aparência & Temas**, junto da aba **Menu Lateral** para ocultar grupos não utilizados (acessíveis pelo `Ctrl+K`).',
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
