# Processo reutilizável — CINEMA 9D AI STUDIO

Este documento registra o método do Cinema 9D. Produções e clientes são dados privados, separados em `projects/`, e não fazem parte do código publicado. Nenhuma fotografia, voz, marca de cliente, asset ID ou custo de uma produção real é necessário para reutilizar o método.

## Fluxo padrão

Consulte `docs/OPERATIONS.md` para `overview`, `cost-report`, `preflight` e `check-review`. São diagnósticos locais; não substituem autorização/claim nem avaliação artística.

Briefing → referências → texto/voz e timing → keyframes e física → verificação técnica do provider → orçamento e aprovação → geração → QC → pós-produção local → rough cut → color → master.

Projetos sem fala dispensam os passos de voz/lip sync mediante registro do motivo. Projetos existentes continuam do checkpoint e conservam seus gates, contratos, versões e aprovações. Não reiniciar produção para aplicar este guia.

## Aprendizados convertidos em regras

| Momento | Regra do processo | Evidência exigida do operador |
| --- | --- | --- |
| Referências | Separar identidade, figurino, cena e marca; referência HTML não é imagem de entrada | Lista de arquivos e função de cada um |
| Planejamento | Planejar pós-produção antes de gerar: área livre, gesto, duração da sustentação e oclusões | Direção do shot e plano de composição |
| Voz | Medir áudio aprovado; não acelerar para encaixar; áudio de referência não prova voz idêntica na saída | Arquivo, duração e timeline de falas/pausas |
| Keyframes | Conferir escala, mãos, roupa, luz, cenário e trajetória possível | Revisão dos frames compatíveis com o provider |
| Provider | Confirmar modelo/versão, duração, resolução, referências e transporte; disponibilidade web não comprova MCP/API | Catálogo/parâmetros observados, data e uploads registrados |
| Dispatch | Uma chamada por claim; timeout/unknown exige conciliação | Ledger, autorização e job ou evidência observada |
| QC | Avaliar movimento real: paralaxe, perspectiva, contato com solo e continuidade | Vídeo revisado; distinguir amostragem de revisão integral |
| Lip sync | Avaliar fonemas, mandíbula, expressão e voz separadamente; passagem adicional só com problema identificado | Decisão de QC e orçamento específico, quando pago |
| Correção | Priorizar correção local; preservar take aproveitável, sem prometer corrigir qualquer defeito em pós | Proposta de correção e limite técnico |
| VFX | Compor marca oficial; Blender renderiza RGBA; ajustar tracking e timing para cada take | Cena, sequência, tracking e composição versionados |
| Finanças | Distinguir cotado, autorizado, contabilizado e débito comprovado, incluindo ações humanas na web | Recibo ou evidência de saldo atribuível ao job, sem credenciais |
| Entrega | Validar áudio, frames, duração exata, codec e resolução; revisão técnica não substitui aprovação estética | QC técnico e revisão humana da versão entregue |
| Cortes | Revisar gestos e intenção nas pausas antes de cortar silêncio | Trecho antes/depois do corte e decisão editorial |
| Transcrição | Conferir nomes de marcas/pessoas e termos do roteiro | Texto comparado com marca/roteiro aprovados |

## Materiais criados automaticamente

`npm start` e `new --from` usam o mesmo Diretor e inicializam:

- `briefing/production-process_v001.md`: checklist e decisões da produção;
- `qc/shot-review-template_v001.yaml`: roteiro de QC por shot/take;
- `briefing/external-cost-template_v001.yaml`: registro auxiliar de operação manual.

Os templates começam pendentes, sem evidência fictícia. São documentos de trabalho editáveis, não snapshots, aprovações ou novos Human Gates. Preserve versões preenchidas e registre conclusões pelos comandos oficiais; `.state/HEAD` continua sendo a autoridade. Os pacotes de especialistas orientam a leitura deste processo.

O núcleo já aplica locks, integridade de artefatos, preparação, aprovações e ledger. Os critérios visuais/sonoros deste guia dependem de avaliação real pelo Diretor/especialista; não foram implementados como detector automático de identidade, física ou sincronismo.

## Reuso e economia

Reutilize cenários Blender, geometria de marca autorizada, materiais, animações, stems de som e scripts locais. Não reutilize uma pessoa/voz de outro cliente sem permissão. Reaplique tracking por take: movimento de mão, câmera e tempo de entrada variam. Registre se usou tracking 2D ou solução 3D, e suas limitações.

O método não depende do preset, marca ou personagem de uma produção anterior. Os templates publicados são neutros. Preços e versões de modelos precisam de consulta atual; valores de um job anterior não são tabela de preços.

## Operação humana no painel

Se o usuário clicou em uma operação paga, não repita para obter recibo. Registre a ação e os dados disponíveis no template de conciliação, preserve o output e concilie no ledger compatível. Ausência de contrato/recibo continua como pendência explícita; não fabrique job ID nem marque teto autorizado como gasto real. Uma diferença de saldo só comprova aquela despesa se não houver outras operações concorrentes que expliquem a diferença.

## Fronteira da entrega

Arquivo existente, job concluído e testes passando não significam master aprovado. Use os termos **prévia**, **take para avaliação**, **correção local** ou **master aprovado** conforme o estado. Misturar SFX exige reencodificação do mix: preserve o timing vocal e não alegue bitstream idêntico. Uma tomada de duração ligeiramente diferente da solicitação deve ser informada e tratada, sem aceleração oculta.
