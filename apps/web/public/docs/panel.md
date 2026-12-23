# Sobre o Painel

## PIN, Owners e Auditoria

Cada usuário autenticado configura um **PIN pessoal** para desbloquear o Modo Elevado temporário antes de executar ações destrutivas ou sensíveis.

- Todas as ações elevadas ficam gravadas em [Auditoria](/audit) com ator, IP, recurso e status.
- Segredos em cofres são criptografados em repouso com AES-256-GCM e jamais enviados sem solicitação explícita.
- Gerencie usuários autorizados, banco MongoDB do painel e backups de configuração em [Configurações](/settings).

## Aparência, Temas e Visão Geral personalizáveis

Na [Visão Geral](/), clique em **Temas & Estilo** para escolher entre 7 paletas de cores (claro e escuro), 5 estilos visuais (`Cards`, `Clássico VM Control`, `Minimalista`, `Vidro` e `Compacto NOC`), 3 raios de borda e 5 presets prontos de layout. Clique em **Personalizar** para reordenar, redimensionar (`P`/`M`/`G`) ou escolher os widgets exibidos. As mesmas opções também estão em [Configurações](/settings) na aba **Aparência & Temas**, junto da aba **Menu Lateral** para ocultar grupos não utilizados (acessíveis pelo `Ctrl+K`).

## Acesso por agentes (llms.txt e WebMCP)

A documentação é exportada automaticamente em `/llms.txt` e `/docs/<topico>.md`. Em navegadores compatíveis com WebMCP, o painel expõe exclusivamente ferramentas de **leitura e navegação** — nenhuma mutação ou segredo é exposto.
