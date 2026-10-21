# CINEMA 9D AI STUDIO — V1.0.2

Sistema local de produção audiovisual plano a plano, com versões, checkpoints, Human Gates e controle de custos. A especificação oficial está em `CINEMA_9D_AI_STUDIO_ESPECIFICACAO_V1.md`.

## Comece aqui

```bash
npm ci
npm start
```

Ou já informe nome e duração: `npm start -- --name "Meu Comercial" --duration 10`.
Na conversa com Codex/Claude neste repositório: **“Cinema 9D: iniciar Meu Comercial”**.

Veja o [guia rápido](docs/QUICK_START.md) e o [processo de produção](docs/PRODUCTION_PROCESS.md). Cada nova produção recebe checklists de preparação, QC e conciliação. Nenhum desses atalhos autoriza geração paga.

**Este repositório distribui o método e o sistema.** Pastas de produções em `projects/`, materiais de clientes e credenciais ficam locais e fora do Git.

## Atualização e operação diária

Veja [como atualizar em outra máquina](docs/UPDATING.md). Os novos diagnósticos são somente leitura:

```bash
npm run cinema -- overview PROJETO
npm run cinema -- cost-report PROJETO
npm run cinema -- preflight PROJETO SHOT_001
npm run cinema -- check-review PROJETO SHOT_001 --file qc/SHOT_001_review_v001.yaml
```

Consulte [custos, retomada e QC](docs/OPERATIONS.md). A atualização preserva estados existentes; não migra produções, não aprova gates e não habilita geração REST.

Codex, Claude ou uma operação manual podem assumir a função de Diretor Geral. Cada produção permite somente um Diretor e uma sessão de escrita por vez. Todos usam o mesmo estado persistente, os mesmos gates, locks, contratos e regras de custo.

O CLI executa o fluxo local e o FFmpeg. Ele não gera vídeo de IA sozinho nem herda automaticamente as ferramentas MCP do host. Higgsfield MCP continua sendo o provider real preparado para a V1.0.2. A Higgsfield API oferece somente configuração local e consulta de request existente; geração REST segue bloqueada até a V1.1.

## O que funciona

- wizard interativo e criação por YAML, incluindo `active_director`;
- modos Rápido, Social, Publicidade, Cinema / Premium e Personalizado;
- Human Gates Guiado, Semi-automático, Automático e Personalizado;
- estado persistente, snapshots, checkpoint, resume e troca segura de Diretor;
- pacotes para 13 agentes especializados;
- seleção de provider/modelo por características de cada shot;
- preparação por shot para referência visual, identidade, texto, voz, performance e lip sync;
- orçamento, cotação, aprovação, reserva, claim único e conciliação;
- takes versionados e processamento FFmpeg local;
- ponte tipada para Higgsfield MCP, sem credenciais no projeto;
- Higgsfield API somente leitura, com timeout, validação e sem retry;
- mocks e demo sintética sem chamada paga.

Limites: upscale de IA, relight e QC premium dependem de processamento externo; color local não substitui finishing profissional; as entregas V1 são MP4 H.264, EDL e JSON timeline. Nenhuma geração paga é usada nos testes.

## Requisitos e instalação

- Node.js 22 ou superior e npm;
- FFmpeg e FFprobe no `PATH`;
- Higgsfield MCP exposto ao runtime somente quando houver uma geração real aprovada.

```bash
cd cinema-9d
npm ci
npm run doctor
npm run typecheck
npm test
```

`doctor` verifica o ambiente local. Não autentica o Higgsfield, não testa créditos e não submete jobs.

Para a configuração REST somente leitura:

```bash
npm run api:setup
npm run api:status
```

`api:setup` preserva um `.env` existente e nunca preenche a chave. `api:status` é offline e sanitizado. Consulte [docs/API_ENVIRONMENT.md](docs/API_ENVIRONMENT.md). Nunca leia ou imprima `.env` para diagnosticar.

## Environment

Na primeira configuração, **somente se `.env` ainda não existir**:

```bash
cp .env.example .env
```

Depois configure `HF_API_KEY` localmente no `.env` da raiz. O exemplo versionado contém apenas `HF_API_KEY=`; nunca coloque valores reais nele. Se já houver `.env`, preserve-o: `npm run api:setup` é a alternativa que não sobrescreve arquivos existentes.

O MCP não precisa dessa chave e a geração REST continua desabilitada. Diretório de produções e FFmpeg usam os padrões do runtime; `CINEMA_PROJECTS_DIR`, `FFMPEG_PATH` e `FFPROBE_PATH` são overrides opcionais do ambiente local, não credenciais necessárias ao exemplo.

Antes de commit e de preparar uma publicação:

```bash
npm run security:check
npm run security:check -- --history
```

O primeiro comando verifica arquivos rastreados, novos não ignorados e o conteúdo do índice, inclusive mudanças staged diferentes do checkout. O segundo acrescenta o histórico alcançável por branches/tags locais. Não abre arquivos locais ignorados, não carrega `.env`, não usa rede e nunca imprime valores encontrados. Retorna código 1 quando encontra pendências e 2 quando não consegue concluir a inspeção.

São verificações por padrões, sem garantia de detectar todo formato de segredo. Os testes também são inspecionados; apenas placeholders explicitamente falsos são aceitos. Não há hook instalado nem proteção automática contra um push feito sem executar os comandos. Veja [a revisão para publicação](docs/PUBLICATION_SECURITY.md), incluindo a pendência de caminhos pessoais no histórico anterior.

## Criar uma produção

```bash
npm run cinema -- new
```

O wizard pergunta o Diretor ativo, o modo de Human Gates e o briefing. Também é possível usar:

```bash
npm run cinema -- new --from examples/new-project.yaml
```

`active_director` aceita:

```yaml
active_director: codex # ou claude, manual
```

O comando cria o projeto, abre a sessão exclusiva para o Diretor configurado e retorna `{ director, session }`. Guarde o UUID apenas na sessão operacional. O exemplo vem com `allowPaid: false` e orçamento zero; criar a produção não gera mídia nem cria um job pago.

## Operar como Diretor Geral

Para abrir uma produção existente como Codex:

```bash
npm run cinema -- director-open Campanha_Futuro_30s --director codex
export CINEMA_DIRECTOR=codex
export CINEMA_DIRECTOR_SESSION=UUID_RETORNADO
npm run cinema -- resume Campanha_Futuro_30s
```

Para abrir como Claude, use `--director claude` e exporte `CINEMA_DIRECTOR=claude`. Para operação humana, use `manual`. Em vez das variáveis, cada comando de escrita/resume aceita `--director HOST --session UUID`.

Somente o proprietário da sessão pode:

- executar `resume`;
- escrever estado e registrar conclusões;
- aprovar o fluxo técnico;
- coordenar subagentes;
- executar `claim-dispatch` e controlar dispatch.

`status` e `checkpoint` são somente leitura e não exigem token:

```bash
npm run cinema -- status Campanha_Futuro_30s
npm run cinema -- checkpoint Campanha_Futuro_30s
```

O núcleo recusa dois hosts e também duas sessões do mesmo host. Não há roubo forçado nem expiração automática.

## Trocar Codex → Claude com segurança

O Diretor atual termina sua operação e fecha a sessão:

```bash
npm run cinema -- director-close Campanha_Futuro_30s \
  --director codex --session UUID_CODEX
```

O próximo host abre outra sessão e retoma o mesmo snapshot:

```bash
npm run cinema -- director-open Campanha_Futuro_30s --director claude
export CINEMA_DIRECTOR=claude
export CINEMA_DIRECTOR_SESSION=UUID_CLAUDE
npm run cinema -- resume Campanha_Futuro_30s
```

Para Claude → Codex, inverta os nomes. Não edite `active_director`, `.state/HEAD` ou o lock manualmente. Uma sessão abandonada exige recuperação deliberada após confirmar que o processo antigo terminou.

## Tarefas, especialistas e revisões

Quando `resume` retorna `status: "task"`, o Diretor lê o pacote em `projects/PROJETO/tasks/` e o papel em `agents/`, delega ou executa a tarefa, verifica o artefato e registra o executor real:

```bash
npm run cinema -- complete Campanha_Futuro_30s concept \
  --file ./conceito-v1.md --executor codex
npm run cinema -- resume Campanha_Futuro_30s
```

Codex e Claude podem atuar como reviewer, specialist, Segundo Diretor ou crítico criativo quando não possuem a sessão. Eles produzem arquivos, sem escrever estado, aprovar Human Gates ou despachar ferramentas pagas. A configuração atual `reviewer: { host, mode, stages }` aceita qualquer host; o campo legado `claude` permanece compatível e não escolhe o Diretor Geral. Se uma troca tornar o reviewer igual ao Diretor, o núcleo seleciona a contraparte (`claude` para Codex/manual; `codex` para Claude) para evitar autorrevisão.

Uma revisão externa real pode ser registrada pelo Diretor:

```bash
npm run cinema -- complete-review Campanha_Futuro_30s concept \
  --file ./review.md --executor claude
```

Não existe comunicação autônoma ou paga Codex↔Claude. tmux é somente apoio operacional.

## Human Gates

| Modo            | Gates efetivos                                                                                           |
| --------------- | -------------------------------------------------------------------------------------------------------- |
| Guiado          | briefing, conceito, roteiro, decupagem, storyboard, personagens, voz, geração, rough cut, color e master |
| Semi-automático | conceito, storyboard, rough cut e master                                                                 |
| Automático      | nenhum gate criativo                                                                                     |
| Personalizado   | seleção informada no wizard                                                                              |

O Diretor apresenta a versão ao usuário antes de registrar:

```bash
npm run cinema -- approve Campanha_Futuro_30s concept \
  --by "Nome do responsável" --reason "Conceito aprovado para produção"
```

Revisões criam nova versão e invalidam dependências afetadas. O modo Automático nunca autoriza gasto.

## Estado e mídia

Cada produção possui projeções legíveis e estado autoritativo:

- `.state/HEAD` aponta para a revisão JSON atual;
- `.state/revisions/` preserva snapshots;
- `project.yaml`, `status.md` e `selected.json` são projeções;
- importações recebem o próximo `vNNN`, sem sobrescrever takes.

Um vídeo local pode ser importado durante `generation`:

```bash
npm run cinema -- take Campanha_Futuro_30s SHOT_001 \
  --file ./take.mov --select --reason "Melhor continuidade"
```

O FFmpeg local oferece `media probe`, `cut`, `proxy` e `transcode`; caminhos podem ser relativos ou informados por `--root`/`CINEMA_PROJECTS_DIR`. Nenhum projeto novo depende de username ou diretório fixo.

## Preparação e rota por shot

Projetos com pessoa, referência visual ou fala podem configurar gates adicionais:

```yaml
preparation:
  gates: [identity, text, voice, performance, lip_sync]
  require_identity_approval: true
  speech_order: voice_first
```

Registre perfis versionados sem ativar provider:

```bash
npm run cinema -- register-person PROJETO --file ./person.yaml --executor continuity-specialist
npm run cinema -- register-voice-profile PROJETO --file ./voice-profile.yaml --executor voice-specialist
```

O Diretor registra e aprova cada evidência exigida:

```bash
npm run cinema -- complete-preparation PROJETO SHOT_001 text \
  --file ./texto-aprovado.txt --executor screenwriter
npm run cinema -- approve-preparation PROJETO SHOT_001 text \
  --by "Nome do responsável" --reason "Texto e timing aprovados"
```

Em shot falado, o arquivo de texto deve ser exatamente igual a `shot.dialogue` e precisa ser aprovado antes de voz/performance ou take final. O padrão é texto → voz → performance → lip sync. Identidade real, referência visual e demais passos configurados também bloqueiam a geração até conclusão/aprovação.

Antes de cotar, explique a decisão local do roteador:

```bash
npm run cinema -- explain-route PROJETO SHOT_001
```

Esse comando é somente leitura: não consulta preço/créditos e não chama provider. Veja [preparação por shot](docs/PER_SHOT_PREPARATION.md).

## Custos e Higgsfield MCP

Cada efeito pago segue cotação → aprovação individual → reserva → claim persistente → exatamente uma chamada → registro → conciliação. Timeout vira estado desconhecido e nunca causa retry automático.

```bash
npm run cinema -- costs Campanha_Futuro_30s
npm run cinema -- quote Campanha_Futuro_30s SHOT_001 \
  --file ./params.json --amount 5.00 --credits 10 --currency BRL
npm run cinema -- approve-payment Campanha_Futuro_30s ACTION_ID \
  --by "Nome do responsável" --reason "Uma geração aprovada"
npm run cinema -- dispatch-packet Campanha_Futuro_30s ACTION_ID
npm run cinema -- claim-dispatch Campanha_Futuro_30s ACTION_ID
```

Esses comandos de escrita usam a identidade da sessão ativa. O claim deve acabar de concluir com sucesso antes da única chamada MCP. Veja [docs/HIGGSFIELD_MCP.md](docs/HIGGSFIELD_MCP.md).

O escopo fechado de produção falada em créditos, com um vídeo-base e sync condicional sem conversão monetária, está em [docs/PRODUCTION_CREDITS.md](docs/PRODUCTION_CREDITS.md).

### Clonagem de voz na pré-produção

`voice_clone` possui um ledger estrito separado, medido somente em créditos. Ele não habilita geração paga de vídeo, não muda `allowPaid` e não converte créditos em moeda. O escopo atual permite uma tentativa no Higgsfield web, com teto de 40 créditos, após conceito concluído/aprovado e durante a etapa `script`.

O fluxo local é `preproduction-authorize` → `preproduction-quote` → `approve-payment-preproduction` → `preproduction-reserve` → `preproduction-claim` → `preproduction-submitted` → `preproduction-reconcile`. O claim persiste `unknown` antes do único clique externo e nunca autoriza retry automático. Veja [o contrato de voice_clone](docs/PREPRODUCTION_VOICE_CLONE.md).

O preview TTS usa um ledger separado de `voice_clone`, com teto de `600` millicredits (0,6 crédito) e uma tentativa. O claim também persiste `unknown` antes do único clique; a conciliação aceita job ID quando disponível ou evidência observada mais o áudio local, sem ID fabricado. Veja [o contrato de voice_preview](docs/PREPRODUCTION_VOICE_PREVIEW.md).

## Primeiro teste real de 6–8 segundos

O comando exato para iniciar o wizard de uma produção de 8 segundos com Codex como Diretor é:

```bash
npm run cinema -- new --director codex --duration 8
```

Esse comando apenas coleta o briefing, cria o projeto e abre a sessão; não chama o provider. O wizard coleta orçamento e permissões. A geração ainda depende de briefing/artefatos, preparação/gates, catálogo/preço atual, aprovação individual, reserva e `claim-dispatch`. `examples/first-test-mcp-8s.yaml` e `examples/first-test-shotlist.json` formam uma alternativa segura de planejamento para pessoa ficcional sem fala, com orçamento zero e chamadas pagas desabilitadas até edição deliberada antes da criação.

Para preparar identidade real e diálogo sem habilitar provider, use `examples/real-person-dialogue-test.yaml` com `examples/real-person-dialogue-shotlist.json`.

Veja o [relatório de hardening V1.0.1](docs/HARDENING_V1_0_1.md) para os contratos, pré-requisitos, resultados de testes e roteiro até rough cut, auto color e master. Dependências e build são locais e ignorados pelo Git; se estiverem ausentes, execute `npm ci` antes de usar os comandos novamente.

## Providers e roadmap

| Versão    | Integração                                     |
| --------- | ---------------------------------------------- |
| V1/V1.0.1 | Higgsfield MCP, FFmpeg e Diretor host agnostic |
| V1.1      | geração Higgsfield API integrada ao ledger     |
| V1.2      | ElevenLabs                                     |
| V1.3      | Veo e Runway                                   |
| V1.4      | Luma e outros providers                        |

Higgsfield API continua com `PAID_API_DISABLED`; ElevenLabs, Veo, Runway e Luma retornam `NOT_CONFIGURED`. O AI Video Supervisor permanece pronto para escolher provider/modelo por shot, sem fallback pago oculto.

## Demo, higiene e ZIP

```bash
npm run demo
```

A demo usa mídia sintética local e não prova qualidade de IA. `.env`, `node_modules/`, `dist/`, produções, temporários, `.DS_Store`, `__MACOSX/` e archives ficam fora do Git.

Pacotes de tarefas das demos antigas podem ser normalizados sem reescrever snapshots, artefatos ou mídia:

```bash
node scripts/portable-demos.mjs
```

O migrador aceita somente `projects/DEMO_LOCAL_*` marcados como demo, com `allowPaid: false` e ledger vazio. Ele troca apenas metadados dos pacotes em `tasks/`, usa `projectDirectory: ".."` relativo ao próprio pacote e é idempotente.

Para gerar um ZIP somente dos arquivos rastreados, a partir de um commit limpo:

```bash
git archive --format=zip --prefix=cinema-9d/ -o cinema-9d-source.zip HEAD
```

Não faça deploy, push, publicação, compra de créditos ou alteração de credenciais como parte dessa preparação.

## Blender local e MCP oficial

Provider local de VFX e integração oficial Blender Lab para Codex/Claude. Veja
[instalação e diagnóstico MCP](docs/BLENDER_MCP.md) e
[provider de VFX](docs/BLENDER_LOCAL.md).

```bash
npm run blender:status
npm run blender:mcp:serve
# em outro terminal:
npm run blender:mcp:check
```

Somente o Diretor ativo escreve na produção. Blender não utiliza créditos de IA.
