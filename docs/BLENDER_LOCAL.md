# Blender local para VFX

O `BlenderVfxProvider` executa Blender localmente, sem API paga e sem escrever no
estado do pipeline. O MCP oficial do Blender é um transporte separado, operado
pelo host; este provider não simula nem encaminha ferramentas MCP.

Diagnóstico:

```bash
npm run blender:status
```

Render local a partir de uma descrição JSON validada:

```bash
npm run blender:render -- --project ID --scene cena.json \
  --director codex --session UUID
```

O render exige a sessão exata do Diretor ativo. Ele mantém o lock durante o
processo e registra a cena e a saída no histórico VFX próprio, com hashes e a
etapa de origem. Ele não altera os artefatos nem o status da etapa. Gates,
revisões e ações pagas pendentes bloqueiam o render.

O contrato aceita criação de primitivas e texto, importação de PNG/JPEG/WebP e
SVG, extrusão, materiais, luzes e keyframes de transformação. A saída é PNG
transparente ou GLB. Cada execução grava `scene_vNNN.json` e
`render_vNNN.{png|glb}` em `vfx/blender/`, sem sobrescrever versões anteriores.

PNG representa somente um still do frame corrente. Keyframes ficam preservados
no GLB; sequência animada e composição de vídeo ainda exigem um contrato futuro
explícito.

O processo usa argumentos diretos, sem shell, recusa symlinks e caminhos fora
da produção e executa apenas o runner versionado `scripts/blender-vfx.py`.
Tracking automático, rotoscopia, composição final e qualidade artística não são
inferidos nem prometidos por esse provider.

Resultados produzidos pelo MCP oficial podem ser anexados ao mesmo histórico
com `registerBlenderMcpVfx`. O registro exige `.blend`, PNG ou MP4 válido e um
recibo JSON local com `provider: "blender-mcp-official"`, o nome da ferramenta,
`observedAt` e `response.structuredContent.status: "ok"`; `response.isError`, se
presente, precisa ser `false`. Cena, output, recibo e vídeo-fonte opcional ficam
congelados por SHA-256, sem alterar o status da etapa.
