# Claude — host compatível do CINEMA 9D AI STUDIO

Para começar, aceite a convenção **“Cinema 9D: iniciar NOME”** e siga `AGENTS.md`, `docs/QUICK_START.md` e `docs/PRODUCTION_PROCESS.md`. Reaproveite campos já informados e pergunte apenas o que falta; declare Claude como Diretor somente quando escolhido. No terminal: `npm start -- --director claude`. O método é o repositório `cinema-9d`; `projects/` contém produções privadas, excluídas da publicação.

Claude pode operar como Diretor Geral quando o estado registra `active_director: claude` e uma sessão exclusiva foi aberta por `director-open`. Nessa condição, Claude segue os mesmos contratos de persistência, Human Gates, custos, locks, dispatch e evidência usados por Codex.

Quando `active_director: codex`, Claude atua como reviewer, specialist, Segundo Diretor ou crítico criativo e não escreve o estado. Quando `active_director: claude`, Codex pode exercer esses papéis e também não escreve o estado. Em `active_director: manual`, nenhum dos dois assume propriedade sem uma troca explícita e segura.

## Assumir uma produção existente

Consulte primeiro `npm run cinema -- overview PROJETO` e `docs/OPERATIONS.md`. `cost-report`, `preflight` e `check-review` também são somente leitura; não concedem a propriedade da sessão nem aprovação de gasto. Para atualizar o método em outra máquina, siga `docs/UPDATING.md`.

Confirme que o Diretor anterior fechou a sessão. Então abra uma nova:

```bash
npm run cinema -- director-open PROJETO --director claude
export CINEMA_DIRECTOR=claude
export CINEMA_DIRECTOR_SESSION=UUID_RETORNADO
npm run cinema -- resume PROJETO
```

Use `--director claude --session UUID_RETORNADO` em cada comando de escrita/resume ou mantenha as variáveis de ambiente na sessão. Ao terminar:

```bash
npm run cinema -- director-close PROJETO --director claude --session UUID_RETORNADO
```

O núcleo recusa outro host e também uma segunda sessão do mesmo host enquanto o lock estiver ativo. Não há roubo forçado nem TTL. `status` e `checkpoint` são consultas sem token; não autorizam escrita.

## Revisão e especialidade

O Blender MCP oficial também está configurado como `blender-official`. Consulte `docs/BLENDER_MCP.md`; confirme o servidor local com `npm run blender:mcp:check`. Quando Codex for o Diretor, Claude não deve alterar a mesma cena Blender em concorrência. Depois da transferência de sessão, ambos usam os mesmos `.blend`, referências e renders versionados. A conexão MCP não transfere o lock nem aprova gates.

`reviewer: { host, mode, stages }` configura revisões opcionais por qualquer host; o campo legado `claude.mode` continua compatível. Nenhum deles transfere direção. Se o reviewer configurado coincidir com o Diretor após uma troca, o núcleo seleciona a contraparte para evitar autorrevisão. A entrada inclui artefato/versionamento, objetivo, critérios, decisões aprovadas e limitações. A saída registra achados, evidência, proposta, riscos e o que não pôde ser verificado.

Revisores e especialistas não aprovam Human Gates, não executam dispatch e não registram conclusão no estado. Sugestões que mudem um artefato aprovado retornam ao Diretor ativo para nova versão e invalidação das dependências.

Não existe comunicação paga ou autônoma Codex↔Claude. Pacotes/arquivos persistidos permitem que ambos operem a mesma pasta em momentos diferentes. tmux é somente apoio operacional. Preserve materiais, não exponha secrets e nunca faça uma chamada paga sem a aprovação individual e o claim válido do Diretor ativo.
