# Operação e revisão — V1.0.2

Os comandos abaixo consultam arquivos locais. Não abrem sessão de Diretor, não executam `resume`, não alteram snapshots ou seleções, não consultam providers e não autorizam gastos. Podem ser usados enquanto outro Diretor possui a sessão.

## Resumo para retomar

```bash
npm run cinema -- overview PROJETO
```

Mostra a etapa atual, gates e pendências, situação da sessão, saídas registradas e custos. Use esse resumo antes de assumir a sessão e executar `resume`. O comando não rouba uma sessão nem imprime o UUID de outro Diretor. Um output VFX recente não significa master aprovado.

## Custos consolidados

```bash
npm run cinema -- cost-report PROJETO
```

Consolida os ledgers de produção, clonagem, prévia vocal e keyframes. Converte millicréditos para créditos apenas na soma dessa mesma unidade; não converte créditos em dinheiro. Valores monetários ficam separados por moeda. Distingue cotações, reservas, valores liquidados/contabilizados e pendências. Uma autorização sem operação registrada não comprova gasto zero nem gasto do teto: precisa de conferência se houve ação manual.

O relatório usa os valores reais registrados no ledger e aponta as evidências existentes. Não certifica por conta própria um recibo bancário ou débito do provider. Arquivos auxiliares de custos manuais não são somados automaticamente, para evitar duplicar um job já conciliado. Registre e concilie pelo contrato compatível; se o contrato não atender à operação manual, mantenha a pendência explícita.

## Antes da geração

```bash
npm run cinema -- preflight PROJETO
npm run cinema -- preflight PROJETO SHOT_001
```

Diagnóstico offline de integridade dos artefatos, etapa/gates, ações pendentes, preparação por shot e rota local. Mesmo sem bloqueios locais, o resultado mantém `dispatchAuthorized: false`: catálogo real, parâmetros aceitos, preço atual, autorização e claim continuam obrigatórios. Essa consulta não testa um modelo nem garante duração, câmera, identidade ou lip sync.

## Evidência de revisão por take

Copie o template `templates/shot-review.yaml` para um arquivo novo, por exemplo `qc/SHOT_001_review_v001.yaml`, dentro da produção. Preencha o caminho do take, seu SHA-256, escopo da revisão, evidências e decisão. Então:

```bash
npm run cinema -- check-review PROJETO SHOT_001 --file qc/SHOT_001_review_v001.yaml
```

Uma decisão de aceitar exige revisão do vídeo completo, verificações resolvidas, evidência dos itens aprovados e justificativa dos não aplicáveis. Uma folha de contato continua útil como revisão parcial; não deve ser descrita como avaliação integral de movimento/sincronismo. Se o arquivo do take mudar, a revisão anterior deve ser refeita sobre a nova versão.

Esse comando verifica o documento e a associação ao take. Não enxerga a cena, não ouve o áudio e não prova que a observação humana é verdadeira. O registro/seleção e os Human Gates permanecem nos comandos existentes sob a sessão do Diretor.

## Cortes, fala e marca

- Não remover pausas apenas por detecção de silêncio: confira o gesto e a intenção antes/depois de cada corte.
- Em plano-sequência, não introduzir cortes para encurtar pausas sem revisão da direção e autorização aplicável.
- Revisar nomes de pessoas, marcas e produtos com as fontes aprovadas; transcrição automática não é autoridade.
- Separar fidelidade vocal, texto correto, timing e sincronismo fonético.
- Antes de regenerar, documentar se a correção local é viável, qual recurso falta e se há nova despesa.
- Reutilizar uma receita VFX requer tracking/timing específicos por take; materiais de cliente não pertencem à biblioteca pública do método.
