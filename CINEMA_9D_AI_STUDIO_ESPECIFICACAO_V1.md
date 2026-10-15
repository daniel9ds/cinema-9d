# CINEMA 9D AI STUDIO — ESPECIFICAÇÃO V1

## Identidade do projeto

- **Nome do sistema:** CINEMA 9D AI STUDIO
- **Pasta local:** `cinema-9d`
- **Repositório GitHub:** `cinema-9d`

## Objetivo

Construir um sistema local de produção audiovisual com IA, operado principalmente pelo **Codex**, capaz de conduzir um projeto do briefing ao master final com linguagem profissional de cinema e publicidade.

O sistema deve funcionar como um **Diretor Geral / Orquestrador**, delegando responsabilidades a agentes especializados, utilizando MCPs, APIs e ferramentas locais conforme necessário.

O sistema deve priorizar:
- qualidade cinematográfica;
- consistência visual e narrativa;
- controle de custos;
- checkpoints humanos opcionais;
- versionamento;
- rastreabilidade das decisões;
- modularidade;
- possibilidade de usar Claude como revisor opcional;
- possibilidade de crescer depois para um sistema multi-provider completo.

---

# 1. PRINCÍPIO CENTRAL

O sistema não deve ser apenas um gerador de vídeo.

Ele deve executar uma cadeia profissional de produção:

1. Briefing
2. Conceito
3. Roteiro
4. Decupagem / Shot List
5. Direção de Fotografia
6. Storyboard / Keyframes
7. Referências
8. Personagens / Continuidade
9. Voz / Performance / Lip Sync
10. Escolha do modelo
11. Geração
12. Revisão / QC
13. Edição / Montagem
14. Sound Design / Foley / Música
15. Color / Finishing
16. Upscale opcional
17. Masterização / Exportações

O sistema deve sempre pensar em **produção plano a plano**, não em gerar um filme inteiro de uma vez.

---

# 2. PAPEL DO CODEX

O Codex será o **Diretor Geral e Executor Técnico**.

Responsabilidades:
- iniciar projetos;
- fazer perguntas de setup;
- criar estrutura de pastas;
- delegar tarefas para subagentes;
- ler e atualizar os arquivos de estado;
- usar MCPs;
- chamar APIs;
- executar ferramentas locais;
- controlar custos;
- coordenar FFmpeg;
- organizar versões;
- gerar rough cuts;
- gerar arquivos de timeline quando possível;
- pausar nos Human Gates configurados.

O Codex não deve assumir que toda etapa precisa de uma ferramenta paga.

Sempre deve preferir:
1. raciocínio local;
2. ferramentas já disponíveis;
3. MCP;
4. API;
5. regeneração;
6. upscale / finishing premium.

---

# 3. CLAUDE COMO OPCIONAL

Claude não será obrigatório.

Ele deve funcionar como **Segundo Diretor / Revisor Independente**.

Modos possíveis:

### Codex Only
Codex executa tudo.

### Codex + Claude Review
Claude revisa etapas selecionadas.

### Codex + Claude Selective
O usuário escolhe em quais etapas Claude entra.

Claude pode ser utilizado para:
- crítica de conceito;
- revisão de roteiro;
- análise de continuidade;
- segunda proposta criativa;
- análise de storyboard;
- análise de rough cut;
- sugestões de alternativas.

Claude nunca deve assumir o controle principal do pipeline sem solicitação do usuário.

---

# 4. HUMAN GATES

Human Gates devem ser opcionais e configuráveis por projeto.

Ao iniciar um projeto, perguntar:

## Modo de aprovação
1. Guiado
2. Semi-automático
3. Automático
4. Personalizado

### Guiado
Parar em todas as etapas importantes.

### Semi-automático
Parar em:
- conceito;
- storyboard;
- rough cut;
- master.

### Automático
Executar até o final respeitando orçamento e limites.

### Personalizado
Perguntar individualmente quais gates devem ser ativados.

Possíveis Human Gates:
- briefing aprovado;
- conceito aprovado;
- roteiro aprovado;
- decupagem aprovada;
- storyboard aprovado;
- personagem aprovado;
- voz aprovada;
- geração aprovada;
- rough cut aprovado;
- color aprovado;
- master final aprovado.

---

# 5. MODOS DE PRODUÇÃO

Ao iniciar um projeto, perguntar o nível desejado:

## RÁPIDO
Para peças simples e testes.

## SOCIAL
Para Reels, Shorts, TikTok, Stories.

## PUBLICIDADE
Para comerciais profissionais.

## CINEMA / PREMIUM
Para máxima qualidade.

## PERSONALIZADO
Usuário define regras.

---

# 6. CONTROLE DE CUSTO

O sistema deve controlar custos desde o início.

Perguntar:
- orçamento máximo do projeto;
- moeda;
- uso permitido de APIs pagas;
- limite de variações por plano;
- regeneração automática permitida ou não;
- upscale permitido ou não;
- Claude como revisão paga/opcional, quando aplicável;
- QC premium permitido ou não.

Exemplo:

```yaml
cost_control:
  currency: USD
  max_project_budget: 40
  require_confirmation_paid_api: true
  max_variations_per_shot: 2
  auto_regenerate: false
  upscale: selected_shots_only
  premium_qc: optional
```

O sistema nunca deve ultrapassar o orçamento configurado.

Antes de uma ação paga relevante, deve estimar o custo quando possível.

---

# 7. WIZARD INICIAL

Ao criar um novo projeto, conduzir o usuário por perguntas objetivas.

Perguntar:

- Nome do projeto
- Cliente
- Objetivo
- Produto / serviço
- Público
- Duração
- Formatos
- Plataformas
- Idioma
- Tem diálogo?
- Tem locução?
- Há atores/personagens?
- Há imagens reais?
- Há vídeos reais?
- Há identidade visual?
- Há referências?
- Há trilha de referência?
- Estilo desejado
- Nível da produção
- Orçamento máximo
- Human Gates
- Claude será usado?
- Entregas finais

Depois gerar:

```text
project.yaml
briefing.md
status.md
```

---

# 8. ESTRUTURA DE AGENTES

Criar agentes especializados.

## 00 — Diretor Geral
Coordena todo o fluxo.

## 01 — Diretor Criativo
Responsável por conceito, linguagem e tratamento.

## 02 — Roteirista
Responsável pelo roteiro.

## 03 — Diretor / Decupagem
Transforma roteiro em cenas e planos.

## 04 — Diretor de Fotografia
Define:
- lentes;
- distância focal;
- abertura;
- profundidade de campo;
- iluminação;
- contraste;
- composição;
- câmera;
- movimento;
- shutter;
- look.

## 05 — Storyboard / Keyframes
Cria ou organiza frames-chave.

## 06 — AI Video Supervisor
Decide qual modelo deve executar cada plano.

## 07 — Personagens / Continuidade
Controla:
- identidade;
- figurino;
- cabelo;
- maquiagem;
- acessórios;
- proporção;
- cenário;
- objetos;
- luz;
- continuidade entre planos.

## 08 — Performance / Voz / Lip Sync
Controla:
- interpretação vocal;
- timing;
- pausas;
- emoção;
- expressão facial;
- movimentos de cabeça;
- gestos;
- lip sync.

## 09 — Sound Designer
Controla:
- dialogue;
- ambience;
- Foley;
- SFX;
- impacts;
- transitions;
- música.

## 10 — Editor
Monta a timeline.

## 11 — Colorist / Finishing
Controla:
- correção;
- look;
- contraste;
- exposição;
- white balance;
- highlight roll-off;
- skin tones;
- grain;
- halation;
- finishing.

## 12 — Mastering
Responsável por:
- 16:9;
- 9:16;
- 1:1;
- codecs;
- bitrate;
- resolução;
- loudness;
- arquivos finais.

---

# 9. AI VIDEO SUPERVISOR

Este agente é crítico.

Ele nunca deve usar automaticamente o mesmo modelo em todos os planos.

Deve selecionar o motor com base nas características do shot.

Exemplo de lógica:

```text
performance humana dirigida
→ Runway Act-Two ou ferramenta equivalente

diálogo / áudio nativo / realismo
→ Veo ou modelo equivalente

movimento complexo / cena cinematográfica
→ Seedance

controle de câmera / visual comercial
→ Higgsfield Cinema Studio

personagem consistente
→ Soul / Soul ID / references

macro / produto
→ modelo que entregue melhor fidelidade

transformação de vídeo real
→ Luma / Kling / ferramenta equivalente
```

A lista de modelos deve ficar configurável em:

```text
config/models.yaml
```

---

# 10. HIGGSFIELD

Na V1, Higgsfield será o principal provider.

Usar:
- MCP para operação rápida;
- API para automação futura;
- Cinema Studio;
- Soul / Soul ID;
- Seedance;
- Kling;
- lipsync;
- voice;
- audio;
- relight / color quando fizer sentido.

Nunca depender obrigatoriamente apenas de um modelo.

---

# 11. VOZ E PERFORMANCE

Para cenas faladas:

## Ordem preferencial

1. texto aprovado
2. interpretação vocal
3. voz aprovada
4. performance corporal/facial
5. lip sync
6. take final

Evitar:
- gerar take final primeiro e tentar encaixar voz depois.

A voz deve servir como referência de:
- duração;
- ritmo;
- pausas;
- emoção;
- respiração;
- intenção.

Quando houver performance capture, áudio e atuação podem ser tratados como um bloco único.

---

# 12. STORYBOARD

Regra:

> Não iniciar a geração final de vídeo antes de os keyframes principais estarem aprovados quando o Human Gate de storyboard estiver ativo.

O storyboard serve para:
- validar composição;
- cenário;
- personagem;
- figurino;
- luz;
- lente;
- continuidade;
- direção de arte.

Isso reduz custo de geração.

---

# 13. DIREÇÃO DE FOTOGRAFIA

Os prompts devem ser tecnicamente coerentes.

Utilizar conceitos como:

## Shot Size
- ECU
- CU
- MCU
- medium shot
- cowboy
- full shot
- wide
- extreme wide

## Camera Angle
- eye level
- low angle
- high angle
- overhead
- OTS
- POV
- dutch

## Lens
- 18mm
- 24mm
- 35mm
- 50mm
- 85mm
- 100mm macro
- telephoto

## Aperture / DOF
- f/1.4
- f/1.8
- f/2
- f/2.8
- deep focus
- shallow depth of field

## Camera Motion
- static
- dolly in
- dolly out
- push-in
- pull-back
- truck
- arc
- orbit
- crane
- jib
- handheld
- steadicam
- tracking
- whip pan
- rack focus
- dolly zoom
- FPV

## Lighting
- key
- fill
- backlight
- negative fill
- practical light
- motivated light
- rim light
- volumetric haze
- soft side light

Evitar prompt poluído com buzzwords contraditórias.

---

# 14. ESTRUTURA DE PROJETO

Criar a pasta local e o repositório GitHub com o mesmo nome: `cinema-9d`.

Estrutura:

```text
cinema-9d/
│
├── AGENTS.md
├── CLAUDE.md
├── README.md
├── .env.example
├── .gitignore
│
├── config/
│   ├── models.yaml
│   ├── costs.yaml
│   ├── quality.yaml
│   └── workflow.yaml
│
├── agents/
│   ├── 00-director-general.md
│   ├── 01-creative-director.md
│   ├── 02-screenwriter.md
│   ├── 03-shot-director.md
│   ├── 04-cinematographer.md
│   ├── 05-storyboard.md
│   ├── 06-ai-video-supervisor.md
│   ├── 07-continuity.md
│   ├── 08-performance.md
│   ├── 09-sound-designer.md
│   ├── 10-editor.md
│   ├── 11-colorist.md
│   └── 12-mastering.md
│
├── knowledge/
│   ├── cinematography.md
│   ├── lenses.md
│   ├── lighting.md
│   ├── camera-movements.md
│   ├── prompting.md
│   ├── sound-design.md
│   ├── editing.md
│   ├── color.md
│   └── models.md
│
├── src/
│   ├── orchestrator/
│   │   └── director.ts
│   ├── providers/
│   │   ├── higgsfield.ts
│   │   ├── runway.ts
│   │   ├── veo.ts
│   │   └── elevenlabs.ts
│   └── media/
│       ├── ffmpeg.ts
│       ├── audio.ts
│       ├── upscale.ts
│       └── color.ts
│
├── templates/
│   ├── project.yaml
│   ├── shot.yaml
│   ├── character.yaml
│   ├── approval.yaml
│   └── status.md
│
└── projects/
```

---

# 15. ESTRUTURA DE CADA PRODUÇÃO

```text
projects/
└── NOME_DO_PROJETO/
    ├── project.yaml
    ├── status.md
    │
    ├── briefing/
    ├── references/
    ├── concept/
    ├── script/
    ├── shotlist/
    ├── storyboard/
    ├── characters/
    ├── voice/
    ├── shots/
    ├── renders/
    ├── audio/
    ├── edit/
    ├── color/
    └── masters/
```

---

# 16. VERSIONAMENTO

Nunca sobrescrever arquivos importantes.

Usar:

```text
SHOT_003/
├── v001.mp4
├── v002.mp4
├── v003.mp4
└── selected.json
```

Exemplo de `selected.json`:

```json
{
  "selected": "v002.mp4",
  "reason": "melhor expressão e continuidade",
  "approved_by": "human",
  "date": ""
}
```

Evitar nomes como:
- final-final.mp4
- final2.mp4
- final-agora-vai.mp4

---

# 17. ESTADO DO PROJETO

Cada produção precisa manter `status.md`.

Exemplo:

```text
✓ briefing
✓ conceito
✓ roteiro
✓ decupagem
▶ storyboard
○ personagens
○ voz
○ geração
○ edição
○ áudio
○ color
○ master
```

O sistema deve poder receber:

> continue o projeto X

e retomar exatamente do ponto correto.

---

# 18. CHECKPOINT / RESUME

Implementar estado persistente.

O Diretor Geral deve:
- identificar última etapa completa;
- identificar pendências;
- verificar Human Gate;
- verificar orçamento;
- continuar.

---

# 19. EDIÇÃO

Na V1 usar FFmpeg como ferramenta de automação.

FFmpeg deve ser capaz de:
- cortar;
- concatenar;
- normalizar;
- redimensionar;
- transcodificar;
- inserir áudio;
- criar fades;
- gerar proxies;
- gerar rough cuts;
- gerar masters.

O sistema deve tentar gerar:
- EDL;
- XML;
- FCPXML;
- outro formato compatível

quando fizer sentido para abertura posterior em:
- Premiere;
- DaVinci Resolve.

---

# 20. SOUND DESIGN

Organizar áudio em camadas:

```text
DIALOGUE
MUSIC
AMBIENCE
FOLEY
SFX
IMPACTS
TRANSITIONS
```

Evitar tratar áudio apenas como uma trilha musical.

---

# 21. COLOR

Criar dois níveis:

## AUTO COLOR
Incluído no pipeline.

Pode usar:
- ajustes locais;
- FFmpeg;
- LUT;
- ferramentas de IA;
- recursos do provider.

## COLOR PRO
Opcional.

Preparar material para DaVinci Resolve.

Não exigir DaVinci na V1.

---

# 22. UPSCALE / QC / RELIGHT

Devem ser opcionais.

Configurações:

```yaml
optional_steps:
  upscale: false
  premium_qc: false
  relight: false
  automatic_regeneration: false
```

O sistema deve permitir ativação seletiva por shot.

---

# 23. ROUGH CUT

Antes do finishing:

1. gerar rough cut;
2. apresentar status;
3. pausar se Human Gate estiver ativo;
4. só então seguir para finishing.

---

# 24. TMUX

tmux pode ser usado como camada operacional.

Não usar tmux como mecanismo principal de inteligência ou orquestração.

Sugestão:

```text
tmux session: cinema

window 1 → Codex
window 2 → Claude
window 3 → render/logs
window 4 → FFmpeg
window 5 → API/status
```

Subagentes devem preferencialmente ser coordenados pelo Codex.

---

# 25. MCP VS API

## MCP
Usar para:
- operação rápida;
- ferramentas expostas diretamente ao agente;
- prototipagem;
- Higgsfield.

## API
Usar para:
- automação;
- roteamento;
- scripts;
- orçamento;
- repetibilidade;
- pipeline.

A API não é instalada "no Codex" ou "no Claude".

SDKs e credenciais ficam no projeto.

---

# 26. PROVIDERS — ROADMAP

## V1
- Codex
- Higgsfield MCP
- FFmpeg
- estrutura multiagente
- Human Gates
- controle de custos
- versionamento

## V1.1
- Higgsfield API

## V1.2
- ElevenLabs

## V1.3
- Veo
- Runway

## V1.4
- outros providers relevantes

---

# 27. CONFIGURAÇÃO DE MODELOS

Criar `config/models.yaml`.

Exemplo:

```yaml
providers:

  higgsfield:
    enabled: true
    priority: 1

    models:
      cinema_studio:
        use_for:
          - cinematic_camera
          - commercial
          - controlled_lens

      seedance:
        use_for:
          - motion
          - cinematic_scene
          - complex_action

      soul:
        use_for:
          - character_consistency

  runway:
    enabled: false

  veo:
    enabled: false

  elevenlabs:
    enabled: false
```

---

# 28. PROMPT / COMANDO DE NOVO FILME

O sistema deve aceitar algo como:

```text
Crie uma nova produção chamada COC_Futuro_30s.

Briefing está em:
projects/COC_Futuro_30s/briefing/

Quero:
- comercial cinematográfico
- 30 segundos
- 16:9
- 9:16
- modo publicidade
- orçamento máximo: US$ 35
- Human Gates: conceito, storyboard, rough cut e master
- Claude como revisor apenas em roteiro e rough cut
```

O Diretor Geral deve conduzir o restante.

---

# 29. FUTUROS COMANDOS

Planejar suporte para:

```text
/new
/status
/brief
/concept
/script
/shotlist
/storyboard
/characters
/voice
/render
/review
/roughcut
/sound
/color
/upscale
/master
/resume
```

Não é obrigatório implementar todos na V1.

---

# 30. REGRAS DE QUALIDADE

O sistema deve sempre avaliar:

- coerência narrativa;
- continuidade;
- identidade do personagem;
- enquadramento;
- profundidade;
- luz;
- perspectiva;
- movimento;
- mãos;
- boca;
- expressão;
- física;
- flicker;
- deformações;
- áudio;
- timing;
- resolução;
- compressão.

Não regenerar automaticamente sem autorização se houver custo.

---

# 31. REGRAS DE SEGURANÇA DE PRODUÇÃO

Nunca:
- apagar material aprovado;
- sobrescrever take selecionado;
- gastar acima do orçamento;
- usar API paga sem permissão quando confirmação estiver ativa;
- alterar personagem aprovado sem registro;
- trocar modelo sem registrar;
- avançar um Human Gate ativo sem aprovação.

---

# 32. ENTREGÁVEIS DA V1

Ao concluir a implementação inicial, deve existir:

- estrutura do projeto;
- AGENTS.md;
- agentes especializados;
- wizard de novo projeto;
- Human Gates;
- estados;
- templates;
- config;
- Higgsfield MCP documentado;
- FFmpeg integrado;
- versionamento;
- rough cut;
- master básico;
- README com uso;
- exemplo de projeto demo.

---

# 33. PRIMEIRA MISSÃO DO CODEX

Após ler este arquivo:

1. Analise a especificação.
2. Não construa tudo de forma monolítica.
3. Proponha a arquitetura V1.
4. Informe dependências.
5. Verifique o ambiente atual.
6. Verifique se FFmpeg está instalado.
7. Verifique o MCP do Higgsfield disponível.
8. Crie a estrutura inicial.
9. Crie AGENTS.md.
10. Crie os agentes.
11. Crie os templates.
12. Crie o wizard de projeto.
13. Crie persistência de status.
14. Crie controle de custo.
15. Crie comandos mínimos.
16. Crie README.
17. Faça testes locais.
18. Não faça nenhuma chamada paga durante instalação/testes.
19. Ao terminar, apresente:
    - o que foi criado;
    - o que funciona;
    - o que ficou para V1.1;
    - como iniciar a primeira produção.

---

# 34. PRINCÍPIO FINAL

O objetivo não é criar "um gerador de vídeo".

O objetivo é criar um:

# CINEMA 9D AI STUDIO STUDIO

Um sistema de produção audiovisual profissional assistido por agentes, capaz de transformar briefing em filme final, com controle criativo humano, automação, rastreabilidade, custo controlado e possibilidade de evoluir continuamente.
