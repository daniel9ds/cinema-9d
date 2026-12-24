# Higgsfield MCP na V1

## Estado da integração

O Higgsfield MCP é o provider real preparado para vídeo na V1. O catálogo foi
consultado em modo somente leitura e confirmou, entre outros, estes IDs:

| Modelo | Duração | Aspect ratios registrados |
|---|---:|---|
| `cinematic_studio_3_0` | 4–15 s | auto, 21:9, 16:9, 4:3, 1:1, 3:4, 9:16 |
| `seedance_2_0` | 4–15 s | auto, 16:9, 9:16, 4:3, 3:4, 1:1, 21:9 |
| `kling3_0` | 3–15 s | 16:9, 9:16, 1:1 |
| `muse_video_2_0` | 4–30 s | 16:9, 9:16, 4:3, 3:4, 1:1, 21:9 |

Soul/Soul ID é tratado como estratégia de referência de identidade. Ele não é
roteado como modelo de geração de vídeo.

Catálogos, preços e parâmetros podem mudar. Antes da produção real, o runtime
do Diretor ativo deve executar `detect()`, `listModels()` e `getModel()` para conferir
disponibilidade, duração, formato, papéis de mídia e preço. Essas consultas são
somente leitura. Disponibilidade da ferramenta não comprova créditos ou acesso
ao modelo.

Nenhum job pago foi submetido nos testes desta V1.

Para iniciar o primeiro projeto curto, sem disparar geração:

```bash
npm run cinema -- new --director codex --duration 8
```

O wizard coleta briefing, Human Gates e orçamento. A criação só prepara a
produção e sua sessão. Cotação, aprovação, reserva e claim continuam obrigatórios
antes da primeira chamada MCP. O exemplo `examples/first-test-mcp-8s.yaml`
mantém orçamento zero e `allowPaid: false` para planejamento seguro.

## Limite entre terminal e runtime do Diretor

O processo iniciado por `npm run cinema` não herda automaticamente o MCP
instalado no host. Por isso:

- `doctor` não autentica nem chama o Higgsfield;
- `dispatch-packet` prepara um pacote local, mas não gera mídia;
- somente o runtime do Diretor ativo que recebeu as ferramentas MCP pode executar
  `higgsfield_generate_video`;
- nenhuma credencial MCP é copiada para `.env` ou para o repositório.

O módulo `src/providers/codex-runtime.ts` adapta um mapa de ferramentas injetado
pelo host. Ele não lê objetos globais nem configuração do processo:

```ts
import { createCodexTransport, HiggsfieldProvider } from "../src/providers/index.js";

const transport = createCodexTransport(toolsDoRuntime);
const provider = new HiggsfieldProvider(transport);
const detection = await provider.detect();
```

Esse exemplo representa código de host. `toolsDoRuntime` precisa ser fornecido
pelo ambiente que possui o MCP; não existe um comando CLI que o obtenha automaticamente.
O nome `createCodexTransport` é mantido por compatibilidade da V1 e não impede
Claude de fornecer o mesmo contrato quando `active_director: claude`.

## Roteamento antes da geração

O AI Video Supervisor usa `config/models.yaml`. `chooseModel(features)` avalia
cada shot separadamente:

- câmera controlada, comercial, produto e macro favorecem Cinema Studio;
- movimento e ação complexa favorecem Seedance;
- transformação e vídeo de referência favorecem Kling;
- planos de 15 a 30 s, `budget_priority` sem necessidade técnica mais forte e fala
  nativa usam Muse Video 2 (720p, áudio sempre ligado);
- `routing.preferred_model` no projeto fixa um modelo para todos os shots e falha
  se algum shot for incompatível;
- continuidade de personagem usa um modelo de vídeo com Soul ID ou referências
  aprovadas, sem tratar Soul como gerador de vídeo.

O roteamento é uma decisão registrada, não uma chamada de API. A cotação só é
aceita quando o modelo do JSON coincide com a rota persistida do shot.

Para explicar a decisão local antes de cotar:

```bash
npm run cinema -- explain-route PROJETO SHOT_001
```

O comando é somente leitura e informa features, candidatos, score, fallback e
preparações pendentes. Não consulta catálogo, preço ou créditos. Referência
visual, identidade, texto, voz, performance ou lip sync exigidos precisam estar
concluídos/aprovados antes da geração. Veja `PER_SHOT_PREPARATION.md`.

## Parâmetros aceitos pela cotação V1

O arquivo de parâmetros é estrito:

```json
{
  "model": "cinematic_studio_3_0",
  "prompt": "Plano comercial com dolly in lento e luz lateral suave",
  "duration": 6,
  "aspect_ratio": "16:9",
  "count": 1,
  "medias": [
    {
      "role": "start_image",
      "value": "UUID-DE-MIDIA-CONFIRMADA"
    }
  ]
}
```

Regras da ponte de custo:

- `prompt`, `model`, `duration` e `aspect_ratio` são obrigatórios;
- `count` pode ser omitido; seu padrão e único valor aceito na V1 é `1`;
- o formato deve ser 16:9, 9:16 ou 1:1 e estar previsto no projeto;
- a duração deve cobrir o shot e respeitar o modelo configurado;
- `medias[].value` aceita UUID já confirmado pelo Higgsfield;
- a role pode ser `image`, `start_image`, `end_image`, `video`, `audio` ou
  `ref_element`;
- URLs HTTPS não entram neste fluxo de cotação. No provider de baixo nível,
  elas exigem `allowHttpsAutoUpload: true`, pois o Higgsfield pode importá-las
  automaticamente.

Confirme os parâmetros novamente no catálogo ao trabalhar com modelos ou
recursos novos.

## Fluxo manual recomendado no host ativo

Este fluxo deixa cada transição auditável. Ele pressupõe que o projeto chegou à
etapa `generation` e que o shot já recebeu uma rota.

### 1. Consultar orçamento

```bash
npm run cinema -- costs Campanha_Futuro_30s
```

### 2. Criar cotação

```bash
npm run cinema -- quote Campanha_Futuro_30s SHOT_001 \
  --file /caminho/params.json --amount 5.00 --credits 10 --currency BRL
```

`--amount` usa a unidade normal da moeda; o estado converte para centésimos.
Informe um preço obtido do provider ou validado pelo operador. Sem preço
confiável, não avance.

### 3. Obter aprovação humana específica

```bash
npm run cinema -- approve-payment Campanha_Futuro_30s ACTION_ID \
  --by "Nome do responsável" \
  --reason "Aprovada uma variação do SHOT_001 por até BRL 5,00"
```

A aprovação expira com a cotação e é invalidada se as entradas mudarem. O modo
Automático e um Human Gate aprovado não substituem esta autorização.

### 4. Reservar e revisar o pacote

```bash
npm run cinema -- dispatch-packet Campanha_Futuro_30s ACTION_ID
```

Esse comando reserva o valor e grava `bridge/ACTION_ID.json`. Ele ainda não
chama o MCP. Confira `tool`, `arguments.params`, moeda, reserva, aprovação e
fingerprint.

### 5. Reivindicar imediatamente antes da chamada

Na mesma sessão exclusiva do Diretor que fará a chamada:

```bash
npm run cinema -- claim-dispatch Campanha_Futuro_30s ACTION_ID
```

O claim muda o estado para `unknown` antes do efeito externo. Só execute a
ferramenta se esse comando acabou de concluir com sucesso. Um segundo claim é
recusado.

### 6. Executar a ferramenta exatamente uma vez

O Diretor ativo usa a ferramenta MCP resolvida para
`mcp__codex_apps__higgsfield_generate_video`, passando exatamente:

```json
{
  "params": "os mesmos parâmetros do pacote"
}
```

Não altere modelo, prompt, duração, mídia ou count entre aprovação e chamada.
Não faça retry automático. Um timeout pode significar que o job foi aceito e a
resposta se perdeu.

### 7. Registrar o resultado

Se a resposta contém um job ID:

```bash
npm run cinema -- submitted Campanha_Futuro_30s ACTION_ID --job JOB_ID
```

Se houve timeout ou o resultado não pôde ser identificado:

```bash
npm run cinema -- submitted Campanha_Futuro_30s ACTION_ID
```

Nesse caso a reserva continua. Consulte o estado do provider e reconcilie; não
repita a geração para tentar obter outro ID.

### 8. Conciliar custo

Após confirmar o resultado e o custo real:

```bash
npm run cinema -- reconcile Campanha_Futuro_30s ACTION_ID \
  --amount 5.00 --reason "Job concluído e custo conferido" --job JOB_ID
```

O custo real não pode exceder o teto autorizado. Se nada foi cobrado, use
`--amount 0.00` e registre a evidência em `--reason`.

### 9. Importar o arquivo recebido

Depois de baixar o vídeo sem alterar o original:

```bash
npm run cinema -- take Campanha_Futuro_30s SHOT_001 \
  --file /caminho/job-baixado.mp4 --job JOB_ID
```

O sistema verifica mídia, duração, duplicidade do job e conciliação antes de
copiar como a próxima versão do shot. Depois selecione explicitamente:

```bash
npm run cinema -- select Campanha_Futuro_30s SHOT_001 v001.mp4 \
  --by "Nome do responsável" --reason "Continuidade e performance aprovadas"
```

## Helper para host com transporte injetado

`dispatchPaidThroughMcp` em `src/orchestrator/mcp-dispatch.ts` automatiza o
trecho reserva → autorização de uso único → claim → uma chamada → registro. Ele
somente funciona quando o host injeta um `McpTransport` autenticado.

Use o helper diretamente depois de `approve-payment`. Não execute
`dispatch-packet` nem `claim-dispatch` antes dele, porque o próprio helper faz
essas transições.

O helper não é um comando do CLI e não descobre MCP no ambiente. Ele também não
faz retry. Se a chamada falha depois do claim, a ação permanece `unknown` para
reconciliação manual.

## Cancelamento e falhas

Uma cotação ainda em `quoted` ou `approved` pode ser cancelada:

```bash
npm run cinema -- cancel-quote Campanha_Futuro_30s ACTION_ID
```

Depois de `dispatch-packet`, o valor está reservado. Depois de `claim-dispatch`,
o resultado é desconhecido até existir evidência. Nesses estados, use
`reconcile`; não use cancelamento como atalho.

Erros que bloqueiam o despacho incluem:

- orçamento ou limite de variações insuficiente;
- moeda diferente da moeda do projeto;
- cotação expirada ou fingerprint alterado;
- modelo diferente da rota do shot;
- duração ou aspect ratio incompatível;
- job anterior reservado, submetido ou desconhecido no mesmo shot;
- ferramenta MCP ausente no runtime;
- autorização paga inválida ou reutilizada.

## Garantias da implementação

- `prepareVideo` não chama ferramenta nem rede;
- parâmetros são clonados e congelados profundamente;
- o guard autoriza exatamente o snapshot enviado;
- cada guard e pacote preparado são de uso único por instância;
- nomes MCP com prefixo `mcp__codex_apps__` são resolvidos, assim como os nomes
  atuais `mcp__higgsfield__generate_video`, `models_explore` e
  `estimate_video_cost`; duas ferramentas de geração ao mesmo tempo são recusadas;
- o job é lido do resultado estruturado ou do recibo em texto; recibo ambíguo fica
  `unknown` para conciliação;
- respostas `structuredContent` e `content.text` são decodificadas;
- mocks de teste registram chamadas sem acessar rede;
- providers futuros falham com `NOT_CONFIGURED`.

Higgsfield API fica para V1.1, ElevenLabs para V1.2, Veo e Runway para V1.3 e
Luma para V1.4.
