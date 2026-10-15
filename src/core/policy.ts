import type { ProjectConfig, Stage } from "./schema.js";

export function productionPolicy(config: ProjectConfig) {
  const common = [
    "continuidade",
    "mãos e boca",
    "física e flicker",
    "áudio e timing",
    "resolução e compressão",
  ];
  const modes = {
    rapid: {
      label: "Rápido",
      roughWidth: 640,
      roughHeight: 360,
      masterHeight: 720,
      focus: ["mensagem direta", "poucos planos", "revisão essencial"],
    },
    social: {
      label: "Social",
      roughWidth: 1280,
      roughHeight: 720,
      masterHeight: 1080,
      focus: [
        "gancho inicial",
        "áreas seguras de plataforma",
        "legibilidade mobile",
        "adaptação vertical",
      ],
    },
    advertising: {
      label: "Publicidade",
      roughWidth: 1280,
      roughHeight: 720,
      masterHeight: 1080,
      focus: ["fidelidade do produto", "marca", "CTA", "continuidade de arte"],
    },
    cinema: {
      label: "Cinema / Premium",
      roughWidth: 1920,
      roughHeight: 1080,
      masterHeight: 1080,
      focus: [
        "linguagem de lentes e luz",
        "performance",
        "continuidade por plano",
        "revisão visual completa",
      ],
    },
    custom: {
      label: "Personalizado",
      roughWidth: 1280,
      roughHeight: 720,
      masterHeight: 1080,
      focus: [config.customRules],
    },
  };
  return {
    ...modes[config.productionMode],
    qualityChecks: common,
    optionalPaidSteps:
      "Somente após autorização separada; nenhum modo habilita pagamentos.",
  };
}
/** Legacy claude settings remain readable; new projects use reviewer. */
export function reviewPolicy(config: ProjectConfig) {
  const policy = config.reviewer ?? {
    ...config.claude,
    host: "claude" as const,
  };
  const host =
    policy.host === config.active_director
      ? config.active_director === "claude"
        ? "codex"
        : "claude"
      : policy.host;
  return { ...policy, host };
}
export function requiresReview(config: ProjectConfig, stage: Stage): boolean {
  const review = reviewPolicy(config);
  return review.mode === "review"
    ? ["concept", "script", "rough_cut"].includes(stage)
    : review.mode === "selective" && review.stages.includes(stage);
}
export const requiresClaude = requiresReview;
