# Créditos de produção — Fase B falada

Este fluxo autoriza um escopo fechado no ledger existente `state.costs`:

- uma tentativa `performance_video` com `seedance_2_5`, `omni_reference`, 10 s, 1080p, 9:16, áudio nativo, bitrate `standard`, `count: 1` e teto de 120 créditos;
- no máximo uma tentativa `lip_sync` com `sync_so`, `sync_mode: silence`, `count: 1` e teto de 36 créditos;
- nenhuma regeneração.

Os 156 créditos não são convertidos em BRL. A autorização scoped não altera `costControl.allowPaid`, `maxBudgetMinor` nem o comportamento monetário legado.

## Ordem segura

1. Identidade, texto e voz precisam estar válidos; a voz exige aprovação humana vigente.
2. O mapa JSON de nove fontes congela caminho, SHA-256, UUID remoto e papel de cada mídia. Ele contém um `start_image`, um `end_image`, seis `image` e um `audio`.
3. `production-authorize` registra o escopo e conclui `provider_selection` com o override explícito de Seedance 2.5. O roteador padrão dos demais projetos não muda.
4. `production-quote` registra a cotação e o plano de direção. O vídeo que a chamada produzirá ainda não é exigido como preparação.
5. Aprovação de pagamento, reserva e `claim-dispatch` preservam o protocolo existente. O claim grava `unknown` e consome a tentativa antes da única chamada.
6. `reconcile-credits` exige recibo, job e vídeo local 1080x1920 com duração de 10 s para um resultado `completed`.
7. O vídeo-base é então registrado como preparação `performance` e passa pelo QC configurado.
8. `sync_so` só pode ser cotado se o QC declarar `needs_lip_sync: true`, a performance real usar exatamente a saída do vídeo-base e o áudio continuar sendo a voz aprovada.
9. O take final continua sujeito a toda a preparação e precisa ser byte a byte igual à saída de lip sync revisada e à saída conciliada do job.

Estados `reserved`, `submitted` e `unknown` bloqueiam edição de preparação, revisão, avanço, encerramento da sessão e novo dispatch. Uma tentativa reivindicada continua consumida mesmo se falhar ou custar zero.

## Evidência de cotação

Para o vídeo-base:

```json
{
  "provider": "higgsfield",
  "operation": "performance_video",
  "model": "seedance_2_5",
  "duration_seconds": 10,
  "resolution": "1080p",
  "aspect_ratio": "9:16",
  "count": 1,
  "credits_exact": 120,
  "observedAt": "2026-10-11T00:00:00.000Z",
  "evidence": "Cotação observada; nenhuma geração executada."
}
```

Para o sync:

```json
{
  "provider": "higgsfield",
  "operation": "lip_sync",
  "model": "sync_so",
  "duration_seconds": 10,
  "count": 1,
  "sync_mode": "silence",
  "credits_exact": 36,
  "observedAt": "2026-10-11T00:00:00.000Z",
  "evidence": "Cotação observada; nenhuma geração executada."
}
```

## Evidência de conciliação

```json
{
  "actionId": "UUID_DA_ACAO",
  "provider": "higgsfield",
  "operation": "performance_video",
  "outcome": "completed",
  "actualCredits": 120,
  "jobId": "ID_DO_JOB",
  "note": "Job concluído.",
  "evidence": "Saída local baixada e conferida."
}
```

`not_submitted` só é aceito antes do claim, com zero créditos e sem job. `failed` não registra saída e não restaura uma tentativa já reivindicada.

Os testes usam arquivos sintéticos locais e não chamam o provider.

## Fallback web fechado para Sync 3

Quando o transporte MCP rejeitar o contrato canônico de vídeo e áudio, o
primeiro escopo pode cotar `lip_sync` pelo Lip Sync Studio oficial com
`transport: web`. Esse fallback não cria outra tentativa: MCP e web compartilham
o único `lip_sync` permitido no escopo.

`sync_3` é somente o identificador interno do ledger para a UI observada como
“Sync Lipsync 3”. Ele não declara uma chave de modelo da API ou do backend; a
URL observada usava `model=sync-so`. Do mesmo modo, os nomes camelCase abaixo
representam controles locais do pacote de dispatch, não um payload de API
inferido.

O contrato web aceita somente `sync_3`, `temperature: 0.5`,
`activeSpeaker: false`, `occlusionDetection: false`, vídeo e áudio. Ele não
registra `sync_mode`, pois esse controle não existe na UI observada. A cotação
registra o valor exibido pela UI (atualmente 30 créditos) e nunca pode superar o
teto previamente autorizado de 36.

O vídeo web precisa de manifesto `h264_240_frame_conform`: 240 frames a 24 fps,
H.264, 10.000 s e `retimed: false`. O manifesto congela caminho e SHA-256 tanto
do output base conciliado quanto do arquivo conformado. O áudio continua preso
ao hash da voz aprovada. Reserva gera um pacote
`higgsfield_lipsync_studio_web`; o Diretor precisa executar `claim-dispatch`
imediatamente antes de um único clique em Generate. Timeout ou resultado
desconhecido não autoriza repetição.

## Variantes versionadas

Depois que o `performance_video` do primeiro escopo estiver conciliado como
`completed`, uma variante adicional pode receber um novo escopo independente:

```bash
npm run cinema -- production-authorize-variant PROJETO SHOT_001 \
  --variant variante-02 --source-binding MAPA_JSON \
  --by NOME --reason MOTIVO
```

Esse escopo autoriza exatamente uma tentativa de `performance_video` (120
créditos), sem `lip_sync` e sem regeneração. O mapa `start_pose` possui, nesta
ordem, um `start_image`, sete `image` (a primeira é a pose final), e um `audio`.
O papel enviado ao endpoint para a pose continua sendo `image`; a ordem, UUID,
caminho e SHA-256 ficam congelados no escopo.

Passe `--scope UUID` em `production-quote`. A autorização original continua em
`scopedProductionAuthorization`; a coleção auditável fica em
`productionAuthorizations`. Saldos, tentativas, aprovação, reserva, claim e
conciliação são isolados por escopo. `costControl.allowPaid` permanece falso e
os créditos continuam separados do ledger monetário.

A saída conciliada da variante pode ser importada com `productionActionId`,
mas entra sem seleção e sem herdar o fingerprint da preparação anterior. A
seleção fica bloqueada até que QC e preparação correspondentes sejam
registrados. A API específica para qualificar um take já importado será tratada
separadamente; não duplique o job para contornar esse gate.
