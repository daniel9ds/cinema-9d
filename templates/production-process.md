# Processo de produção — CINEMA 9D AI STUDIO

Checklist operacional para o Diretor ativo e especialistas. Preencha com evidência e caminhos relativos. Este documento não substitui o estado, os Human Gates nem o ledger; marcar uma caixa não aprova uma etapa ou despesa.

## 1. Preparação antes do gasto

Consulta inicial: `npm run cinema -- overview PROJETO`. Antes do dispatch: `npm run cinema -- preflight PROJETO SHOT_001` e `npm run cinema -- cost-report PROJETO`. Nenhum desses diagnósticos autoriza uma chamada paga.

- [ ] Briefing completo: objetivo, público, duração, formatos, plataformas, idioma, personagens, identidade visual e entregas.
- [ ] Modo de colaboração, Diretor e sessão definidos; orçamento e limites confirmados.
- [ ] Referências separadas por identidade, figurino, cenário, movimento e marca; originais preservados.
- [ ] Pessoa real: autorização de uso e referências aprovadas conforme workflow.
- [ ] Character Sheet avaliado: HTML organiza referências; geração recebe mídia compatível, nunca HTML por presunção.
- [ ] Texto aprovado; áudio medido; pausas, gestos e câmera planejados pelo tempo real, sem acelerar a voz.
- [ ] Fotogramas inicial/final compatíveis em escala, anatomia, luz, figurino, arquitetura e trajetória.
- [ ] Planejamento de pós-produção: superfície/gesto, tempo de sustentação, área livre para marca e método de tracking/oclusão.
- [ ] Integração real verificada: MCP → API habilitada → web. Não contornar API bloqueada.
- [ ] Modelo/versão, duração, resolução, referências, transporte de assets e first/last frame verificados com evidência atual.
- [ ] Uploads registrados por arquivo/hash/asset ID; reutilizar existentes, sem enviar caminhos locais como se fossem URLs públicas.
- [ ] Custos separados: imagens, voz, vídeo, performance, lip sync e pós; teto não confundido com débito.
- [ ] Aprovação do escopo e claim do ledger antes da chamada única; sem retry/regeneração automáticos.

| Função da referência | Arquivo relativo | Asset ID, se enviado | Aprovação/evidência |
| -------------------- | ---------------- | -------------------- | ------------------- |
| Identidade           | A preencher      | A preencher          | Pendente            |
| Figurino             | A preencher      | A preencher          | Pendente            |
| Keyframe de cena     | A preencher      | A preencher          | Pendente            |
| Voz                  | A preencher      | A preencher          | Pendente            |

## 2. Revisão do take antes de gastar novamente

- [ ] Identidade e figurino consistentes; mãos/anatomia naturais.
- [ ] Escala e contato com o solo/sombras coerentes.
- [ ] Câmera conferida pela imagem: paralaxe/perspectiva e trajetória; aproximação do personagem não comprova dolly.
- [ ] Continuidade conferida no vídeo completo; amostras isoladas não comprovam movimento ou lip sync.
- [ ] Cortes de silêncio revisados visualmente: não interromper gestos ou intenção; preservar plano-sequência quando exigido.
- [ ] Nomes de marcas/pessoas/produtos conferidos no roteiro aprovado; transcrição automática corrigida com evidência.
- [ ] Voz: timbre/texto/interpretação; áudio de referência não garante reprodução idêntica.
- [ ] Lip sync: fonemas, mandíbula, expressões, pausas e olhar. Movimento de boca sozinho não comprova sincronismo.
- [ ] Separar: aceitar take, corrigir localmente, aplicar lip sync adicional ou pedir regeneração com nova autorização.
- [ ] Registrar limitações e selecionar explicitamente a versão; não promover take apenas porque o job terminou.

Use `qc/shot-review-template_v001.yaml` como roteiro de revisão por shot; produza uma cópia versionada preenchida. A avaliação é do Diretor/especialista, não um detector visual automático.

Valide a associação da revisão ao take e o preenchimento com `npm run cinema -- check-review PROJETO SHOT_001 --file qc/SHOT_001_review_v001.yaml`. Resultado válido não aprova Human Gates e não comprova a veracidade da avaliação humana.

## 3. Pós-produção e entrega

- [ ] Priorizar marca oficial em composição; não pedir ao gerador para inventar tipografia.
- [ ] Blender para geometria/material/animação; RGBA para composição local. Reutilizar o efeito, ajustar tracking e timing por take.
- [ ] Registrar se tracking é 2D ou solução 3D; verificar deslizamento, perspectiva, oclusão e legibilidade.
- [ ] Som em camadas; preservar texto/timing vocal; medir picos e conferir a escuta do mix.
- [ ] Distinguir áudio copiado sem alteração de mix reencodificado; não declarar igualdade de bits depois de mixar.
- [ ] Rough cut aprovado conforme gates antes de color/master.
- [ ] Conferir codec, dimensões, FPS, duração real, quadros, sincronismo e reprodução completa. Não arredondar duração sem informar.
- [ ] Fontes e versões anteriores intactas; registrar outputs, hashes, executor e pendências.
- [ ] Conciliação completa, inclusive cliques manuais. Item sem recibo continua pendente; nunca somar teto como gasto confirmado.
- [ ] Revisão artística final e entrega identificada como prévia ou master conforme estado real.

## Registro de decisões

| Decisão     | Evidência/arquivo | Responsável   | Limitação ou próximo passo |
| ----------- | ----------------- | ------------- | -------------------------- |
| A preencher | A preencher       | Diretor ativo | Pendente                   |
