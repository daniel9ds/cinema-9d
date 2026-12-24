# Preparação por shot: identidade, voz, performance e lip sync

A V1.0.1 permite exigir preparação versionada antes de gerar um shot. O fluxo não chama providers: ele registra perfis e artefatos, calcula dependências e aplica Human Gates específicos. A geração Higgsfield continua separada e sujeita a cotação, aprovação de custo, reserva e claim.

## Configuração do projeto

```yaml
preparation:
  gates: [identity, text, voice, performance, lip_sync]
  require_identity_approval: true
  speech_order: voice_first
```

Etapas disponíveis: `visual_reference`, `identity`, `text`, `voice`, `performance` e `lip_sync`.

- `visual_reference` bloqueia a geração até a referência do shot ser registrada e aprovada.
- `identity` registra a identidade e continuidade da pessoa vinculada ao shot.
- `text` congela as palavras e o timing da fala. Todo shot com diálogo exige texto aprovado antes da preparação de voz ou do take final.
- `voice` registra voz/referência autorizada e sua direção.
- `performance` descreve interpretação vocal, facial, corporal e eventual capture.
- `lip_sync` registra o resultado de sincronismo e sua avaliação.

`speech_order: voice_first` é o padrão recomendado: texto → voz → performance → lip sync → take final. `video_first` só pode ser selecionado com `video_first_reason` explícito; o texto continua aprovado antes de qualquer produção de fala.

## Caminhos portáveis

Perfis e contratos usam caminhos POSIX relativos à raiz da produção, por exemplo `voice/PERSON_001/reference_v001.wav`. Caminhos absolutos, URLs, barras invertidas, componentes vazios, `.` e `..` são recusados. Copie uma referência autorizada para a produção como nova versão; não aponte para um arquivo pessoal fora do projeto.

## 1. Registrar a pessoa

Copie `templates/person.yaml`, preencha a continuidade e informe somente referências autorizadas que já estejam dentro da produção:

```bash
npm run cinema -- register-person PROJETO --file ./person.yaml \
  --executor continuity-specialist
```

O perfil usa `PERSON_001`, declara se é pessoa real e registra referências de identidade, voz, figurino e performance. Para pessoa real, `require_identity_approval: true` mantém o shot bloqueado até aprovação específica.

## 2. Registrar o perfil de voz

Copie `templates/voice-profile.yaml` e vincule o mesmo `person_id`:

```bash
npm run cinema -- register-voice-profile PROJETO --file ./voice-profile.yaml \
  --executor voice-specialist
```

O status pode ser `draft`, `reference_only`, `pending`, `ready`, `disabled` ou `failed`. `ready` exige ao menos uma referência válida. `provider` é um identificador descritivo; `provider_voice_id` opcional mapeia o ID local para um futuro ID externo. Registrá-los não ativa ElevenLabs, Higgsfield API ou outro serviço. Referências de voz real exigem autorização própria.

## 3. Completar e aprovar cada preparação

O Diretor ativo registra o artefato produzido para o shot:

```bash
npm run cinema -- complete-preparation PROJETO SHOT_001 identity \
  --file ./identity-review.md --executor continuity-specialist
npm run cinema -- approve-preparation PROJETO SHOT_001 identity \
  --by "Nome do responsável" --reason "Identidade e referências aprovadas"
```

Repita para as etapas exigidas, respeitando dependências:

```bash
npm run cinema -- complete-preparation PROJETO SHOT_001 text \
  --file ./texto-aprovado.txt --executor screenwriter
npm run cinema -- approve-preparation PROJETO SHOT_001 text \
  --by "Nome do responsável" --reason "Texto e timing aprovados"

npm run cinema -- complete-preparation PROJETO SHOT_001 voice \
  --file ./voice.yaml --executor voice-specialist
npm run cinema -- approve-preparation PROJETO SHOT_001 voice \
  --by "Nome do responsável" --reason "Voz e interpretação aprovadas"

npm run cinema -- complete-preparation PROJETO SHOT_001 performance \
  --file ./performance.yaml --executor performance-specialist
npm run cinema -- approve-preparation PROJETO SHOT_001 performance \
  --by "Nome do responsável" --reason "Atuação aprovada"

npm run cinema -- complete-preparation PROJETO SHOT_001 lip_sync \
  --file ./lipsync.yaml --executor lip-sync-specialist
npm run cinema -- approve-preparation PROJETO SHOT_001 lip_sync \
  --by "Nome do responsável" --reason "Sincronismo aprovado"
```

O arquivo de `text` deve conter exatamente `shot.dialogue`, sem palavras extras. `identity` usa revisão Markdown; `visual_reference`, uma imagem; `voice`, o contrato de `templates/voice.yaml`; `performance`, o contrato de `templates/performance.yaml`; e `lip_sync`, request e result conforme `templates/lipsync.yaml`. No lip sync, áudio e vídeo de entrada devem ser exatamente as dependências registradas em `voice` e `performance`; o vídeo resultante precisa existir e o QC técnico deve marcá-lo `usable`. Essa classificação não substitui `approve-preparation`. Todo caminho de mídia embutido continua relativo à produção.

Esses comandos exigem a identidade da sessão do Diretor por flags ou pelas variáveis `CINEMA_DIRECTOR` e `CINEMA_DIRECTOR_SESSION`. Especialistas criam os arquivos; somente o Diretor registra conclusão e aprovação.

Alterar uma pessoa, voz, texto, referência, performance ou resultado de lip sync muda o fingerprint de preparação, invalida aprovações dependentes e impede que um take antigo seja tratado como compatível.

## 4. Explicar a rota antes de cotar

```bash
npm run cinema -- explain-route PROJETO SHOT_001
```

O comando é somente leitura. Ele mostra features normalizadas, candidatos, modelo escolhido, score, fallback, recursos correspondentes e preparações pendentes. A explicação usa o snapshot local de `config/models.yaml`; não consulta catálogo, preço ou créditos e não gera mídia.

Features úteis incluem `camera_motion`, `complex_body_motion`, `image_to_video`, `reference_heavy`, `human_performance`, `dialogue`, `lip_sync_critical`, `voice_clone_required`, `real_person_identity`, `realism_priority`, `facial_performance` e `character_consistency`. A decisão final continua por shot. Antes de uma chamada real, revalide modelo, parâmetros e custo no catálogo Higgsfield MCP.

## Fala nativa (`speech_render: native`)

Alguns modelos criam voz, atuação e boca na mesma geração. Nesse caso não existe vídeo de performance nem de lip sync para aprovar antes. Opte na criação do projeto:

```yaml
preparation:
  gates: [identity, text, voice]
  speech_render: native # padrão: lip_sync
routing:
  preferred_model: muse_video_2_0 # opcional; vale para a produção inteira
```

O que muda em shots com `dialogue`:

- `identity`, `text` e `voice` continuam obrigatórios, e a voz sempre exige `approve-preparation`;
- `performance` recebe só a direção escrita: `person_id` e `direction`, ou `notes` quando não há pessoa vinculada. Não informe vídeo;
- `lip_sync` não é pedido antes da geração;
- a cotação exige só a voz aprovada em `audio_references`, com o mesmo UUID confirmado em `--voice-media` (é uma declaração do operador, gravada com o hash do arquivo local), um modelo com `native_speech: true` e uma fala que caiba no shot. Meça a fala antes de fechar a decupagem;
- o take entra sem seleção. Depois de ver o vídeo inteiro, preencha `templates/shot-review.yaml` e use `select ... --review qc/ARQUIVO.yaml`. O laudo precisa ter `accept` e `pass` em `voice`, `lipsync`, `brand_names_and_transcription` e, com pessoa vinculada, `identity`.

O modelo usa o áudio como guia e pode mudar o ritmo. A fala final é a do próprio take; não cole o áudio-guia por cima. Se o take vier mais longo que o shot, use `trim-take PROJETO SHOT_ID ARQUIVO --start S` e revise o arquivo cortado; o corte mantém o vínculo com o job e não conta como variação. Shots sem diálogo não pedem voz nesse modo, mas também não aceitam áudio na cotação; com pessoa real, o laudo precisa confirmar em `sound` que ninguém fala. Um shot com captura de performance continua no caminho `lip_sync`. Atenção: `performance.directed: true` conta como captura; declare `performance_capture_required: false` se não houver captura.

O fluxo falado em créditos (`production-quote`) não aceita `native`; use `quote`.

## Fixtures seguras

- `examples/first-test-mcp-8s.yaml` + `examples/first-test-shotlist.json`: pessoa ficcional, sem fala, uma referência visual, orçamento zero.
- `examples/real-person-dialogue-test.yaml` + `examples/real-person-dialogue-shotlist.json`: pessoa real e diálogo, todos os gates de preparação, orçamento zero.
- `templates/person.yaml`, `voice-profile.yaml`, `voice.yaml`, `performance.yaml` e `lipsync.yaml`: contratos editáveis, sem mídia ou credenciais.

Os fixtures não incluem consentimento, identidade real, áudio, geração, provider habilitado ou autorização de gasto.

## Garantias e limites de finalização

Identidade explicitamente real no shot não pode ser rebaixada por um perfil fictício. Evidências de voz/performance com `quality_status` informado como `failed` ou `pending` são recusadas. Referências de capture também são registradas com hash e verificadas antes do claim.

Na implementação atual, um take falado importado precisa ter exatamente os bytes do resultado `lip_sync.result.output_take` registrado e revisado. Um vídeo diferente não herda a aprovação do sincronismo. Transformações futuras do take exigirão uma finalização auditada e novo QC; o registro de perfil `ready` e QC `usable` é uma declaração do operador apoiada em arquivos locais, não prova de execução de provider nem reconhecimento automático.

Não são adicionadas etapas ao `STAGES` legado: a preparação é um subfluxo por shot. Sem sinais de fala/identidade/performance e sem gates adicionais, a produção V1 continua normalmente. O sinal legado `image_to_video` preserva seu roteamento e não ativa sozinho o novo gate; `reference_heavy` e seu alias `image_references` exigem preparação visual.
