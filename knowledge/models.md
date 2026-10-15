# Modelos e providers

O catálogo configurável fica em config/models.yaml. A disponibilidade efetiva depende das ferramentas expostas no runtime e de suas capacidades verificadas. Nomes de famílias no briefing são referências de intenção; não constituem tool IDs ou promessa de disponibilidade.

Roteamento por shot: performance humana dirigida → capacidade de performance; diálogo → áudio/lip sync apropriados; movimento complexo → coerência temporal e ação; publicidade → controle de câmera/produto; personagem recorrente → referências de identidade; transformação de vídeo → entrada de vídeo compatível. Features são normalizadas (`camera_motion`, `complex_body_motion`, `image_to_video`, `reference_heavy`, `human_performance`, `dialogue`, `lip_sync_critical`, `voice_clone_required`, `real_person_identity`, `realism_priority`, `facial_performance`, `character_consistency`) e avaliadas somente contra modelos habilitados/routable.

Na V1/V1.0.1, Higgsfield MCP é a integração principal preparada, acessível por transporte injetado no runtime do Diretor ativo. O CLI isolado não herda MCPs do host. Codex e Claude podem operar a mesma rota em sessões diferentes; a troca de host não muda provider, modelo ou parâmetros persistidos. Mocks são determinísticos e não representam geração real. Higgsfield API, ElevenLabs, Veo, Runway e Luma ficam desabilitados até integração futura.

Guardar decisão, capacidades exigidas, limitações, custo/cotação e versão de modelo quando fornecida. Não inventar preços nem converter créditos automaticamente. Timeout de chamada paga exige reconciliação, não nova tentativa cega.

`explain-route PROJETO SHOT` mostra candidatos, matches, conflitos, score, fallback e preparação pendente sem escrever estado nem acessar rede. É explicação do snapshot local, não prova de catálogo, preço, crédito, autenticação ou geração. Antes de cotar, confirme que as preparações do shot estão válidas; referência/identidade/texto/voz/performance/lip sync alterados invalidam downstream.
