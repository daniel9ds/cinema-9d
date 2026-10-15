# Ledger de preview TTS

O preview `voice_preview` possui autorização e ledger próprios. Não reutiliza `voice_clone`, não muda `allowPaid` e mede 0,6 crédito como `600` millicredits. O limite vitalício é uma tentativa por projeto.

Pré-condições: pessoa registrada, conceito concluído e aprovado quando houver gate, e `script` como etapa atual. O JSON de entrada local é estrito e imutável por hash: três linhas em `script`, `voiceName`, `voiceType: "custom"`, `model: "Seed Audio 1.0"`, `count: 1`, `rate: "neutral"`, `speed: 1`, `pitch: 0`, `volume: 100`, `format: "mp3"`, `sampleRateHz: 24000`, `voiceDetails`, `expressionIntensity: 5` e `mood: "neutral"`.

```bash
npm run cinema -- voice-preview-authorize PROJETO --by NOME --reason MOTIVO
npm run cinema -- voice-preview-quote PROJETO PERSON_ID --file voice/preview-input-v001.json --quote-evidence voice/preview_quote_observed_v001.json --millicredits 600
npm run cinema -- voice-preview-approve PROJETO ACTION_ID --by NOME --reason MOTIVO
npm run cinema -- voice-preview-reserve PROJETO ACTION_ID
npm run cinema -- voice-preview-claim PROJETO ACTION_ID
```

O claim grava `unknown` antes do único clique e consome a tentativa, inclusive quando o custo real conciliado for zero. Se o provider expuser job ID, use `voice-preview-submitted --job ID`. Se a interface não expuser ID, não fabrique um: concilie diretamente com evidência JSON imutável e o áudio baixado.

```bash
npm run cinema -- voice-preview-reconcile PROJETO ACTION_ID --actual-millicredits 600 --file voice/preview_reconciliation_v001.json --output voice/preview_v001.mp3
```

Ação pendente bloqueia `resume`, revisão, preparação e encerramento da sessão. `costs` e `status` exibem este saldo separado.
