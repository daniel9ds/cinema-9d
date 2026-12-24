import type {
  Artifact,
  MonetaryPaidAction,
  PaidAction,
  ProjectState,
  Shot,
  Stage,
} from "./schema.js";
import { isProductionCreditAction } from "./production-costs.schema.js";
import { keyframeCreditLimit } from "./keyframe-costs.schema.js";
import { Store, verifyArtifacts } from "./storage.js";
import { currentStage } from "./workflow.js";
import { preparationIssues, routeShot } from "./preparation.js";

const pendingStatuses = new Set(["reserved", "submitted", "unknown"]);
const executedStatuses = new Set([
  "reserved",
  "submitted",
  "unknown",
  "settled",
]);

function evidencePaths(action: object): string[] {
  const value = action as Record<string, unknown>;
  const paths: string[] = [];
  const add = (candidate: unknown) => {
    if (candidate && typeof candidate === "object") {
      const path = (candidate as { path?: unknown }).path;
      if (typeof path === "string") paths.push(path);
    }
  };
  add(value.quoteEvidence);
  add(value.reconciliationEvidence);
  add(value.outputArtifact);
  return [...new Set(paths)].sort();
}

function actionSummary(action: object, ledger: string) {
  const value = action as Record<string, unknown>;
  return {
    ledger,
    id: value.id,
    kind: value.kind,
    shotId: value.shotId,
    status: value.status,
    evidencePaths: evidencePaths(action),
  };
}

function moneyGroups(state: ProjectState) {
  const actions = state.costs.filter(
    (action): action is Exclude<PaidAction, { costBasis: "credits" }> =>
      !isProductionCreditAction(action),
  );
  const currencies = new Map<
    string,
    {
      currency: string;
      budgetMinor: number | null;
      quotedMinor: number;
      approvedMinor: number;
      reservedMinor: number;
      actualMinor: number;
      availableMinor: number | null;
      overBudgetMinor: number | null;
    }
  >();
  for (const action of actions) {
    const group = currencies.get(action.currency) ?? {
      currency: action.currency,
      budgetMinor:
        action.currency === state.config.costControl.currency
          ? state.config.costControl.maxBudgetMinor
          : null,
      quotedMinor: 0,
      approvedMinor: 0,
      reservedMinor: 0,
      actualMinor: 0,
      availableMinor: null,
      overBudgetMinor: null,
    };
    if (action.status !== "cancelled") group.quotedMinor += action.amountMinor;
    if (action.approval && action.status !== "cancelled")
      group.approvedMinor += action.amountMinor;
    if (pendingStatuses.has(action.status))
      group.reservedMinor += action.amountMinor;
    if (action.status === "settled" && action.actualMinor !== undefined)
      group.actualMinor += action.actualMinor;
    currencies.set(action.currency, group);
  }
  if (!currencies.has(state.config.costControl.currency))
    currencies.set(state.config.costControl.currency, {
      currency: state.config.costControl.currency,
      budgetMinor: state.config.costControl.maxBudgetMinor,
      quotedMinor: 0,
      approvedMinor: 0,
      reservedMinor: 0,
      actualMinor: 0,
      availableMinor: null,
      overBudgetMinor: null,
    });
  return [...currencies.values()]
    .map((group) => ({
      ...group,
      availableMinor:
        group.budgetMinor === null
          ? null
          : group.budgetMinor - group.actualMinor - group.reservedMinor,
      overBudgetMinor:
        group.budgetMinor === null
          ? null
          : Math.max(0, group.actualMinor - group.budgetMinor),
    }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
}

function credits(state: ProjectState) {
  const production = state.costs.filter(isProductionCreditAction);
  const categories = [
    {
      ledger: "production",
      authorized: (
        state.productionAuthorizations ??
        (state.scopedProductionAuthorization
          ? [state.scopedProductionAuthorization]
          : [])
      ).reduce((sum, authorization) => sum + authorization.maxCredits, 0),
      actions: production.map((action) => ({
        status: action.status,
        quoted: action.quotedCredits,
        approved: action.approval ? action.quotedCredits : 0,
        actual: action.actualCredits,
      })),
    },
    {
      ledger: "voice_clone",
      authorized: state.scopedPreproductionAuthorization?.maxCredits ?? 0,
      actions: (state.preproductionCosts ?? []).map((action) => ({
        status: action.status,
        quoted: action.quotedCredits,
        approved: action.approval ? action.quotedCredits : 0,
        actual: action.actualCredits,
      })),
    },
    {
      ledger: "voice_preview",
      authorized:
        (state.scopedVoicePreviewAuthorization?.maxMillicredits ?? 0) / 1000,
      actions: (state.voicePreviewCosts ?? []).map((action) => ({
        status: action.status,
        quoted: action.quotedMillicredits / 1000,
        approved: action.approval ? action.quotedMillicredits / 1000 : 0,
        actual:
          action.actualMillicredits === undefined
            ? undefined
            : action.actualMillicredits / 1000,
      })),
    },
    {
      ledger: "keyframes",
      authorized: keyframeCreditLimit(state.keyframeAuthorization),
      actions: (state.keyframeCosts ?? []).map((action) => ({
        status: action.status,
        quoted: action.quotedCredits,
        approved: action.approval ? action.quotedCredits : 0,
        actual: action.actualCredits,
      })),
    },
  ].map((category) => ({
    ledger: category.ledger,
    authorized: category.authorized,
    quoted: category.actions
      .filter((action) => action.status !== "cancelled")
      .reduce((sum, action) => sum + action.quoted, 0),
    approved: category.actions
      .filter((action) => action.status !== "cancelled")
      .reduce((sum, action) => sum + action.approved, 0),
    reserved: category.actions
      .filter((action) => pendingStatuses.has(action.status))
      .reduce((sum, action) => sum + action.quoted, 0),
    actual: category.actions
      .filter((action) => action.status === "settled")
      .reduce((sum, action) => sum + (action.actual ?? 0), 0),
  }));
  return {
    unit: "credits" as const,
    note: "Créditos não são convertidos em moeda. Preview de voz é normalizado de millicredits para créditos.",
    authorized: categories.reduce(
      (sum, category) => sum + category.authorized,
      0,
    ),
    quoted: categories.reduce((sum, category) => sum + category.quoted, 0),
    approved: categories.reduce((sum, category) => sum + category.approved, 0),
    reserved: categories.reduce((sum, category) => sum + category.reserved, 0),
    actual: categories.reduce((sum, category) => sum + category.actual, 0),
    categories,
  };
}

function allActions(state: ProjectState) {
  return [
    ...state.costs.map((action) => ({ action, ledger: "production" })),
    ...(state.preproductionCosts ?? []).map((action) => ({
      action,
      ledger: "voice_clone",
    })),
    ...(state.voicePreviewCosts ?? []).map((action) => ({
      action,
      ledger: "voice_preview",
    })),
    ...(state.keyframeCosts ?? []).map((action) => ({
      action,
      ledger: "keyframes",
    })),
  ];
}

export function buildCostReport(state: ProjectState) {
  const actions = allActions(state);
  const missingActual = actions
    .filter(({ action, ledger }) => {
      if (action.status !== "settled") return false;
      if (ledger === "voice_preview")
        return (
          (action as { actualMillicredits?: number }).actualMillicredits ===
          undefined
        );
      if (
        ledger === "voice_clone" ||
        ledger === "keyframes" ||
        isProductionCreditAction(action as PaidAction)
      )
        return (
          (action as { actualCredits?: number }).actualCredits === undefined
        );
      return (action as MonetaryPaidAction).actualMinor === undefined;
    })
    .map(({ action, ledger }) => actionSummary(action, ledger));
  const authorizationsWithoutExecution = [
    ...(
      state.productionAuthorizations ??
      (state.scopedProductionAuthorization
        ? [state.scopedProductionAuthorization]
        : [])
    )
      .filter(
        (authorization) =>
          !state.costs.some(
            (action) =>
              isProductionCreditAction(action) &&
              action.scopeId === authorization.scopeId &&
              executedStatuses.has(action.status),
          ),
      )
      .map((authorization) => ({
        ledger: "production",
        kind: authorization.kind,
        scopeId: authorization.scopeId,
        shotId: authorization.shotId,
        authorized: authorization.maxCredits,
        unit: "credits",
        evidencePaths: [authorization.sourceBindingArtifact.path],
      })),
    ...(state.scopedPreproductionAuthorization &&
    !(state.preproductionCosts ?? []).some((action) =>
      executedStatuses.has(action.status),
    )
      ? [
          {
            ledger: "voice_clone",
            kind: "voice_clone",
            authorized: state.scopedPreproductionAuthorization.maxCredits,
            unit: "credits",
            evidencePaths: [] as string[],
          },
        ]
      : []),
    ...(state.scopedVoicePreviewAuthorization &&
    !(state.voicePreviewCosts ?? []).some((action) =>
      executedStatuses.has(action.status),
    )
      ? [
          {
            ledger: "voice_preview",
            kind: "voice_preview",
            authorized:
              state.scopedVoicePreviewAuthorization.maxMillicredits / 1000,
            unit: "credits",
            evidencePaths: [] as string[],
          },
        ]
      : []),
    ...(state.keyframeAuthorization &&
    !(state.keyframeCosts ?? []).some((action) =>
      executedStatuses.has(action.status),
    )
      ? [
          {
            ledger: "keyframes",
            kind: "storyboard_keyframes",
            authorized: keyframeCreditLimit(state.keyframeAuthorization),
            unit: "credits",
            evidencePaths: [] as string[],
          },
        ]
      : []),
  ];
  return {
    project: state.id,
    revision: state.revision,
    monetary: {
      unit: "minor currency units" as const,
      note: "Moedas permanecem separadas; cotação ou teto aprovado não é gasto real.",
      byCurrency: moneyGroups(state),
    },
    credits: credits(state),
    unreconciledActions: actions
      .filter(({ action }) => pendingStatuses.has(action.status))
      .map(({ action, ledger }) => actionSummary(action, ledger)),
    authorizationsWithoutExecution,
    missingActual,
    evidencePaths: [
      ...new Set(actions.flatMap(({ action }) => evidencePaths(action))),
    ].sort(),
    accountingNote:
      "Valores liquidados são contabilizados pelo ledger; recibo ou débito confirmado exige evidência externa atribuível ao job.",
  };
}

export async function costReport(store: Store, id: string) {
  return buildCostReport(await store.load(id));
}

function pendingDispatches(state: ProjectState) {
  return allActions(state)
    .filter(({ action }) => pendingStatuses.has(action.status))
    .map(({ action, ledger }) => actionSummary(action, ledger));
}

async function shotPreflight(
  state: ProjectState,
  directory: string,
  shot: Shot,
) {
  const issues: string[] = [];
  try {
    issues.push(...(await preparationIssues(state, directory, shot)));
  } catch (error) {
    issues.push(error instanceof Error ? error.message : String(error));
  }
  let route: Awaited<ReturnType<typeof routeShot>> | undefined;
  try {
    route = await routeShot(state, shot);
  } catch (error) {
    issues.push(
      `route: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (route && shot.route) {
    const available = [route, ...route.alternatives].some(
      (candidate) =>
        candidate.provider === shot.route?.provider &&
        candidate.model === shot.route?.model,
    );
    if (!available)
      issues.push(
        `route: ${shot.route.provider}/${shot.route.model} não está habilitada na configuração offline atual`,
      );
  }
  return {
    shotId: shot.id,
    ready: issues.length === 0,
    blockers: issues,
    route: route ? { provider: route.provider, model: route.model } : null,
  };
}

export async function preflightReport(
  store: Store,
  id: string,
  shotId?: string,
) {
  const state = await store.load(id);
  const directory = await store.dir(id);
  if (shotId && !state.shots.some((shot) => shot.id === shotId))
    throw Error(`Shot não encontrado: ${shotId}.`);
  const blockers: string[] = [];
  try {
    await verifyArtifacts(directory, state);
  } catch (error) {
    blockers.push(error instanceof Error ? error.message : String(error));
  }
  const stage = currentStage(state);
  if (!state.shots.length) blockers.push("Nenhum shot registrado.");
  const shots = await Promise.all(
    state.shots
      .filter((shot) => !shotId || shot.id === shotId)
      .map((shot) => shotPreflight(state, directory, shot)),
  );
  blockers.push(
    ...shots.flatMap((shot) =>
      shot.blockers.map((issue) => `${shot.shotId}: ${issue}`),
    ),
  );
  const gates = (
    Object.entries(state.stages) as [Stage, ProjectState["stages"][Stage]][]
  )
    .filter(([, value]) => value.status === "awaiting_approval")
    .map(([name]) => name);
  const reviews = (
    Object.entries(state.stages) as [Stage, ProjectState["stages"][Stage]][]
  )
    .filter(([, value]) => value.status === "awaiting_review")
    .map(([name]) => name);
  const dispatches = pendingDispatches(state);
  blockers.push(...gates.map((gate) => `Human Gate pendente: ${gate}.`));
  blockers.push(...reviews.map((review) => `Revisão pendente: ${review}.`));
  blockers.push(
    ...dispatches.map(
      (item) =>
        `Dispatch não conciliado: ${item.ledger}/${String(item.id)} (${String(item.status)}).`,
    ),
  );
  return {
    project: state.id,
    revision: state.revision,
    currentStage: stage ?? null,
    scope: shotId ?? "all",
    localReady: blockers.length === 0,
    dispatchAuthorized: false,
    blockers,
    gates,
    reviews,
    pendingDispatches: dispatches,
    shots,
    externalValidationRequired: [
      "validar catálogo e parâmetros atuais",
      "confirmar preço ou créditos atuais",
      "confirmar aprovação financeira explícita para a ação",
      "obter claim do Diretor ativo",
      "validar disponibilidade e resposta do provider",
    ],
    message:
      "Preflight somente leitura. Mesmo com validações locais satisfeitas, nenhum dispatch está autorizado sem validação externa de catálogo, preço, aprovação financeira, claim e provider.",
  };
}

function latestArtifacts(state: ProjectState, stage: Stage): string[] {
  return state.stages[stage].artifacts
    .map((artifact: Artifact) => artifact.path)
    .slice(-3);
}

export async function overviewReport(store: Store, id: string) {
  const state = await store.load(id);
  const stage = currentStage(state);
  const costs = buildCostReport(state);
  const pending = pendingDispatches(state);
  const gates = (
    Object.entries(state.stages) as [Stage, ProjectState["stages"][Stage]][]
  )
    .filter(([, value]) => value.status === "awaiting_approval")
    .map(([name]) => name);
  const reviews = (
    Object.entries(state.stages) as [Stage, ProjectState["stages"][Stage]][]
  )
    .filter(([, value]) => value.status === "awaiting_review")
    .map(([name]) => name);
  const nextCommands = pending.length
    ? [
        "Reconcilie cada ação pendente pelo comando específico do ledger; não repita o dispatch.",
      ]
    : gates.length
      ? gates.map(
          (gate) =>
            `npm run cinema -- approve ${id} ${gate} --by NOME --reason MOTIVO`,
        )
      : reviews.length
        ? reviews.map(
            (review) =>
              `npm run cinema -- complete-review ${id} ${review} --file ARQUIVO --executor HOST`,
          )
        : stage
          ? [
              `npm run cinema -- preflight ${id}`,
              `npm run cinema -- resume ${id} --director HOST --session UUID`,
            ]
          : [`npm run cinema -- status ${id}`];
  return {
    project: state.id,
    revision: state.revision,
    currentStage: stage ?? null,
    director: {
      host: state.director_session?.director ?? state.config.active_director,
      sessionOpen: state.director_session !== null,
    },
    gates,
    reviews,
    latestOutputs: {
      vfx: (state.vfxArtifacts ?? [])
        .slice(-3)
        .map((record) => record.output.path),
      master: latestArtifacts(state, "master"),
      takes: state.shots.flatMap((shot) =>
        shot.takes.slice(-3).map((take) => `shots/${shot.id}/${take.file}`),
      ),
    },
    costs: { monetary: costs.monetary, credits: costs.credits },
    pending: {
      gates,
      reviews,
      dispatches: pending,
      tasks: state.tasks
        .filter((task) => task.status === "pending")
        .map((task) => task.id),
    },
    nextCommands,
  };
}
