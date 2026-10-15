# Hardening V1.0.1 — 7 de outubro de 2026

## Arquitetura entregue

O pipeline existente conserva suas etapas, snapshots, locks, Diretor exclusivo e ledger. Uma camada opcional de preparação por shot registra pessoa, voz, referências, texto, performance e lip sync. Codex, Claude e modo manual respeitam o mesmo estado; especialistas entregam artefatos e somente a sessão do Diretor ativo os registra.

Referências e evidências usam caminhos relativos e hashes. Mudanças invalidam preparações, aprovações e seleção de takes dependentes. Cotação, reserva, claim e importação verificam os pré-requisitos. Um take falado precisa corresponder aos bytes do resultado de lip sync revisado; não basta importar qualquer vídeo depois de aprovar o sincronismo.

### Pessoa e voz

```text
people/PERSON_001/
  identity/
  reference_photos/
  reference_video/
  wardrobe/
  voice/
  performance/
  person.yaml
```

`person.yaml` projeta o perfil persistente: ID, nome, pessoa real ou ficcional, referências de identidade/voz/figurino/performance, data, notas, continuidade e `voice_profile_id` opcional. Continuidade cobre rosto, cabelo, barba, pele, idade aparente, proporções, figurino, acessórios, maquiagem, voz, cenário e raccord entre planos. O perfil original é versionado; editar só a projeção não altera o snapshot autoritativo.

Voice profile: `id`, `person_id`, `provider`, `provider_voice_id` opcional, `status`, `references`, `created_at` e metadados opcionais. `ready` exige referências; é uma declaração do operador, não uma clonagem executada. O contrato oferece `create_voice_profile`, `synthesize_voice`, `list_voice_profiles` e `validate_voice_reference`.

Performance distingue `voice_performance`, `facial_performance`, `body_performance` e `performance_capture`. Atuação dirigida pode exigir `performance_capture_required`. Lip sync recebe imagem/vídeo, áudio, idioma, pessoa/locutor e `priority`; retorna `output_take` e QC (`unreviewed`, `usable`, `rejected`). Os adapters externos desses contratos estão desabilitados e não possuem transporte de geração.

### Fluxo de pessoa real

PESSOA REAL → CAPTURA DE IDENTIDADE → FOTOS / VÍDEO / VOZ → IDENTITY PROFILE → CHARACTER / SOUL ID / REFERENCES → VOICE PROFILE → ROTEIRO / DIÁLOGO → PERFORMANCE VOCAL → PERFORMANCE FACIAL / CORPORAL → LIP SYNC → GERAÇÃO / FINALIZAÇÃO DO SHOT → CONTINUIDADE → QC → EDIÇÃO.

Aqui, a finalização após lip sync significa registrar o resultado sincronizado como take. Não existe nova geração automática que possa alterar sua fala. Soul ID é uma associação futura de provider, não reconhecimento facial implementado. Projetos sem pessoa real continuam válidos. O padrão é voz antes do take final; a opção `video_first` exige justificativa explícita.

Gates configuráveis: `identity`, `voice`, `performance`, `lip_sync` e `visual_reference`. Texto falado sempre exige aprovação. Referências reais exigem aprovação por padrão; a política é configurável por produção. Os gates não representam consentimento concedido pelo software.

## Roteamento explicável

O supervisor normaliza features declaradas e infere diálogo, identidade, perfil de voz e atuação. Cada candidato declara afinidades e requisitos em `config/models.yaml`. A decisão inclui provider, model, reason, confidence, alternatives e prerequisites; também informa features desconhecidas, diagnósticos e necessidade de capture.

- Seedance: ações em sequência, deslocamento, movimento corporal complexo e câmera. Não é escolhido para todo vídeo.
- Cinema Studio: composição controlada, intenção de lente, câmera dirigida, publicidade, produto e macro. Lente é direção de prompt/política; não se inventa parâmetro ausente no catálogo.
- Kling: compatibilidade com o caminho legado de imagem para vídeo e alternativas por afinidade.
- Diálogo: texto aprovado, voz aprovada, etapa de performance e lip sync. Clone adiciona perfil de voz; pessoa real adiciona identidade aprovada. Capture dirigido adiciona referência de performance.
- Confiança é uma heurística de afinidade, não probabilidade de qualidade. Prioridade de orçamento não inventa preço. Catálogo e custo precisam ser revalidados antes de qualquer geração.

Exemplo calculado para `examples/first-test-shotlist.json`:

```text
Shot: SHOT_001
Características: complex_body_motion, camera_motion, image_to_video, reference_heavy
Provider: higgsfield
Model: seedance_2_0
Confidence: 0.813
Pré-requisitos: catalog_model_validation, catalog_media_roles_validation, visual_reference
Alternativas: kling3_0, cinematic_studio_3_0
```

O comando `npm run cinema -- explain-route PROJETO SHOT_001` também mostra o motivo e pendências locais; não faz chamadas externas.

## Primeiro teste real — preparado, não executado

Arquivos: `examples/first-test-mcp-8s.yaml` e `examples/first-test-shotlist.json`. Uma pessoa adulta ficcional, um shot de 8 segundos, sem fala, corpo e câmera em movimento e uma referência visual. Seedance é candidato calculado; somente uma variação permitida. Regeneração, upscale, relight e QC premium desativados. Gates guiados e aprovação da referência antecedem a chamada.

Após restaurar dependências, este comando inicia a preparação segura:

```bash
npm ci
npm run cinema -- new --from examples/first-test-mcp-8s.yaml
```

O template tem orçamento zero e `allowPaid: false`. Para uma produção autorizada, preencha o teto aprovado e `allowPaid: true` em uma cópia do template **antes de criar o projeto**; mantenha a limitação de uma variação. O wizard também permite coletar esses valores:

```bash
npm run cinema -- new --director codex --duration 8
```

Guarde a sessão retornada e use `CINEMA_DIRECTOR` / `CINEMA_DIRECTOR_SESSION`. Complete os artefatos e gates solicitados por `resume`, usando a shotlist preparada na decupagem. Registre/aprove a única referência visual em `complete-preparation` / `approve-preparation`. Confira `explain-route` e revalide catálogo, papéis de mídia, duração e preço no MCP. Para ausência de áudio, use o parâmetro suportado pelo modelo escolhido; Seedance/Cinema anunciam `generate_audio`, Kling anuncia `sound`.

Depois da aprovação humana **individual** do preço/shot/parâmetros: `quote` → `approve-payment` → `dispatch-packet`. O último comando local antes da chamada será:

```bash
npm run cinema -- claim-dispatch Primeiro_Teste_MCP_8s ACTION_ID
```

`ACTION_ID` é o ID real retornado pelo ledger e `Primeiro_Teste_MCP_8s` deve ser o ID retornado na criação. Não há ID de ação preparado nesta entrega. O claim não chama o provider: o host ativo usa então exatamente uma chamada à ferramenta MCP `higgsfield_generate_video`, com os parâmetros aprovados. Se usar o helper atômico da ponte, siga o fluxo alternativo documentado em `HIGGSFIELD_MCP.md`; não faça claim duas vezes. Timeout exige conciliação, nunca retry automático.

Após resultado e custo conciliados, baixe o arquivo para um novo caminho e importe/selecione:

```bash
npm run cinema -- take Primeiro_Teste_MCP_8s SHOT_001 --file ./resultado.mp4
npm run cinema -- select Primeiro_Teste_MCP_8s SHOT_001 v001.mp4 --by "Responsável" --reason "Take revisado e aprovado"
npm run cinema -- resume Primeiro_Teste_MCP_8s
```

Continue `resume` e os Human Gates apresentados para geração, som, rough cut, auto color local e master H.264. Não aprove etapas sem revisar os artefatos. Nenhum desses passos de produção foi executado neste hardening.

## Teste futuro com diálogo

`examples/real-person-dialogue-test.yaml` + `examples/real-person-dialogue-shotlist.json`: `REAL_PERSON_DIALOGUE_TEST`, uma pessoa real persistente, perfil de voz, frase curta, performance facial/corporal, capture e lip sync, um shot de 8 segundos. Orçamento zero; todos os gates de preparação ativados. Os templates em `templates/person.yaml`, `voice-profile.yaml`, `voice.yaml`, `performance.yaml` e `lipsync.yaml` descrevem as entradas necessárias. Mídia real, autorização de identidade/voz e providers continuam pendentes. Nenhum clone foi criado.

## Verificação e limites

| Verificação | Resultado |
|---|---|
| `npm test` | 81/81 passaram; inclui os 58 anteriores |
| `npm run typecheck` | passou |
| `npm run build` | passou |
| `npm run format:check` | passou |
| `npm run doctor` | passou; Node 24.21.0, FFmpeg e FFprobe disponíveis |
| `npm run api:status` | credencial presente; autenticação não verificada; geração desabilitada |

As consultas externas desta rodada limitaram-se a três catálogos MCP somente leitura. Não houve estimativa paga, upload, geração, compra, push ou deploy. REST permanece bloqueado; ElevenLabs, Veo, Runway e Luma permanecem desabilitados. Clonagem, captura e sincronismo têm contratos e validações locais, sem implementação de provider. Nenhum teste demonstra qualidade audiovisual desses serviços.

Duas demos tiveram somente 22 pacotes de tarefas normalizados para referências relativas; o migrador é idempotente e preserva mídia e snapshots. `.gitignore` já cobre `.env`, dependências, build, produções e lixo do macOS. A limpeza final remove artefatos gerados após validar; execute `npm ci` para trabalhar novamente e `npm run build` se precisar de `dist`.

V1.1: integrar geração REST ao ledger e ao protocolo de despacho/aprovação; implementar adapters de produção somente após decisão específica de provider, credencial e orçamento. Qualquer transformação posterior ao lip sync precisa manter proveniência e renovar QC.
