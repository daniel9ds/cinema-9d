# Entrada de referências no Higgsfield

Prioridade de execução: **MCP → API → interface web**, avaliada por operação.
Upload e geração são operações distintas. Usar upload REST não autoriza geração
REST nem converte créditos do painel em saldo da API.

## Contratos verificados em 11/10/2026

| Entrada | MCP de geração | Transferência de arquivo |
| --- | --- | --- |
| Caminho local no Mac | Não | Precisa de transporte antes da geração |
| UUID de mídia confirmada | Sim | Reutilizar o mesmo ID, com vínculo ao hash local |
| UUID de geração concluída | Sim | Pode referenciar resultado anterior |
| URL HTTPS autorizada | Sim | O servidor importa a imagem; guardar IDs preparados para não importar novamente |
| Base64 / data URL | Não documentado neste contrato | Não presumir suporte |
| Bytes de arquivo | Não no JSON de geração | Upload binário para URL assinada |

O catálogo MCP de `nano_banana_pro` expõe referências de imagem, proporção
9:16 e resolução 2k. `generate_image.params.medias` recebe várias entradas
`{ role: "image", value: UUID }`; o servidor mapeia o papel canônico.
O máximo de referências não foi informado por esse resultado de catálogo.
Uma cotação bem-sucedida não prova que as mídias foram aceitas na geração.

### MCP e o host atual

- `media_upload_and_confirm` está documentado para anexos enviados pelo usuário
  no chat. Um caminho arbitrário do Mac não equivale a um anexo do chat.
- `media_upload` + envio binário à URL assinada + `media_confirm` é o protocolo
  oficial de upload. As instruções desta exposição OpenAI direcionam esse fluxo
  a arquivos criados em `sandbox_exec`.
- `sandbox_exec` roda em Linux remoto, sem acesso à pasta local do Mac.
- Não tratar essa limitação do host como falta de suporte multirreferência do
  modelo. Não gerar sem as referências para contornar o problema.

### API

O [cliente oficial Python](https://github.com/higgsfield-ai/higgsfield-client/blob/main/src/higgsfield_client/http/client.py)
implementa `upload_file`: lê os bytes localmente, solicita
`POST https://api.higgsfield.ai/files/generate-upload-url` com `content_type`,
envia PUT à URL assinada com os `upload_headers` retornados e devolve `public_url`.
Não envia a chave da API ao armazenamento. Caminho local é entrada do cliente,
nunca um caminho que o servidor conseguiria abrir.

O adaptador local atual continua somente leitura para status; geração REST segue
bloqueada. Uma verificação autorizada isolada do endpoint de criação de slot
retornou **HTTP 401**, sem envio de bytes, em 11/10/2026. A presença de
`HF_API_KEY` não comprova autenticação. Não alterar credenciais automaticamente.
Não foi implementado fallback silencioso de geração.

### Fallback web

Somente após identificar a lacuna da integração direta. O seletor da extensão
recusou upload local por falta de permissão de URLs de arquivo; nenhum arquivo
foi transferido. Não contornar esse bloqueio. O usuário pode anexar as fotos no
chat, conceder a permissão solicitada ou fazer o upload manual na biblioteca.
A geração seguinte pode continuar por MCP usando os IDs confirmados.

## Correção arquitetural pendente

Adicionar um contrato de transporte separado do provider gerador, com descoberta
de capacidades do host, UUID/URL por SHA-256, estados uploading/unknown/confirmed,
timeout, validação HTTPS e de destinos, sem retry automático e sem logs de
credenciais ou URLs assinadas. Persistir sucesso antes de avançar ao próximo
arquivo e conciliar resultado desconhecido antes de reenviar. Arquivos originais
devem permanecer inalterados. Testar esse adaptador com mocks antes de uso real.

Não instalar SDK, ampliar permissões ou habilitar geração paga para diagnosticar
o upload. O registro financeiro de keyframes usa o Store e a sessão exclusiva:
autorizar fase, cotar, vincular referências, reservar, claim, chamar MCP uma vez,
registrar job e conciliar. A Fase B exige autorização separada.
