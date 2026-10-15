# Ledger de pré-produção — `voice_clone`

O ledger de `voice_clone` é separado do orçamento monetário de geração de vídeo. Ele usa créditos como unidade, não converte créditos em BRL e não altera `costControl.allowPaid`. O único escopo suportado é uma clonagem de voz no Higgsfield pela interface web, com teto de 40 créditos e uma tentativa.

## Pré-requisitos

- a etapa `concept` precisa estar concluída e, quando houver Human Gate, aprovada na versão atual;
- a etapa atual precisa ser `script`, sem revisão ou gate pendente;
- a pessoa precisa existir no projeto com `real_person: true`;
- cada áudio precisa constar em `person.voice_references`;
- áudio, consentimento e evidência de preço precisam ser arquivos locais portáveis dentro da produção.

## Fluxo

```bash
npm run cinema -- preproduction-authorize PROJETO \
  --by "Nome" --reason "Uma clonagem web, teto total de 40 créditos"

npm run cinema -- preproduction-quote PROJETO PERSON_001 \
  --name "Nome da voz" \
  --input people/PERSON_001/voice/referencia.mp3 \
  --consent voice/clone_authorization.json \
  --quote-evidence voice/clone_quote_observed.json \
  --credits 40

npm run cinema -- approve-payment-preproduction PROJETO ACTION_ID \
  --by "Nome" --reason "Cotação específica aprovada"

npm run cinema -- preproduction-reserve PROJETO ACTION_ID
npm run cinema -- preproduction-claim PROJETO ACTION_ID
```

`preproduction-claim` grava `unknown` e `claimedAt` antes da ação externa. Somente depois do sucesso desse comando o Diretor pode executar um único clique de clonagem no Higgsfield web. Um timeout, fechamento da página ou resultado incerto permanece `unknown` e não autoriza nova tentativa.

Depois do clique, registre o ID retornado e concilie os créditos com evidência local:

O arquivo de conciliação é um JSON estrito vinculado à ação:

```json
{
  "actionId": "UUID_DA_ACAO",
  "provider": "higgsfield",
  "kind": "voice_clone",
  "outcome": "completed",
  "actualCredits": 40,
  "providerVoiceId": "VOICE_ID",
  "note": "Resultado conferido pelo operador",
  "evidence": "Descrição do recibo ou tela usada na conferência"
}
```

`outcome` aceita `completed`, `failed` ou `not_submitted`. `completed` exige `providerVoiceId`; `not_submitted` exige custo zero e ausência de ID. Ele também pode recuperar um crash entre o claim e o clique quando a ausência de envio foi confirmada, mas `claimedAt` permanece e a tentativa continua consumida. Divergência de ação, créditos ou ID mantém a ação pendente.

```bash
npm run cinema -- preproduction-submitted PROJETO ACTION_ID \
  --voice-id VOICE_ID

npm run cinema -- preproduction-reconcile PROJETO ACTION_ID \
  --actual-credits 40 \
  --file voice/clone_reconciliation.json
```

Uma reserva pode ser conciliada em zero antes do claim, com evidência local, sem consumir a tentativa. Depois do claim, a tentativa continua consumida mesmo se o custo real for zero. Apenas ações `quoted` ou `approved` podem ser canceladas com `preproduction-cancel`.

Enquanto uma ação estiver `reserved`, `submitted` ou `unknown`, o sistema bloqueia avanço da etapa, revisão, mudanças de preparação, `resume` e encerramento da sessão do Diretor. `costs` mostra o orçamento monetário legado no topo e acrescenta `preproduction` em créditos, sem conversão.
