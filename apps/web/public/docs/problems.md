# Problemas Comuns

## OOMKilled (Memória insuficiente)

Container encerrado pelo kernel ao atingir o limite de RAM.

1. **Confirme no describe**: Abra [Workloads & Pods](/k8s/workloads) e verifique `Last State: Terminated / Reason: OOMKilled`.
2. **Revise limites YAML**: Ajuste `resources.limits.memory` no [Editor YAML](/k8s/yaml) ou verifique vazamentos na aplicação.
3. **Confira RAM do host**: Valide memória disponível e swap em [Sistema & Manutenção](/host/system).

## CrashLoopBackOff

- Abra os logs do container anterior em [Workloads & Pods](/k8s/workloads) ou na [Central de Logs](/logs).
- Verifique variáveis obrigatórias em [Configs, Secrets & Rede](/k8s/configs) e se dependências como banco de dados estão no ar.

## ImagePullBackOff / ErrImagePull

- Confirme o nome e a tag da imagem, bem como compatibilidade com a arquitetura da CPU (`amd64`/`arm64`).
- Para repositórios privados, crie ou atualize o Pull Secret em [Configs, Secrets & Rede](/k8s/configs).

## 502 Bad Gateway / Erro DNS

- Confira se o serviço de destino no [Domínios & Cloudflare](/domains) aponta para o endereço e porta corretos.
- Valide se os pods estão `Ready` em [Projetos & CI/CD](/projects) e inspecione a rota em [Mapa da VPS](/map).
