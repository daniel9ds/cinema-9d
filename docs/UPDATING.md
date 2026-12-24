# Atualizar em outra máquina

Este guia se aplica a um clone de `https://github.com/daniel9ds/cinema-9d` com branch `main`. A instalação central pode ficar em `~/projetos/cinema-9d`; as referências podem permanecer em qualquer outra pasta.

## Pelo agente — recomendado

Cole no Codex/Claude:

```text
Atualize o método CINEMA 9D em ~/projetos/cinema-9d
usando https://github.com/daniel9ds/cinema-9d, branch main.

Inspecione o Git antes de alterar: diretório, remoto, branch,
HEAD e mudanças locais. Se houver alterações locais, histórico
divergente ou remoto diferente, preserve tudo e informe a situação.

Em clone limpo e compatível, faça git pull --ff-only origin main.
Depois execute npm ci, npm run typecheck, npm test,
npm run build, npm run format:check, npm run security:check -- --history
e npm run doctor. Leia o AGENTS.md e a documentação atualizados.

Preserve projects/, materiais, .env, credenciais, MCPs e locks.
Não use reset --hard, clean, stash automático ou force push.
Não faça migração de produção, geração paga, upload ou deploy.
Informe a versão, commit e resultados. Aguarde meu briefing.
```

O clone antigo não precisa ter nenhum comando novo instalado para receber essa instrução.

## Pelo terminal

Primeiro confira `git status --short`, `git remote -v` e `git branch --show-current` dentro da instalação. Se houver mudanças, remoto diferente ou branch diferente de `main`, use o agente para avaliar sem descartar arquivos.

Em clone limpo do repositório correto:

```bash
cd ~/projetos/cinema-9d &&
git pull --ff-only origin main &&
npm ci &&
npm run typecheck &&
npm test &&
npm run build &&
npm run format:check &&
npm run security:check -- --history &&
npm run doctor
```

`&&` interrompe a sequência na primeira falha. `--ff-only` impede criar um merge automático entre históricos divergentes. Não tente resolver divergência apagando o histórico ou a pasta de produções.

## Histórico antigo de desenvolvimento

O checkout original do desenvolvimento possui histórico privado diferente do histórico público. Um clone público normal pode receber `git pull --ff-only`; o checkout privado não deve receber reset/merge indiscriminado para fazê-lo parecer um clone. Nesse caso, mantenha a instalação existente e prepare um clone público separado, preservando produções e credenciais localmente. A escolha de transferir produções é uma ação separada.

## Depois da atualização

- Nova produção: `npm start`, ou “Cinema 9D: iniciar NOME” na conversa.
- Produção existente: `npm run cinema -- overview PROJETO`, depois siga a sessão/`resume` normais.
- Nenhum MCP é transferido ou configurado automaticamente por `git pull`.
- V1.0.2 acrescenta consultas e guias; não reescreve estados existentes nem preenche aprovações.

## Mudanças de mixagem, fala nativa e capa

- **Mixagem:** o volume de cada camada não muda mais quando outra entra ou sai. Um master refeito pode soar diferente do anterior; ouça antes de aprovar.
- **Mapa de som:** cada camada aceita `start` e `duration`, em segundos. Mapas antigos continuam válidos.
- **Capa:** `set-cover PROJETO --format 9:16 --file capa.png --by NOME --reason MOTIVO`, antes do master. Ela ocupa um único quadro, para servir de miniatura; o aplicativo de destino decide se a usa.
- **Compatibilidade:** projetos antigos abrem normalmente. Um projeto que use `speech_render`, `routing`, capa ou revisão de fala não abre em versões anteriores.
