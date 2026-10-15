# Relatório V1 / atualização V1.0.1 — CINEMA 9D AI STUDIO

Data-base: 6 de outubro de 2026.

Fonte oficial: `CINEMA_9D_AI_STUDIO_ESPECIFICACAO_V1.md`. O arquivo foi renomeado sem alterar seu conteúdo. As regras host agnostic aprovadas depois da especificação estão registradas nesta atualização, em `README.md`, `AGENTS.md`, `CLAUDE.md` e `docs/ARCHITECTURE.md`.

## 1. Resultado preservado da V1

A V1 implementou um CLI TypeScript/Node local com estado persistente, 13 papéis especializados, Human Gates, ledger, takes versionados, checkpoint/resume, roteamento por shot e processamento FFmpeg. Higgsfield MCP foi preparado como provider real; nenhum job pago foi submetido.

Estado autoritativo: `.state/HEAD` + `.state/revisions/`. `project.yaml`, `status.md` e `selected.json` são projeções. O fluxo pago permanece cotação → aprovação → reserva → claim → uma chamada → registro → conciliação. Timeout mantém reserva e não autoriza retry.

A verificação histórica da entrega V1 registrou 32/32 testes, typecheck, build, format check e doctor aprovados, além de demo sintética com três masters e custo zero. Esses números descrevem a V1 original; a evidência atual da V1.0.1 deve vir da execução dos comandos no checkout atual.

## 2. Mudanças da V1.0.1

### Nome oficial

A especificação passou a se chamar `CINEMA_9D_AI_STUDIO_ESPECIFICACAO_V1.md`. Referências ao nome anterior foram removidas do projeto sem reescrever a especificação.

### Diretor Geral host agnostic

Cada produção registra:

```yaml
active_director: codex # codex | claude | manual
```

Codex e Claude podem operar a mesma pasta e o mesmo estado em momentos diferentes. Somente o proprietário da sessão ativa pode escrever estado, registrar conclusão, aprovar fluxo técnico, coordenar subagentes, executar `resume` e controlar dispatch. O outro host pode revisar, executar uma especialidade, agir como Segundo Diretor ou crítico criativo sem escrita concorrente.

`reviewer: { host, mode, stages }` define revisão opcional por qualquer host. O campo legado `claude` continua compatível. Nenhum deles escolhe o Diretor.

### Lock e transferência

`director-open` vincula o projeto a `{ director, session }`. Escritas e `resume` exigem essa identidade por flags ou por `CINEMA_DIRECTOR`/`CINEMA_DIRECTOR_SESSION`. `status` e `checkpoint` permanecem somente leitura.

Uma sessão bloqueia outro host e uma segunda sessão do mesmo host. Não existe roubo forçado nem TTL. A troca segura é fechar a sessão atual, abrir outra com o próximo host e executar `resume`. O snapshot persistido permanece a fonte de verdade.

### Portabilidade e higiene

Documentação e exemplos usam caminhos relativos ou definidos em runtime. Novas produções não dependem de username ou diretório fixo. `.gitignore` exclui `.env`, dependências, build, produções, temporários, metadados macOS e archives.

O ZIP recomendado usa somente arquivos rastreados:

```bash
git archive --format=zip --prefix=cinema-9d/ -o cinema-9d-source.zip HEAD
```

## 3. Arquitetura operacional

```text
Codex | Claude | manual
          │
          ▼
 director-open → sessão exclusiva → comandos de domínio
          │                            │
          ├── especialistas/revisores ┤
          ▼                            ▼
 .state/HEAD + revisions        gates + ledger + dispatch
          │
          ▼
 director-close → próximo host pode assumir e executar resume
```

O CLI não cria sessões tmux nem chama modelos. tmux é apoio operacional. Pacotes de tarefas e artefatos versionados permitem passagem entre hosts sem comunicação paga/autônoma Codex↔Claude.

## 4. Higgsfield e router

Higgsfield MCP continua sendo o provider real da V1/V1.0.1. O AI Video Supervisor seleciona provider/modelo por shot; a troca do Diretor não muda rota ou parâmetros persistidos.

A preparação Higgsfield API foi preservada:

- `HF_API_KEY` apenas em `.env` local;
- `api:setup` preserva arquivo existente;
- `api:status` offline e sanitizado;
- `api:check` consulta somente request existente;
- HTTPS fixo, timeout, validação e ausência de retry;
- secrets ausentes de status/logs;
- `submitVideo()` bloqueado com `PAID_API_DISABLED`.

ElevenLabs, Veo, Runway e Luma continuam desabilitados. Não existe fallback pago oculto.

## 5. Responsabilidades por host

### Codex assume

```bash
npm run cinema -- director-open PROJETO --director codex
export CINEMA_DIRECTOR=codex
export CINEMA_DIRECTOR_SESSION=UUID_RETORNADO
npm run cinema -- resume PROJETO
```

### Claude assume

```bash
npm run cinema -- director-open PROJETO --director claude
export CINEMA_DIRECTOR=claude
export CINEMA_DIRECTOR_SESSION=UUID_RETORNADO
npm run cinema -- resume PROJETO
```

### Encerrar e transferir

```bash
npm run cinema -- director-close PROJETO --director HOST_ATUAL --session UUID_ATUAL
npm run cinema -- director-open PROJETO --director PROXIMO_HOST
```

## 6. Human Gates e custos

Guiado mantém 11 gates; Semi-automático mantém conceito, storyboard, rough cut e master; Automático remove gates criativos; Personalizado usa seleção individual. A troca de host não cria ou invalida aprovação por si só. Revisões e alterações de artefato seguem fingerprint e invalidação das dependências.

Ação paga continua exigindo aprovação própria mesmo em modo Automático. Somente o Diretor ativo pode reivindicar dispatch; subagentes/revisores nunca chamam serviço pago por conta própria.

## 7. O que permanece para V1.1

- integrar endpoints e schemas Higgsfield REST ao ledger;
- cotar, aprovar, reservar e criar claim para cada request REST;
- persistir request ID, submissão, resultado e custo real;
- conciliar timeout/estado desconhecido sem retry;
- ativar geração API somente depois dos testes e da aprovação correspondente.

## 8. Primeiro teste real curto via Higgsfield MCP

Iniciar o wizard da produção de 8 segundos com Codex como Diretor:

```bash
npm run cinema -- new --director codex --duration 8
```

O comando coleta orçamento/permissões, cria a produção e abre sua sessão; não gera vídeo. A primeira chamada real requer os artefatos/gates aplicáveis, catálogo e preço revalidados, aprovação individual, reserva e `claim-dispatch` bem-sucedido na mesma sessão do Diretor. `examples/first-test-mcp-8s.yaml` permanece uma alternativa de planejamento com orçamento zero e `allowPaid: false`.

## 9. Limitações preservadas

- geração paga MCP segue não testada por escolha de escopo;
- demo e mocks não demonstram qualidade do provider;
- não há síntese vocal, lip sync ou performance capture local automática;
- color é básico e EDL não promete round trip completo de NLE;
- não houve deploy, push, publicação, compra de créditos ou alteração de credenciais.

## 10. Hardening de preparação e portabilidade

A camada de preparação por shot adiciona perfis locais de pessoa/voz, contratos de performance/lip sync e gates `visual_reference`, `identity`, `text`, `voice`, `performance` e `lip_sync`. Texto falado precisa coincidir exatamente com `shot.dialogue` e receber aprovação antes de voz/performance ou take final. `explain-route` torna a escolha local de modelo auditável, sem rede nem efeito externo.

O migrador `scripts/portable-demos.mjs` foi executado sobre duas produções `DEMO_LOCAL_*`: 22 pacotes foram normalizados para `projectDirectory: ".."`, `projectDirectoryBase: "packet-directory"`, `packetVersion: 2` e Diretor obtido do snapshot (fallback `codex`). A segunda execução alterou zero arquivos. O script escreve somente JSONs em `tasks/`; mídia, artefatos e snapshots não são reescritos.

A verificação final em 7 de outubro de 2026 passou: **81/81 testes**, `typecheck`, `build`, `format:check`, `doctor` e `api:status`. FFmpeg/FFprobe foram encontrados; a API informa credencial presente, autenticação não verificada e geração desabilitada. Templates/fixtures foram validados contra os schemas e o migrador confirmou idempotência. Consulte [o relatório de hardening e roteiro dos testes reais](HARDENING_V1_0_1.md). Dependências e build são removidos após essa validação para entregar o projeto sem artefatos gerados; use `npm ci` antes de executar novamente.

## 11. Verificação histórica da V1.0.1 inicial

Em 6 de outubro de 2026, neste checkout:

| Comando | Resultado |
|---|---|
| `npm test` | 58/58 passaram; mocks de provider e mídia sintética local |
| `npm run typecheck` | passou |
| `npm run build` | passou |
| `npm run format:check` | passou |
| `npm run doctor` | passou; Node v24.21.0, FFmpeg e FFprobe encontrados |
| `npm run api:status` | credencial presente, autenticação não verificada, geração desabilitada |

Os 15 testes adicionados cobrem os três hosts, exclusividade, sessões incorretas, concorrência de abertura, transferência nas duas direções, preservação do estado, snapshots legados, locks estrangeiros, custos pendentes, execução da CLI em processos separados, ausência de secrets no status, mudança de pasta, fingerprint legado, despacho nativo autorizado e alternância de revisores. A suíte existente conserva verificações de API bloqueada, timeout, ausência de retry, gates, ledger, takes, router e FFmpeg.

A revisão independente de arquitetura identificou ajustes no contexto de diretório e na autorização de despacho nativo. Ambos foram corrigidos e receberam cobertura. Nenhuma chamada paga ou geração real foi executada; `api:check` não foi chamado nesta atualização. O conteúdo da especificação foi comparado byte a byte com o commit anterior e permaneceu idêntico.

### Compatibilidade e limites

- Snapshots V1 sem sessão são lidos como legado sem proprietário; abra uma sessão antes da primeira escrita. Não é necessário editar snapshots antigos.
- `director-close` recusa ações `reserved`, `submitted` ou `unknown`; concilie ou cancele pelo fluxo permitido antes de transferir.
- Na entrega inicial de 6/10, duas demos mantinham caminhos absolutos em pacotes históricos. No hardening de 7/10, somente os metadados desses 22 pacotes foram normalizados, conforme autorização; snapshots e mídia foram preservados.
- `dispatchNative(runtime, packetPath, { store, project, model? })` exige uma Store com a identidade ativa. Resolve caminhos apenas no contexto enviado ao runtime. Subagentes aguardados após uma troca podem entregar artefatos, mas somente a nova sessão ativa pode registrá-los.
- A identidade de sessão é um controle operacional entre hosts cooperativos na mesma conta local, não uma barreira contra edição maliciosa dos arquivos. Guarde o UUID para retomar/encerrar; não há tomada automática de uma sessão abandonada.
- O contrato Claude foi testado com estados/CLI e runtime simulado. Não foi iniciada uma sessão externa Claude nem validado seu transporte MCP real.

### Arquivos da atualização

- Raiz: `.gitignore`, `AGENTS.md`, `CLAUDE.md`, `README.md`, especificação oficial renomeada, `package.json`, `package-lock.json`.
- Documentos: `docs/ARCHITECTURE.md`, `docs/ENVIRONMENT.md`, `docs/API_ENVIRONMENT.md`, `docs/HIGGSFIELD_MCP.md`, `docs/V1_REPORT.md`, `agents/00-director-general.md`, `knowledge/models.md`, `src/providers/README.md`.
- Configuração de produção: `templates/project.yaml`, `examples/new-project.yaml`, `examples/first-test-mcp-8s.yaml` (novo).
- Execução: `src/cli.ts`, `src/wizard.ts`, `src/demo.ts`, `src/agents/runtime.ts`, `src/orchestrator/director.ts`.
- Núcleo: `src/core/schema.ts`, `src/core/storage.ts`, `src/core/validation.ts`, `src/core/policy.ts`, `src/core/reviews.ts`, `src/core/workflow.ts`, `src/core/costs.ts` (texto da instrução de dispatch).
- Testes: `tests/core.test.ts`, `tests/bridge.test.ts`, `tests/e2e.test.ts`, `tests/director-session.test.ts` (novo), `tests/host-portability.test.ts` (novo).
