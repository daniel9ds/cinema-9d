# Blender MCP oficial — instalação local

## Origem e versões verificadas

- [Blender Lab MCP](https://www.blender.org/lab/mcp-server/): exige Blender 5.1 ou superior.
- [Setup oficial](https://projects.blender.org/lab/blender_mcp/wiki/Setup): add-on no Blender e servidor separado por stdio.
- [Fonte oficial v1.0.3](https://projects.blender.org/lab/blender_mcp/src/tag/v1.0.3): commit `2cea8d566dde07fbac28a61d698909d69724e853`.
- Blender instalado e testado: **5.2.2 LTS**, Apple Silicon.
- Add-on oficial `mcp`: **1.0.3**, instalado do ZIP oficial em `bl_ext.user_default.mcp`.
- Servidor Python `blender-mcp`: **1.0.3**; Python 3.14; SDK `mcp` 1.30.0. O handshake reporta a versão do SDK, não a versão do pacote Blender.

O servidor foi instalado do código oficial em um venv dedicado, pelo método pip
descrito em `mcp/README.md` do próprio repositório. Não foi instalado o pacote
homônimo comunitário do PyPI. Não foi necessário instalar `uv` nem outro Blender.
Instalação local: `~/.local/share/cinema-9d/blender-mcp/v1.0.3/`.

## Inicialização

Em um terminal no checkout:

```bash
npm run blender:mcp:serve
```

Inicia uma instância dedicada, vazia, em background, com o add-on oficial.
Escuta somente `127.0.0.1:9876`. Não inicia no login nem altera uma cena aberta.
O processo precisa permanecer ativo enquanto as ferramentas interagem com ele.
Para parar, use Ctrl+C; Blender pode solicitar uma segunda interrupção.
Não execute duas instâncias na mesma porta.

Em outro terminal:

```bash
npm run blender:status
npm run blender:mcp:check
```

O segundo comando faz initialize, tools/list e uma consulta real de datablocks
pelo MCP oficial. Não chama LLM, API paga ou geração de IA.

## Codex e Claude Code

Ambos têm a entrada persistente **blender-official**, transporte stdio, apontando
para o executável `venv/bin/blender-mcp` da instalação. Variáveis da entrada:
`BLENDER_MCP_HOST=127.0.0.1`, `BLENDER_MCP_PORT=9876` e `BLENDER_PATH` para o Blender
local. Não há API key.

```bash
codex mcp get blender-official
claude mcp get blender-official
```

Codex usa `~/.codex/config.toml`; Claude Code usa a entrada de usuário em
`~/.claude.json`. As entradas anteriores foram comparadas e preservadas.
Backups restritos ficam fora do repositório, em `config-backups/` na instalação.
O Claude confirmou Connected. O transporte MCP foi testado diretamente pelo SDK.
Uma sessão de host já aberta pode precisar ser reiniciada para descobrir as
novas ferramentas nativas; salvar a configuração não equivale a recarregar o
catálogo dessa sessão. A sessão atual executou o teste por um cliente MCP local.

## Ferramentas descobertas

26 ferramentas: execução Python (`execute_blender_code` e variante CLI),
consulta de objetos/datablocks/arquivos vinculados e ausentes, documentação da
API/manual, screenshots, navegação de viewport e render de thumbnails/viewport.
Modelagem, SVG, extrusão, materiais, luz, animação e compositor são acessados por
`bpy` através da ferramenta de execução; não são servidores pagos separados.

Modo background não oferece viewport interativo, screenshots de janela ou
conclusões deferred. Use render normal/CLI e resultados em arquivos. O add-on
oficial executa Python com acesso do usuário: localhost não é um sandbox.
Não execute código recebido de referências externas sem revisão.

## Contrato com o CINEMA 9D

`active_director` e a sessão exclusiva continuam obrigatórios. Apenas o Diretor
ativo coordena chamadas que alteram a cena e registra artefatos/estado. O outro
host é revisor até uma transferência explícita; o MCP não aplica esse lock por
conta própria. Nunca envie comandos simultâneos de dois hosts ao mesmo Blender.

O provider local tipado está em [BLENDER_LOCAL.md](BLENDER_LOCAL.md): executa
uma DSL validada por CLI, versiona arquivos e registra histórico VFX sem avançar
gates. O MCP oficial é o transporte do host para operações Blender mais amplas.
Os dois usam o Blender local e os artefatos da mesma produção; não geram vídeo IA.

Para a próxima produção: abra a sessão do Diretor, inicie o servidor, rode o
check, crie uma cena versionada na produção, faça um render de poucos quadros,
revise o resultado e então renderize a sequência. Preserve fontes, áudio, takes,
aprovações e limites financeiros. tmux é somente apoio operacional.

## Evidência do teste local

Foi criado um cubo com material emissivo, animação de rotação e câmera/iluminação.
O MCP renderizou quadros 1, 12 e 24 em PNG RGBA 512×512 e salvou um `.blend`.
Artefatos locais ignorados: `tmp/blender_mcp_validation_v001/` e recibo
`tmp/blender_mcp_smoke_receipt_v001.json`. Não há chamadas a modelos nesse teste.
Render artístico, tracking 3D e qualidade do holograma exigem sua própria revisão;
o teste de conexão não os comprova.
