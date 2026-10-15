# Preparação para publicação — segurança

## Ambiente local

`.env` permanece na raiz local, não rastreado e ignorado. Seu conteúdo não deve ser aberto, copiado para código, impresso nem incluído em arquivos de publicação. Variantes `.env.*` também são ignoradas; a única exceção é `.env.example`, com `HF_API_KEY=` sem valor. A configuração REST não habilita geração.

As regras existentes de `.gitignore` também excluem dependências, build, lixo do macOS, produções, arquivos compactados, logs e temporários. Usar `git add -f` pode contornar o ignore; o verificador recusa esses arquivos se estiverem no índice. Não compartilhe um ZIP de toda a pasta local: ele poderia incluir arquivos ignorados. Para exportar fontes, use `git archive` a partir de um commit revisado.

## Verificação antes de commit/push

```bash
npm run security:check
npm run security:check -- --history
```

`scripts/security-check.mjs` usa Node e Git, sem dependências de provider ou leitura do ambiente de credenciais. Inspeciona checkout, arquivos novos não ignorados e blobs staged. `--history` inclui versões de arquivos em todos os commits alcançáveis por refs locais. Não segue symlinks; arquivos de ambiente/credenciais e artefatos locais são bloqueados pelo nome antes da leitura. Binários e arquivos acima de 2 MiB exigem revisão, em vez de serem silenciosamente ignorados.

Padrões incluem chaves comuns de OpenAI/Anthropic, GitHub, AWS, Google, Slack, Stripe e Hugging Face, JWT, Bearer, chaves privadas, credenciais em URL, atribuições de secrets e caminhos de diretório pessoal. O relatório contém somente escopo, arquivo, linha e regra — nunca o valor encontrado. Não há exclusão geral de docs, examples, fixtures ou testes. Os poucos valores fictícios históricos dos mocks têm uma lista explícita de exceções exatas; tokens que correspondam aos padrões de provedores continuam bloqueados.

Limites: não é auditoria de dependências nem prova de ausência de secrets arbitrários/ofuscados. Ignorados, reflogs e objetos inalcançáveis não são inspecionados. Nome/e-mail de autor e mensagens de commit também precisam de revisão humana antes de torná-los públicos. Hooks e configurações Git existentes não foram alterados.

## Histórico local anterior, não incluído na distribuição limpa

A inspeção do checkout original de desenvolvimento encontrou caminhos pessoais em versões antigas de:

- `docs/ENVIRONMENT.md`, linha 3;
- `docs/V1_REPORT.md`, linha 154.

Esses blobs são alcançáveis no histórico local antigo; os arquivos atuais já usam referências portáveis. Nenhuma credencial foi identificada pelos padrões da varredura, e não há `.env` versionado nas árvores examinadas. Os caminhos não são reproduzidos neste relatório.

**Não publicar o histórico local antigo:** ele revelaria esses caminhos. A estratégia de distribuição é um histórico novo a partir do snapshot revisado, preservando o checkout original. A falha histórica do scanner se refere somente ao checkout antigo; um clone da distribuição limpa deve passar `security:check -- --history`. Não foi criada exceção para esconder achados.

## Distribuição do método sem o histórico privado

Para a primeira publicação autorizada, exporte somente arquivos do snapshot de código revisado para um checkout separado. Inicialize ali um histórico novo, sem copiar `.git`, `.env`, `projects/` (exceto `.gitkeep`), mídia, dependências ou temporários. Execute `security:check -- --history` também nesse checkout antes do push. O histórico local original deve continuar preservado; não reescreva nem force o envio.

As pendências históricas descritas acima se referem ao checkout original, não devem ser transportadas para a distribuição limpa. Revise também metadados de autoria do novo commit. Não reutilize automaticamente a identidade local de Git se ela expuser dados pessoais indesejados.

Uma publicação do método não configura MCPs nem transfere produções para outro computador. Nunca envie materiais de clientes para “demonstrar” o funcionamento. Para colaborar depois da primeira publicação, clone o repositório publicado em um checkout separado; não faça merge indiscriminado com o histórico privado antigo.

### Evidência da preparação anterior

Em 7 de outubro de 2026: `npm test` passou com 87 testes, incluindo seis testes do scanner; `npm run typecheck`, `npm run build`, `npm run format:check` e `npm run doctor` passaram. FFmpeg/FFprobe estão disponíveis; a API informa credencial presente sem mostrar valor, autenticação não verificada e geração desabilitada.

`npm run security:check`: PASS no checkout e índice. A varredura adicional `--history` registra somente os dois caminhos pessoais históricos descritos acima. Os mocks existentes continuam com valores visivelmente fictícios. Nenhuma chave real foi copiada para exemplos, fixtures, código ou logs. Dependências/build foram reinstalados/gerados para essas verificações e continuam ignorados pelo Git.
