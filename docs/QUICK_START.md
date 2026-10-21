# Começar uma produção

Já tem a instalação? Veja [como atualizar com segurança](UPDATING.md). Para retomar uma produção, comece com `npm run cinema -- overview PROJETO`.

## Instalação, uma vez por computador

Na pasta clonada do método:

```bash
cd cinema-9d
npm ci
npm run doctor
```

Node.js22+ e FFmpeg/FFprobe são necessários. Blender é opcional para VFX. Higgsfield MCP precisa estar conectado ao host que realizará operações reais; o CLI não herda MCP e não gera sozinho. A API REST não é necessária ao início e permanece com geração bloqueada. Não copie o `.env` de outra pessoa.

## Comando curto no terminal

```bash
npm start
```

Abre o wizard. Human Gates é a primeira pergunta. Para já informar nome, duração e Diretor:

```bash
npm start -- --name "Meu Comercial" --duration 10 --director codex
```

Para Claude use `--director claude`; para operação humana, `manual`. Os campos fornecidos não são perguntados novamente. O restante do briefing continua sendo coletado, evitando presumir voz, identidade, orçamento ou aprovação.

O comando cria uma pasta em `projects/`, arquivos de briefing/estado e os guias do processo. Não faz upload, geração, compra, deploy ou push. O padrão mantém chamadas pagas desabilitadas e orçamento zero; qualquer mudança continua sujeita às regras de autorização.

### Reutilizar um briefing

Copie `examples/new-project.yaml`, ajuste os dados e use:

```bash
npm start -- --from meu-briefing.yaml --name "Outra Produção"
```

Nome existente é recusado sem sobrescrever. Execução sem terminal interativo exige `--from`. Uma saída inválida deve ser corrigida no briefing, sem remover locks nem reaproveitar pastas como se fossem novas.

## Comando curto na conversa com o Diretor

Abra este repositório no Codex ou Claude Code e diga:

> Cinema 9D: iniciar Meu Comercial

Pode acrescentar o briefing na mesma mensagem:

> Cinema 9D: iniciar Meu Comercial. Vídeo vertical de 10 segundos para apresentar um produto. Tenho fotos e a marca. Quero trabalhar em modo semi-automático.

É uma convenção de conversa documentada em `AGENTS.md`/`CLAUDE.md`, não um comando de slash instalado globalmente. O host lê o processo, aproveita o que já foi informado e pergunta apenas o que falta. Depois cria a produção pelo CLI, respeitando os contratos existentes. Nunca interpreta essa frase como aprovação de gasto.

## Continuar e encerrar

Ao criar, o CLI retorna a identidade da sessão e o próximo comando completo. O host deve conservar essa identidade apenas na sessão operacional. Não abra outra sessão sobre a recém-criada.

Para terminar o trabalho da sessão:

```bash
npm run cinema -- director-close PROJETO --director codex --session UUID_RETORNADO
```

Na próxima sessão, diga **“continue o projeto PROJETO”**. O host verifica a situação, abre a sessão com `director-open` quando estiver livre e usa `resume`. Se já existir outra sessão, não a rouba nem remove o lock. Para consulta sem escrita:

```bash
npm run cinema -- status PROJETO
```

## Usar em outro computador ou cliente

Compartilhe o repositório do método. As produções em `projects/`, credenciais, modelos pessoais e mídia não são publicadas. Conectar um MCP em um computador não o configura automaticamente no outro. Cada produção nova recebe seu próprio estado, orçamento e referências.

Veja [o processo de produção](PRODUCTION_PROCESS.md) e a [configuração opcional do Blender](BLENDER_MCP.md).
