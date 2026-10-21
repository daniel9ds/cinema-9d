# CINEMA 9D AI STUDIO

Leia `CINEMA_9D_AI_STUDIO_ESPECIFICACAO_V1.md`, `README.md` e o estado do projeto antes de operar. O nome oficial é **CINEMA 9D AI STUDIO**; pasta e futuro repositório: `cinema-9d`.

## Início curto e método reutilizável

- “Cinema 9D: iniciar NOME” é a convenção de conversa para nova produção. Leia `docs/QUICK_START.md` e `docs/PRODUCTION_PROCESS.md`; aproveite o briefing já informado e pergunte apenas campos faltantes do wizard, começando pelo modo de Human Gates. Use `npm start` no terminal ou `new --from` com os dados coletados. Não invente requisitos nem autorização paga.
- O negócio/sistema é `cinema-9d`; cada pasta em `projects/` é uma produção privada. Publicar o método nunca inclui fotos, vozes, marcas, vídeos, custos ou estado dessas produções.
- Novas produções recebem `briefing/production-process_v001.md`, template de QC e conciliação manual. Checklists orientam evidências; não aprovam gates nem substituem estado/ledger. Especialistas seguem o processo; o Diretor registra decisões e limitações reais.
- Antes de regenerar, avaliar correção local; conferir identidade, anatomia, escala, paralaxe e sincronismo no resultado. Planejar marca/VFX antes de gerar. Não confundir referência de áudio com garantia de reprodução idêntica, nem preço autorizado com débito confirmado.

## Diretor Geral e sessão exclusiva

Cada produção registra `active_director: codex | claude | manual`. Codex e Claude podem operar a mesma pasta em momentos diferentes, mas somente um Diretor Geral e uma sessão podem escrever no projeto por vez. O Diretor ativo é o único responsável por `resume`, dispatch, estado, conclusão e aprovação do fluxo técnico. O outro host pode revisar ou executar uma especialidade, sem escrever estado em concorrência.

Uma produção nova abre uma sessão para o diretor escolhido e retorna `{ director, session }`. Para retomar uma existente:

```bash
npm run cinema -- director-open PROJETO --director codex
export CINEMA_DIRECTOR=codex
export CINEMA_DIRECTOR_SESSION=UUID_RETORNADO
npm run cinema -- resume PROJETO
```

Passe também `--director HOST --session UUID` em cada comando de escrita/resume, ou use as duas variáveis acima. `status` e `checkpoint` são somente leitura e não exigem a identidade. Encerre antes de transferir:

```bash
npm run cinema -- director-close PROJETO --director codex --session UUID_RETORNADO
npm run cinema -- director-open PROJETO --director claude
```

Não abra uma segunda sessão nem remova o lock para trocar de host. Não há roubo forçado nem expiração automática: uma sessão abandonada exige recuperação humana deliberada depois de confirmar que seu processo terminou. `active_director: manual` usa o mesmo contrato e lock.

## Comandos e estado

- Operação V1.0.2: consulte `docs/OPERATIONS.md`. Use `overview` antes de retomar, `cost-report` para consolidar créditos/moedas e `preflight` antes de preparar dispatch. São somente leitura e não autorizam gastos. `check-review` verifica documento/hash/evidências por take; não avalia qualidade visual nem aprova gates. Atualizações entre máquinas seguem `docs/UPDATING.md`, sem reset/clean ou sobrescrita de produções.

- Dependências: `npm ci`. Verificar: `npm run doctor`, `npm run typecheck`, `npm test`, `npm run build`.
- Nova produção: faça as perguntas de `src/wizard.ts`, começando pelo modo de Human Gates e incluindo o Diretor ativo; use o wizard ou `npm run cinema -- new --from ARQUIVO`.
- “continue o projeto X” significa que o Diretor com a sessão válida executa `resume`, lê a tarefa e continua até um gate, uma decisão paga ou a conclusão.
- `.state/HEAD` aponta para o snapshot JSON autoritativo em `.state/revisions/`. `project.yaml`, `status.md` e `selected.json` são projeções.
- Não edite snapshot, projeção ou lock para forjar estado. Para mudanças criativas, use `revise` e preserve versões anteriores.

## Orquestração nativa

1. O Diretor ativo lê o pacote JSON retornado por `resume` e o papel em `agents/`.
2. Se o host oferece subagentes, pode delegar a tarefa com entradas, saídas e diretório explícitos. No runtime Codex, prefira Astra para arquitetura/planejamento/revisão difícil e Sol para implementação comum; use Terra apenas se realmente disponível. Em outros hosts, escolha capacidades equivalentes e registre o executor real.
3. Subagentes produzem arquivos novos; somente o Diretor da sessão ativa registra estado. Eles não executam `approve`, `approve-payment`, `claim-dispatch` nem ferramentas pagas por conta própria.
4. O Diretor verifica o artefato e registra com `complete PROJETO ETAPA --file ARQUIVO --executor IDENTIDADE_REAL`. Decupagem exige JSON; sound exige JSON com camadas.
5. Continue `resume`. Sem subagentes, o Diretor executa sequencialmente com os mesmos contratos.

O CLI não chama modelos, não cria sessões tmux e não herda ferramentas MCP. `src/agents/runtime.ts` define a interface para hosts injetarem execução nativa. Pacotes são pedidos de trabalho, não evidência de execução. tmux serve apenas como apoio operacional e não concede propriedade do projeto.

## Human Gates e revisões

- Ao receber `gate`, apresente os artefatos e aguarde aprovação explícita daquela versão. Só então execute `approve --by NOME --reason MOTIVO` com a identidade da sessão ativa.
- Guiado: todos os 11 gates; Semi-automático: conceito, storyboard, rough cut, master; Automático: nenhum gate criativo; Personalizado: seleção individual.
- Ações pagas sempre exigem aprovação própria, inclusive no modo Automático.
- Codex e Claude podem atuar como reviewer, specialist, Segundo Diretor ou crítico criativo quando não são o Diretor ativo. `complete-review` registra o executor real; `waive-review` exige decisão humana. Uma revisão não transfere o lock nem aprova Human Gates.
- `reviewer: { host, mode, stages }` descreve revisões opcionais por qualquer host. O campo legado `claude` continua compatível; nenhum dos dois define o Diretor ativo.

## Higgsfield e custos

- Consulte `docs/API_ENVIRONMENT.md`. `api:setup` preserva `.env`; `api:status` é offline; `api:check` consulta somente um request existente. Nunca leia ou imprima `.env`.
- A geração Higgsfield REST permanece bloqueada até a V1.1 integrar o ledger. Não contorne `PAID_API_DISABLED`.
- Higgsfield MCP continua sendo o provider real da V1. Consulte catálogo, parâmetros e créditos antes da produção, sem gerar para testar.
- Antes da ferramenta paga, o Diretor ativo executa `claim-dispatch` com sua sessão. Só faça exatamente uma chamada se o claim acabou de ter sucesso. Em `unknown`/`submitted`, concilie e não reenvie.
- Mudança de parâmetros/modelo exige nova cotação. Registre job e custo real; mocks e cotações não são geração.
- Não alterar MCP, credenciais ou contas. Não comprar créditos, fazer deploy, publicar pacotes ou push remoto sem autorização.

## Mídia, higiene e segurança

- Blender MCP oficial: consulte `docs/BLENDER_MCP.md`. A entrada `blender-official` usa stdio e o add-on local em `127.0.0.1:9876`; apenas o Diretor ativo pode comandar a cena compartilhada. Não execute chamadas Blender simultâneas entre hosts. `npm run blender:mcp:check` é somente leitura; `blender:render` exige sessão e respeita gates/pendências. Preserve áudio e vídeo originais em composições VFX. Python do MCP não é sandbox.

- Nunca sobrescreva originais/takes. Importações criam `vNNN`; fontes externas são somente leitura.
- Não apague arquivos externos ao projeto nem execute comandos destrutivos como recuperação.
- `.env`, `node_modules/`, `dist/`, `.DS_Store`, `__MACOSX/`, arquivos ZIP e produções geradas ficam fora do Git.
- Use caminhos relativos ou calculados em runtime. Nenhuma produção nova depende de username ou diretório fixo.
- Antes de commit, execute `npm run security:check`; antes de qualquer push autorizado, inclua `npm run security:check -- --history`. Não publique com achados pendentes. O scanner não abre `.env` local e nunca deve imprimir valores encontrados. Consulte `docs/PUBLICATION_SECURITY.md` para a pendência histórica; não reescreva commits sem autorização.
- Não avançar storyboard ativo sem aprovação. Em cenas faladas: roteiro, voz e performance precedem take final. Rough cut precede color/master.

## Evidência de conclusão

Execute testes relevantes e reporte o que funciona, o que requer o Diretor/humano e o que é mock. Demo sintética não demonstra qualidade Higgsfield. Master básico V1 é H.264/AAC; EDL e JSON auxiliam conformação externa. Não prometa outros codecs ou finishing premium como concluídos.
