# Ambiente para Higgsfield API

Preparação local adicionada em 6 de outubro de 2026 e preservada na V1.0.1. Node já oferece `fetch`, HTTPS e timeout: não é necessário instalar contêiner ou serviço auxiliar para esta conexão REST. Não foi adicionado SDK com envio/retry automático.

## Estado atual

- `.env.example` declara `HF_API_KEY` vazio; `.env` é ignorado pelo Git.
- `npm run api:setup` cria `.env` com permissão `0600`, sem credenciais. Se existir, preserva o arquivo integralmente.
- CLI e ferramentas de API carregam apenas as variáveis da aplicação; valores já presentes no ambiente do terminal têm precedência.
- `npm run api:status` e `npm run doctor` verificam a configuração local sem acessar a rede. Presença de chave não significa autenticação confirmada.
- Cliente REST para consultar status de uma requisição API existente, com HTTPS fixo, timeout, validação, sem redirects e sem retry.
- Geração por API permanece desabilitada. O fluxo MCP e suas aprovações continuam funcionando independentemente da chave API.
- Codex, Claude e o modo manual usam o mesmo cliente de leitura. A troca de Diretor não habilita endpoint, credencial ou geração.

## Configurar a chave

1. Acesse [API keys do Higgsfield](https://open.higgsfield.ai/api-keys) com sua conta. Copie a credencial completa disponibilizada pelo portal.
2. Edite **somente o `.env` local** e preencha a variável `HF_API_KEY`. Cole a credencial como foi copiada, sem acrescentar o prefixo `Key `. Não cole a chave no chat nem no `.env.example`.
3. Execute:

```bash
npm run api:status
```

`credential: present` indica que a credencial foi encontrada em formato local aceitável. `authentication: not_verified` continua correto até ocorrer uma consulta autenticada bem-sucedida. A chave nunca aparece no diagnóstico.

O portal atual pede a credencial completa. A documentação compartilhada descreve a composição key ID/secret; este cliente preserva o valor copiado e acrescenta somente o esquema HTTP `Authorization: Key ...`.

## Verificação de autenticação sem geração

Se você já tem um `request_id` de uma produção feita pela **API** nessa conta:

```bash
npm run api:check -- --request-id UUID_DA_REQUISICAO_EXISTENTE
```

O comando executa um único GET no status desse request. Não use o ID de um job MCP presumindo que pertence ao mesmo sistema. Não criamos uma geração apenas para obter um ID de teste.

Sem request existente, mantenha a verificação local; a autenticação remota segue não testada. Respostas 401/403/404 não são tratadas como prova de conexão. O cliente não usa URLs arbitrárias retornadas pelo servidor e não mostra corpos de erro que poderiam conter dados sensíveis.

## Limite desta preparação

Esta entrega prepara configuração e acesso REST de leitura. Não representa uma implementação completa de produção pela API. A V1.1 ainda precisa conectar endpoints e schemas de cada modelo ao ledger: cotação, aprovação, reserva, claim persistente, request ID, resultado e conciliação. IDs de modelo e schemas MCP não devem ser enviados automaticamente para endpoints REST.

`HiggsfieldApiProvider.submitVideo()` falha com `PAID_API_DISABLED`, mesmo se houver chave. Nenhum comando novo submete geração, faz upload ou compra créditos. Não ative o provider no roteador para contornar esse limite.

## Evidências e fontes

Testes usam `fetch` injetado com respostas locais; nenhuma credencial real ou geração remota é necessária.

Na entrega que introduziu a preparação, 43/43 testes passaram (11 então novos), junto com typecheck, build e formatação. O diagnóstico sanitizado confirmou `authentication: not_verified`, `httpRuntime: true` e `generationEnabled: false`; nenhuma consulta autenticada foi executada. Esse resultado é histórico. A verificação atual deve usar `npm run api:status` sem abrir, imprimir ou copiar `.env`.

Contratos consultados:

- [Quick start oficial](https://open.higgsfield.ai/quick-start): URL de produção, credencial completa e opção de integração REST.
- [Autenticação](https://docs.higgsfield.ai/docs/authentication): esquema `Authorization: Key`.
- [Status de request](https://docs.higgsfield.ai/docs/api-reference/requests/get-request-status): GET, UUID e estados.
- [Bibliotecas oficiais](https://docs.higgsfield.ai/docs/how-to/sdk): SDKs disponíveis caso sejam necessários posteriormente.

A especificação oficial é `CINEMA_9D_AI_STUDIO_ESPECIFICACAO_V1.md`; seu conteúdo original foi preservado. Credenciais, autenticação da conta e geração pela API não foram verificadas nesta preparação.
