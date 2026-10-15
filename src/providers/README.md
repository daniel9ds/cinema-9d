# Providers da V1

A V1 possui uma ponte real somente para o Higgsfield MCP. A ponte nao procura
credenciais, nao altera a configuracao do MCP e nao chama a rede por conta
propria. O host ativo precisa injetar um `McpTransport`; em um runtime compativel,
o adaptador atual `createCodexTransport(tools)` recebe explicitamente o mapa de
ferramentas. O nome historico do helper nao concede propriedade ao Codex: Claude
ou outro host pode fornecer o mesmo contrato quando for o Diretor da sessao.

`prepareVideo` apenas valida e congela um pacote. `submitVideo` e a unica
operacao que envia uma geracao e exige um callback novo de autorizacao paga. O
callback precisa confirmar a reserva do nucleo e retornar `true`. Timeout ou
resultado desconhecido nunca causa retry automatico.

URLs HTTPS em `medias` podem ser importadas automaticamente pelo Higgsfield.
Por isso preparacao e estimativa recusam essas URLs ate o chamador informar
`allowHttpsAutoUpload: true`.

Antes da primeira producao real e sempre que o catalogo mudar:

1. execute `detect()`;
2. consulte `listModels()` e `getModel(modelId)` (somente leitura);
3. valide duracao, aspect ratio, papeis de midia e preco do modelo escolhido;
4. cote, aprove e reserve o custo no nucleo;
5. submeta exatamente uma vez e registre o job ou o estado desconhecido.

`config/models.yaml` guarda o snapshot atual de roteamento. Seedance e Kling
sao IDs de geracao; Soul/Soul ID e uma estrategia de referencia e nao e
oferecido pelo roteador como se fosse um modelo de video. Runway, Veo,
ElevenLabs e Luma falham com `NOT_CONFIGURED` ate suas versoes de roadmap,
sem fallback de rede. Higgsfield API agora oferece `detect()` offline e
`getRequestStatus(UUID)` somente leitura, com configuração local em `.env`.
Seu `submitVideo()` permanece bloqueado com `PAID_API_DISABLED` até integrar
o ledger de produção. Ver `docs/API_ENVIRONMENT.md`.

Somente a sessao do Diretor ativo pode preparar o efeito externo final e
registrar o resultado. Reviewer e specialist nao despacham. A troca segura de
host fecha a sessao anterior, abre uma nova e preserva rota, cotacao, reserva e
estado desconhecido sem retry.
