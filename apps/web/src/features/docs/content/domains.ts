import type { DocTopic } from '../lib/doc-types';

export const domainsTopic: DocTopic = {
  id: 'domains',
  label: 'Domínios & Rede',
  sections: [
    {
      id: 'cloudflare',
      title: 'Cloudflare Tunnel & Zero Trust',
      description: 'Exponha aplicações em HTTPS sem abrir portas 80/443 no firewall da VPS.',
      blocks: [
        {
          type: 'text',
          text: 'Em [Domínios & Cloudflare](/domains), você acompanha o daemon `cloudflared`, gráficos de tráfego, rotas do túnel, registros DNS, regras de firewall de borda e aplicações protegidas pelo Cloudflare Access.',
        },
        {
          type: 'list',
          items: [
            'O tráfego sai da VPS para a Cloudflare de forma cifrada; portas web não precisam ficar expostas na internet.',
            'Use Access (Zero Trust) para restringir o painel administrativo e ferramentas internas por e-mail.',
            'A página pública de status pode ser publicada em um subdomínio dedicado e isolado do painel.',
            'Use a aba **Blueprint / Clonar** para exportar em JSON todas as configurações da Cloudflare (Tunnel, rotas CIDR, DNS completo, todas as ~44 Zone Settings editáveis, Rulesets de todas as fases, Page Rules, Access completo, Firewall, Universal SSL, Managed Transforms, Bot Fight, Email Routing e Workers) com matriz de cobertura e placeholders portáveis (`{{DOMAIN}}`, `{{TUNNEL_TARGET}}`, `{{OWNER_EMAIL}}`).',
          ],
        },
      ],
    },
    {
      id: 'reverse-proxy',
      title: 'Proxy Reverso (Caddy / Nginx)',
      description: 'Edição segura de arquivos de proxy nativos com validação antes do reload.',
      blocks: [
        {
          type: 'text',
          text: 'Para hosts que usam Caddy ou Nginx diretamente no Linux, a aba Proxy Reverso em [Domínios & Cloudflare](/domains) detecta o serviço instalado, valida a sintaxe antes de aplicar (`preflight`) e registra cada alteração na auditoria.',
        },
      ],
    },
    {
      id: 'map',
      title: 'Mapa interativo da VPS',
      blocks: [
        {
          type: 'text',
          text: 'Use [Mapa da VPS](/map) para enxergar o fluxo completo de entrada, túnel, Ingress, projetos, pods, volumes e bancos. Alterne entre as lentes **Acesso**, **Segurança**, **Dados e backup**, **Deploy** e **Avisos**.',
        },
      ],
    },
  ],
};
