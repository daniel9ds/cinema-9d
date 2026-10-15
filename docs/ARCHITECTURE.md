# Arquitetura V1.0.1 — CINEMA 9D AI STUDIO

## Escopo

Sistema local com CLI TypeScript, estado persistente por produção, especialistas definidos em Markdown, providers desacoplados e processamento FFmpeg. A emenda V1.0.1 torna o host do Diretor Geral configurável e preserva os contratos técnicos da V1. A especificação oficial permanece, sem alteração de conteúdo, em `CINEMA_9D_AI_STUDIO_ESPECIFICACAO_V1.md`; este documento registra a evolução aprovada.

## Componentes

| Componente | Responsabilidade |
|---|---|
| CLI / wizard | Coletar briefing e políticas, escolher Diretor, criar, consultar e retomar |
| Diretor Geral ativo | Validar dependências, controlar estado/dispatch e respeitar gates/custos |
| Sessão e lock | Garantir um único escritor por produção |
| Persistência | Guardar snapshots autoritativos, checkpoints e decisões compartilhadas |
| Especialistas | Produzir artefatos e avaliações com entradas/saídas explícitas |
| Ponte de runtime | Trocar pacotes de tarefas entre armazenamento local e qualquer host compatível |
| Providers | Separar roteamento, preparo, despacho e acompanhamento de operações |
| Media | Cortes, concatenação, proxies, áudio, color básico, rough cut e master |

## Host e Diretor Geral

`active_director` aceita `codex`, `claude` ou `manual`. A escolha identifica quem pode adquirir a sessão exclusiva da produção; ela não muda Human Gates, orçamento, providers nem contratos de artefato.

Codex e Claude podem abrir e continuar o mesmo projeto em momentos diferentes. O host que possui `{ director, session }` é o único autorizado a executar `resume`, escrever estado, registrar conclusão, aprovar fluxo técnico, coordenar subagentes e controlar dispatch. O outro pode atuar como reviewer, specialist, Segundo Diretor ou crítico criativo sem escrever estado. `manual` aplica a mesma exclusividade a uma operação conduzida diretamente por uma pessoa.

`reviewer: { host, mode, stages }` descreve a revisão opcional e permite escolher o host oposto. Se a troca deixar reviewer e Diretor iguais, o núcleo seleciona a contraparte (`claude` para Codex/manual; `codex` para Claude) para evitar autorrevisão. O campo legado `claude` continua compatível. Ambos são independentes de `active_director`.

Não existe comunicação autônoma ou paga entre Codex e Claude. O estado persistente e os pacotes versionados são a interface de passagem entre hosts. O CLI não herda ferramentas MCP ou subagentes do runtime. tmux apenas mantém processos e logs visíveis; ele não define o Diretor nem concede acesso de escrita.

## Sessão exclusiva e troca segura

Uma produção nova abre uma sessão para o Diretor configurado. Em projetos existentes, `director-open PROJETO --director HOST` cria um UUID de sessão quando não há proprietário ativo. Todos os comandos de escrita e `resume` exigem a mesma identidade por flags ou por `CINEMA_DIRECTOR` e `CINEMA_DIRECTOR_SESSION`. `status` e `checkpoint` permanecem somente leitura.

O lock recusa:

- Codex e Claude simultâneos;
- duas sessões do mesmo host;
- identidade ou UUID diferente do proprietário;
- troca de `active_director` enquanto a sessão anterior está aberta.

Não há roubo forçado nem TTL. A troca segura é: salvar estado → `director-close` com a identidade atual → `director-open` pelo próximo host → `resume`. O novo Diretor lê exatamente o snapshot selecionado por `.state/HEAD`. Recuperação de lock órfão é ação humana explícita após confirmar que o processo anterior terminou. Ela exige a mesma identidade de sessão e hostname local; um mutex de recuperação evita remoções concorrentes. Sessões com custos `reserved`, `submitted` ou `unknown` não podem ser encerradas antes da conciliação.

## Pipeline e Human Gates

A cadeia inclui briefing, conceito, roteiro, decupagem, fotografia, storyboard/referências, personagens, voz/performance, escolha de modelo, geração, QC, rough cut, som, color, upscale opcional e master.

Modos de produção: `rapid`, `social`, `advertising`, `cinema` e `custom`. Modos de aprovação: `guided`, `semi`, `automatic` e `custom`. A troca de Diretor não modifica gates nem cria aprovações. Aprovação referencia a versão avaliada; alterações exigem nova versão e revisão das dependências. Um especialista não concede aprovação humana.

Além dos gates de etapa, cada shot pode exigir `visual_reference`, `identity`, `text`, `voice`, `performance` e `lip_sync`. Os artefatos recebem fingerprint próprio e dependências explícitas. Shot falado exige `text` exatamente igual a `shot.dialogue` e aprovado antes de voz/performance ou take final. Alterar perfil, referência ou preparação invalida aprovações e takes dependentes. Perfis usam IDs locais (`PERSON_###`, `VOICE_PROFILE_###`) e caminhos POSIX relativos à produção; identificadores futuros de provider permanecem separados.

## Estado, versões e retomada

Snapshots JSON em `.state/revisions/`, selecionados pelo ponteiro atômico `.state/HEAD`, são a fonte de verdade compartilhada. `project.yaml`, `status.md` e `selected.json` são projeções recuperáveis. Mudanças de estado passam por lock e gravação atômica. Importação/renderização criam novas versões, sem substituir material importante.

`resume` valida sessão, estado, artefatos, Human Gates e orçamento antes de informar ou executar o próximo trabalho permitido. Arquivos de status editados manualmente não avançam o pipeline.

## Custos e efeitos externos

O orçamento usa uma moeda e valores inteiros em unidades mínimas. Uma cotação identifica ação, modelo, shot, entradas, parâmetros e limite. Aprovação paga é independente de Human Gates e do host ativo.

Sem preço confiável, autorização explícita ou disponibilidade, o despacho fica bloqueado. Reserva precede o claim; `claim-dispatch` só é válido para a sessão ativa e antecede exatamente uma chamada. Timeout ou resposta incerta mantém a reserva, marca estado desconhecido e exige conciliação, sem retry automático. Nenhum teste exige chamada paga.

## Providers

Higgsfield MCP continua sendo o provider real da V1/V1.0.1. O AI Video Supervisor escolhe provider/modelo por shot usando `config/models.yaml`; a troca de Diretor não altera esse roteamento. `explain-route` expõe features normalizadas, candidatos, score, fallback e preparações pendentes em modo somente leitura. Essa explicação não consulta rede nem substitui catálogo/cotação. Descoberta de ferramentas comprova exposição, não créditos, preço, acesso ou qualidade.

Higgsfield API oferece somente preparação local, diagnóstico sanitizado e consulta de request existente. Geração REST retorna `PAID_API_DISABLED` até a V1.1 integrar cotação, aprovação, reserva, claim, submissão e conciliação ao ledger. ElevenLabs, Veo, Runway e Luma permanecem desabilitados e desacoplados. Não há fallback de rede oculto.

## FFmpeg, segurança e portabilidade

FFmpeg é executado localmente a partir do `PATH`, com argumentos estruturados e proteção contra sobrescrita. Mídia externa é importada sem alterar originais. Saídas versionadas ficam dentro da produção. Mídia sintética demonstra o pipeline local, não a qualidade de um gerador de IA.

O runtime deriva caminhos da raiz do checkout ou de `--root`/`CINEMA_PROJECTS_DIR`. Documentação, fixtures e novos projetos não dependem de username, diretório de instalação ou prefixo específico de pacote. Escritas ficam restritas à produção; IDs/caminhos e symlinks são validados; secrets não entram em logs.

## Distribuição limpa

`.env`, `node_modules/`, `dist/`, produções, temporários, metadados macOS e archives não pertencem ao pacote fonte. Para gerar um ZIP rastreado e reproduzível a partir de um commit limpo:

```bash
git archive --format=zip --prefix=cinema-9d/ -o cinema-9d-source.zip HEAD
```

O comando usa apenas arquivos versionados. Não inspecione nem copie `.env` para validar o archive.

### Contrato do dispatcher nativo

`dispatchNative(runtime, packetPath, { store, project, model? })` valida a sessão da Store e a tarefa pendente dentro do lock antes de chamar `spawn`. O modelo é escolhido pelo host; não há modelo GPT imposto a Claude. O pacote persistido usa caminhos relativos. `runtimeContext` informa os caminhos atuais resolvidos apenas na mensagem enviada ao subagente. `wait` ocorre fora do lock; o registro do resultado exige a sessão ativa naquele momento.
