import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import {
  GATES,
  STAGES,
  projectSchema,
  type ProjectConfig,
} from "./core/schema.js";

export type Ask = (question: string) => Promise<string>;
export interface WizardPrefill {
  name?: string;
  active_director?: "codex" | "claude" | "manual";
  duration?: number;
}
export const WIZARD_QUESTIONS = [
  "Nome do projeto",
  "Cliente",
  "Objetivo",
  "Produto / serviço",
  "Público",
  "Duração em segundos",
  "Formatos",
  "Plataformas",
  "Idioma",
  "Diálogo",
  "Locução",
  "Atores / personagens",
  "Imagens reais disponíveis",
  "Vídeos reais disponíveis",
  "Identidade visual",
  "Referências visuais",
  "Trilha de referência",
  "Estilo",
  "Nível de produção",
  "Orçamento máximo",
  "Moeda",
  "Permitir ações pagas",
  "Limite de variações por shot",
  "Regeneração automática",
  "Upscale",
  "QC premium",
  "Relight",
  "Human Gates",
  "Diretor Geral ativo",
  "Revisor opcional",
  "Entregas finais",
] as const;
export function moneyToMinor(value: string): number {
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(value.trim()))
    throw Error("Informe valor positivo com até duas casas decimais.");
  const [whole, decimal = ""] = value.trim().replace(",", ".").split(".");
  const n = Number(whole) * 100 + Number(decimal.padEnd(2, "0"));
  if (!Number.isSafeInteger(n)) throw Error("Valor fora do limite.");
  return n;
}
export async function wizard(
  ask: Ask,
  prefill: WizardPrefill = {},
): Promise<ProjectConfig> {
  const text = async (q: string, fallback = "") =>
    (await ask(`${q}${fallback ? ` [${fallback}]` : ""}: `)).trim() || fallback;
  const required = async (q: string): Promise<string> => {
    for (;;) {
      const v = await text(q);
      if (v) return v;
    }
  };
  const choice = async <T extends string>(
    q: string,
    values: readonly T[],
    fallback: T,
  ): Promise<T> => {
    for (;;) {
      const v = await text(`${q} (${values.join(" / ")})`, fallback);
      const numeric = Number(v);
      if (Number.isInteger(numeric) && numeric >= 1 && numeric <= values.length)
        return values[numeric - 1]!;
      if (values.includes(v as T)) return v as T;
    }
  };
  const yes = async (q: string, defaultYes = false) =>
    (await choice(q, ["s", "n"], defaultYes ? "s" : "n")) === "s";
  const num = async (
    q: string,
    fallback: number,
    max = 3600,
  ): Promise<number> => {
    for (;;) {
      const v = Number(await text(q, String(fallback)));
      if (Number.isFinite(v) && v > 0 && v <= max) return v;
    }
  };
  const list = async (q: string, fallback = ""): Promise<string[]> => [
    ...new Set(
      (await text(q + " (separados por vírgula)", fallback))
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
  // Gate mode comes first so the user defines collaboration before creative work.
  const approvalMode = await choice(
    "Como deseja trabalhar? 1 Guiado; 2 Semi-automático; 3 Automático; 4 Personalizado",
    ["guided", "semi", "automatic", "custom"],
    "semi",
  );
  const gates: (typeof GATES)[number][] = [];
  if (approvalMode === "custom")
    for (const gate of GATES)
      if (await yes(`Parar para aprovação em ${gate}?`)) gates.push(gate);
  const active_director =
    prefill.active_director ??
    (await choice(
      "Diretor Geral ativo",
      ["codex", "claude", "manual"],
      "codex",
    ));
  const name = prefill.name ?? (await required("Nome do projeto")),
    client = await text("Cliente"),
    objective = await required("Objetivo"),
    product = await text("Produto / serviço"),
    audience = await text("Público");
  const duration = prefill.duration ?? (await num("Duração em segundos", 30));
  let formats: string[];
  do {
    formats = await list("Formatos: 16:9, 9:16, 1:1", "16:9");
  } while (
    !formats.length ||
    formats.some((v) => !["16:9", "9:16", "1:1"].includes(v))
  );
  const platforms = await list("Plataformas", "YouTube"),
    language = await text("Idioma", "pt-BR"),
    dialogue = await yes("Tem diálogo?"),
    voiceover = await yes("Tem locução?"),
    characters = await text("Atores / personagens", "Nenhum"),
    realImages = await text(
      "Imagens reais disponíveis (caminhos ou descrição)",
      "Nenhuma",
    ),
    realVideos = await text(
      "Vídeos reais disponíveis (caminhos ou descrição)",
      "Nenhum",
    ),
    visualIdentity = await text("Identidade visual", "Não informada"),
    references = await text("Referências visuais", "Nenhuma"),
    musicReference = await text("Trilha de referência", "Nenhuma"),
    style = await text("Estilo desejado", "Natural");
  const productionMode = await choice(
    "Nível: 1 Rápido; 2 Social; 3 Publicidade; 4 Cinema / Premium; 5 Personalizado",
    ["rapid", "social", "advertising", "cinema", "custom"],
    "advertising",
  );
  const customRules =
    productionMode === "custom"
      ? await required("Regras de produção personalizadas")
      : "";
  let maxBudgetMinor: number;
  for (;;) {
    try {
      maxBudgetMinor = moneyToMinor(
        await text("Orçamento máximo (ex.: 100,00)", "0"),
      );
      break;
    } catch {}
  }
  let currency: string;
  do {
    currency = (await text("Moeda ISO (BRL, USD, EUR)", "BRL")).toUpperCase();
  } while (!/^[A-Z]{3}$/.test(currency));
  const allowPaid = await yes(
    "Permitir ações pagas mediante confirmação individual?",
  );
  let maxVariationsPerShot: number;
  do {
    maxVariationsPerShot = await num("Limite de variações por plano", 2, 100);
  } while (!Number.isInteger(maxVariationsPerShot));
  const autoRegenerate = await yes(
      "Permitir solicitar regeneração automática? Cada custo continuará exigindo confirmação",
    ),
    upscale = await yes("Permitir upscale seletivo?"),
    premiumQc = await yes("Permitir QC premium seletivo?"),
    relight = await yes("Permitir relight seletivo?");
  const reviewMode = await choice(
    "Revisão independente: 1 Desligada; 2 Padrão; 3 Seletiva",
    ["off", "review", "selective"],
    "off",
  );
  const reviewerHost =
    reviewMode === "off"
      ? active_director === "claude"
        ? "codex"
        : "claude"
      : await choice(
          "Host revisor (outro host ou manual)",
          (["codex", "claude", "manual"] as const).filter(
            (host) => host !== active_director,
          ),
          active_director === "claude" ? "codex" : "claude",
        );
  let reviewStages: string[] = [];
  if (reviewMode === "selective")
    do {
      reviewStages = await list(`Etapas de revisão: ${STAGES.join(", ")}`);
    } while (
      !reviewStages.length ||
      reviewStages.some((s) => !STAGES.includes(s as (typeof STAGES)[number]))
    );
  let deliverables: string[];
  do {
    deliverables = await list(
      "Entregas finais: MP4 H.264, EDL, JSON timeline",
      "MP4 H.264",
    );
  } while (
    !deliverables.length ||
    deliverables.some((d) => !["MP4 H.264", "EDL", "JSON timeline"].includes(d))
  );
  return projectSchema.parse({
    name,
    active_director,
    client,
    objective,
    product,
    audience,
    duration,
    formats,
    platforms,
    language,
    dialogue,
    voiceover,
    characters,
    realImages,
    realVideos,
    visualIdentity,
    references,
    musicReference,
    style,
    productionMode,
    customRules,
    costControl: {
      currency,
      maxBudgetMinor,
      allowPaid,
      maxVariationsPerShot,
      autoRegenerate,
      upscale,
      premiumQc,
      relight,
    },
    approvals: { mode: approvalMode, gates },
    reviewer: { host: reviewerHost, mode: reviewMode, stages: reviewStages },
    deliverables,
  });
}
export async function interactiveWizard(
  prefill: WizardPrefill = {},
): Promise<ProjectConfig> {
  const readline = createInterface({ input: stdin, output: stdout });
  try {
    return await wizard((q) => readline.question(q), prefill);
  } finally {
    readline.close();
  }
}
