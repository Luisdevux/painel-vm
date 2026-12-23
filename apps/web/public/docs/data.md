# Dados & Backups

## Bancos de Dados e Diagrama ER

Inspeção, diagrama visual de relacionamentos, consultas somente leitura, dump e restore.

A tela [Bancos de Dados](/databases) descobre automaticamente instâncias PostgreSQL, MongoDB e Redis no K3s e no Docker.

- **Resumo & Dump**: versão, tamanho, conexões, download de dump e envio direto para S3/R2.
- **Explorar Dados (Read-Only)**: consultas SQL somente leitura (`SELECT`/`WITH`/`SHOW`/`EXPLAIN`), find estruturado no MongoDB e inspeção de chaves Redis.
- **Visualização (ER)**: diagrama interativo de tabelas/coleções, chaves primárias, chaves estrangeiras e relações deduzidas no MongoDB.

## Garage S3 Nativo e Contas Multi-Provedor

Em [Buckets S3](/buckets), a aba **Servidores** permite administrar nativamente clusters Garage (buckets, chaves, cotas, aliases e publicação pública via Cloudflare) além de contas MinIO, Cloudflare R2, AWS S3 e Backblaze B2.

Na aba **Arquivos**, você navega por pastas, visualiza imagens/PDFs/textos, faz upload com barra de progresso, renomeia objetos e gera URLs pré-assinadas.

## Backups S3/R2 com criptografia

Configure políticas agendadas em [Backups S3/R2](/backups) com criptografia **AES-256-GCM** no envio. Após uma execução manual, o agendador respeita o intervalo antes de disparar novamente.

> **Guarde a frase de criptografia fora da VPS.** Sem ela, backups criptografados não podem ser restaurados em um desastre.
