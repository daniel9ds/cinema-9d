# Ambiente e portabilidade — V1.0.1

## Requisitos

- macOS ou ambiente compatível com Node.js 22+, npm, Git, FFmpeg e FFprobe no `PATH`;
- checkout local acessado por caminho relativo, por exemplo `cd cinema-9d`;
- nenhum username, diretório pessoal ou prefixo de gerenciador de pacotes é requisito;
- Codex CLI e/ou Claude podem estar disponíveis como hosts, mas conta, licença e autenticação devem ser verificadas no próprio ambiente antes do uso.

Diagnóstico local:

```bash
npm ci
npm run doctor
npm run typecheck
npm test
npm run build
```

`doctor` resolve executáveis pelo `PATH`, verifica o ambiente local e distingue a ponte MCP de acesso direto pelo terminal. Não autentica conta Higgsfield, não consulta créditos e não gera mídia.

## Hosts

Codex, Claude e modo manual usam o mesmo estado persistente. Cada produção aceita somente um Diretor Geral e uma sessão de escrita por vez. A presença dos dois CLIs no computador não cria comunicação entre eles nem permite operação concorrente. tmux pode manter processos/logs, sem definir propriedade.

O runtime que abre a sessão deve fornecer suas próprias capacidades de subagentes e, quando aplicável, o transporte MCP. A ausência de um modelo auxiliar específico não muda o contrato: registre o executor real.

## Providers

Blender é um provider local de VFX. A instalação oficial Blender Lab e os comandos de inicialização/diagnóstico estão em [BLENDER_MCP.md](BLENDER_MCP.md). O provider tipado e suas limitações estão em [BLENDER_LOCAL.md](BLENDER_LOCAL.md). Não requer créditos, API key ou novas integrações de IA.

Higgsfield MCP permanece a integração real preparada para vídeo. Catálogo, disponibilidade e preço mudam e devem ser revalidados antes de produção. Higgsfield API fica restrita a configuração local e leitura de request existente; geração REST está desabilitada. Nenhuma instalação exige ElevenLabs, Veo, Runway ou Luma.

## Higiene

`.env`, dependências, build, produções geradas, temporários, `.DS_Store`, `__MACOSX/` e archives ficam fora do Git. Para compartilhar fonte, use um checkout limpo e `git archive`; não monte ZIP a partir de toda a pasta de trabalho.

## Evidência histórica do ambiente V1

Em 6 de outubro de 2026, a entrega V1 foi validada localmente com Node v24.21.0, npm 11.19.0, Git 2.55.0 e FFmpeg/FFprobe 8.1.2. Consultas de catálogo Higgsfield MCP somente leitura responderam. Nenhuma geração, upload, compra, mudança de credencial/MCP, deploy ou push ocorreu. Esse registro é histórico; reexecute os comandos acima no ambiente atual.

## Verificação V1.0.1

Os seis comandos pedidos (`test`, `typecheck`, `build`, `format:check`, `doctor`, `api:status`) passaram em 6 de outubro de 2026. Foram 58 testes, com mocks e FFmpeg local. O diagnóstico sanitizado informou credencial API presente, autenticação não verificada e geração desabilitada. Não foi feito request real nem alteração de credencial.

Demos históricas tiveram apenas os metadados de 22 pacotes de tarefas convertidos para caminhos relativos no hardening de 7/10; snapshots e mídia foram preservados. Novos pacotes usam base relativa; `resume` substitui tarefas pendentes legadas por arquivos novos. A suíte confirmou que uma produção pode mudar de pasta e continuar por outro host.
