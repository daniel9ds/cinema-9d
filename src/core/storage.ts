import { validateState } from "./validation.js";
import { keyframeCreditLimit } from "./keyframe-costs.schema.js";
import { isProductionCreditAction } from "./production-costs.schema.js";
import { constants } from "node:fs";
import {
  mkdir,
  readFile,
  writeFile,
  rename,
  open,
  lstat,
  realpath,
  copyFile,
  readdir,
  unlink,
} from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { stringify } from "yaml";
import {
  STAGES,
  LABELS,
  projectSchema,
  type ProjectConfig,
  type ProjectState,
  type Artifact,
  type DirectorHost,
  type DirectorIdentity,
  type Stage,
} from "./schema.js";

export const hash = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
export const fingerprint = (value: unknown) => hash(JSON.stringify(value));
export const now = () => new Date().toISOString();
export function slug(name: string): string {
  const id = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!id || id.length > 100) throw Error("Nome de projeto inválido.");
  return id;
}
export function validId(id: string): void {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(id))
    throw Error("Identificador de projeto inválido.");
}
export async function safePath(
  root: string,
  relative: string,
): Promise<string> {
  if (path.isAbsolute(relative) || relative.split(/[\\/]/).includes(".."))
    throw Error("Caminho fora do projeto.");
  const base = path.resolve(root),
    full = path.resolve(base, relative);
  if (full !== base && !full.startsWith(base + path.sep))
    throw Error("Caminho fora do projeto.");
  let cursor = base;
  for (const part of [
    "",
    ...path.relative(base, full).split(path.sep).filter(Boolean),
  ]) {
    if (part) cursor = path.join(cursor, part);
    try {
      if ((await lstat(cursor)).isSymbolicLink())
        throw Error("Symlink não permitido na árvore do projeto.");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
  }
  return full;
}
export async function exclusiveWrite(
  file: string,
  data: string | Buffer,
): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const h = await open(file, "wx", 0o600);
  try {
    await h.writeFile(data);
    await h.sync();
  } finally {
    await h.close();
  }
}
async function atomicWrite(file: string, data: string): Promise<void> {
  const tmp = file + "." + randomUUID() + ".tmp";
  await exclusiveWrite(tmp, data);
  await rename(tmp, file);
}
export class Store {
  readonly root: string;
  private readonly initialIdentity?: DirectorIdentity;
  private readonly identities = new Map<string, DirectorIdentity>();
  private readonly released = new Set<string>();
  constructor(
    root = process.env.CINEMA_PROJECTS_DIR || path.resolve("projects"),
    identity?: DirectorIdentity,
  ) {
    this.root = path.resolve(root);
    if (
      identity &&
      (!identity.session.match(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      ) ||
        !["codex", "claude", "manual"].includes(identity.director))
    )
      throw Error("Identidade de Diretor inválida.");
    this.initialIdentity = identity ? { ...identity } : undefined;
  }
  getIdentity(id: string): DirectorIdentity | undefined {
    if (this.released.has(id)) return undefined;
    const identity = this.identities.get(id) ?? this.initialIdentity;
    return identity ? { ...identity } : undefined;
  }
  async dir(id: string): Promise<string> {
    validId(id);
    await mkdir(this.root, { recursive: true });
    if ((await lstat(this.root)).isSymbolicLink())
      throw Error("Raiz de projetos não pode ser symlink.");
    return safePath(this.root, id);
  }
  async load(id: string): Promise<ProjectState> {
    const dir = await this.dir(id);
    const head = (
      await readFile(await safePath(dir, ".state/HEAD"), "utf8")
    ).trim();
    if (!/^\d{8}$/.test(head)) throw Error("HEAD de projeto inválido.");
    const s = validateState(
      JSON.parse(
        await readFile(
          await safePath(dir, `.state/revisions/${head}.json`),
          "utf8",
        ),
      ),
    );
    if (s.schemaVersion !== 1 || s.id !== id || s.revision !== Number(head))
      throw Error("Estado incompatível ou inválido.");
    return s;
  }
  async create(input: unknown): Promise<ProjectState> {
    const config = projectSchema.parse(input),
      id = slug(config.name),
      dir = await this.dir(id);
    if (
      this.initialIdentity &&
      this.initialIdentity.director !== config.active_director
    )
      throw Error(
        `Diretor solicitado (${config.active_director}) não corresponde à identidade do Store (${this.initialIdentity.director}).`,
      );
    const identity: DirectorIdentity = this.initialIdentity ?? {
      director: config.active_director,
      session: randomUUID(),
    };
    await mkdir(dir);
    for (const folder of [
      ".state/revisions",
      "briefing",
      "references",
      "concept",
      "script",
      "shotlist",
      "cinematography",
      "storyboard",
      "characters",
      "voice",
      "people",
      "shots",
      "renders",
      "audio",
      "edit",
      "color",
      "masters",
      "tasks",
      "bridge",
      "qc",
      "upscale",
    ])
      await mkdir(path.join(dir, folder), { recursive: true });
    for (const layer of [
      "DIALOGUE",
      "MUSIC",
      "AMBIENCE",
      "FOLEY",
      "SFX",
      "IMPACTS",
      "TRANSITIONS",
    ])
      await mkdir(path.join(dir, "audio", layer));
    const state: ProjectState = {
      schemaVersion: 1,
      id,
      revision: 1,
      createdAt: now(),
      updatedAt: now(),
      config,
      director_session: { ...identity, openedAt: now() },
      stages: Object.fromEntries(
        STAGES.map((s) => [s, { status: "pending", artifacts: [] }]),
      ) as unknown as ProjectState["stages"],
      shots: [],
      tasks: [],
      costs: [],
      events: [{ at: now(), type: "created", detail: "Produção criada" }],
    };
    await this.save(dir, state);
    this.identities.set(id, { ...identity });
    this.released.delete(id);
    return state;
  }
  private async save(dir: string, state: ProjectState): Promise<void> {
    const revisions = await readdir(await safePath(dir, ".state/revisions"));
    const highest = Math.max(
      0,
      ...revisions
        .filter((f) => /^\d{8}\.json$/.test(f))
        .map((f) => Number(f.slice(0, 8))),
    );
    state.revision = Math.max(state.revision, highest + 1);
    const rev = String(state.revision).padStart(8, "0");
    await exclusiveWrite(
      await safePath(dir, `.state/revisions/${rev}.json`),
      JSON.stringify(state, null, 2) + "\n",
    );
    await atomicWrite(await safePath(dir, ".state/HEAD"), rev + "\n");
    await this.projectViews(dir, state);
  }
  private async projectViews(dir: string, state: ProjectState): Promise<void> {
    await atomicWrite(
      await safePath(dir, "project.yaml"),
      stringify(state.config),
    );
    await atomicWrite(await safePath(dir, "status.md"), statusText(state));
    for (const person of state.people ?? []) {
      const file = await safePath(
        dir,
        `people/${person.profile.id}/person.yaml`,
      );
      await mkdir(path.dirname(file), { recursive: true });
      await atomicWrite(file, stringify(person.profile));
    }
    for (const shot of state.shots) {
      const selection = shot.selectionHistory.at(-1);
      const file = await safePath(dir, `shots/${shot.id}/selected.json`);
      await mkdir(path.dirname(file), { recursive: true });
      await atomicWrite(
        file,
        JSON.stringify(
          shot.selected && selection
            ? {
                selected: shot.selected,
                reason: selection.reason,
                approved_by: selection.by,
                date: selection.at,
              }
            : {
                selected: null,
                reason: "Nenhum take selecionado nesta revisão",
              },
          null,
          2,
        ),
      );
    }
  }
  async transaction<T>(
    id: string,
    fn: (state: ProjectState, dir: string) => Promise<T> | T,
  ): Promise<T> {
    return this.withLock(id, async (state, dir) => {
      const identity = this.getIdentity(id);
      if (!identity || !sameIdentity(identity, state.director_session))
        throw Error(
          "Escrita recusada: a sessão deste Store não é o Diretor ativo do projeto.",
        );
      this.identities.set(id, { ...identity });
      const activeDirector = state.config.active_director;
      const directorSession = JSON.stringify(state.director_session);
      const result = await fn(state, dir);
      if (
        state.config.active_director !== activeDirector ||
        JSON.stringify(state.director_session) !== directorSession
      )
        throw Error(
          "A propriedade do Diretor só pode mudar por acquireDirector/releaseDirector.",
        );
      await this.commit(dir, state);
      return result;
    });
  }
  async acquireDirector(
    id: string,
    director: DirectorHost,
  ): Promise<DirectorIdentity> {
    if (!(["codex", "claude", "manual"] as string[]).includes(director))
      throw Error("Diretor inválido.");
    if (this.initialIdentity && this.initialIdentity.director !== director)
      throw Error("A identidade do Store pertence a outro Diretor.");
    return this.withLock(id, async (state, dir) => {
      if (state.director_session)
        throw Error(
          `Projeto já possui Diretor ativo: ${state.director_session.director}.`,
        );
      const identity: DirectorIdentity = { director, session: randomUUID() };
      state.config.active_director = director;
      state.director_session = { ...identity, openedAt: now() };
      state.events.push({
        at: now(),
        type: "director_acquired",
        detail: `Diretor ativo: ${director}`,
      });
      await this.commit(dir, state);
      this.identities.set(id, { ...identity });
      this.released.delete(id);
      return { ...identity };
    });
  }
  async releaseDirector(id: string): Promise<void> {
    await this.withLock(id, async (state, dir) => {
      const identity = this.getIdentity(id);
      if (!identity || !sameIdentity(identity, state.director_session))
        throw Error(
          "Encerramento recusado: somente a sessão exata do Diretor ativo pode liberar o projeto.",
        );
      if (
        state.costs.some((action) =>
          ["reserved", "submitted", "unknown"].includes(action.status),
        ) ||
        (state.preproductionCosts ?? []).some((action) =>
          ["reserved", "submitted", "unknown"].includes(action.status),
        ) ||
        (state.voicePreviewCosts ?? []).some((action) =>
          ["reserved", "submitted", "unknown"].includes(action.status),
        ) ||
        (state.keyframeCosts ?? []).some((action) =>
          ["reserved", "submitted", "unknown"].includes(action.status),
        )
      )
        throw Error(
          "Encerramento recusado: há ação paga reservada, enviada ou com resultado desconhecido.",
        );
      state.director_session = null;
      state.events.push({
        at: now(),
        type: "director_released",
        detail: `Sessão encerrada: ${identity.director}`,
      });
      await this.commit(dir, state);
      this.identities.delete(id);
      this.released.add(id);
    });
  }
  private async commit(dir: string, state: ProjectState): Promise<void> {
    state.revision++;
    state.updatedAt = now();
    validateState(state);
    await this.save(dir, state);
  }
  private async withLock<T>(
    id: string,
    fn: (state: ProjectState, dir: string) => Promise<T>,
  ): Promise<T> {
    const dir = await this.dir(id),
      recoveryLock = await safePath(dir, ".state/RECOVERY_LOCK"),
      lock = await safePath(dir, ".state/LOCK");
    try {
      await lstat(recoveryLock);
      throw Error("Projeto em recuperação de lock; tente novamente depois.");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    let handle;
    try {
      handle = await open(lock, "wx", 0o600);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST")
        throw Error(
          "Projeto em uso ou lock de execução interrompida. Consulte recover-lock.",
        );
      throw e;
    }
    try {
      await handle.writeFile(
        JSON.stringify({ pid: process.pid, hostname: hostname(), at: now() }),
      );
      const state = await this.load(id);
      return await fn(state, dir);
    } finally {
      await handle.close();
      await unlink(lock);
    }
  }
  async recoverLock(id: string): Promise<void> {
    const dir = await this.dir(id);
    const lock = await safePath(dir, ".state/LOCK");
    const recoveryLock = await safePath(dir, ".state/RECOVERY_LOCK");
    let recoveryHandle;
    try {
      recoveryHandle = await open(recoveryLock, "wx", 0o600);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST")
        throw Error("Recuperação de lock já está em andamento.");
      throw e;
    }
    try {
      await recoveryHandle.writeFile(
        JSON.stringify({ pid: process.pid, hostname: hostname(), at: now() }),
      );
      const entry = JSON.parse(await readFile(lock, "utf8"));
      if (typeof entry.hostname !== "string" || entry.hostname !== hostname())
        throw Error(
          "Lock de host desconhecido ou diferente; requer inspeção manual.",
        );
      const state = await this.load(id);
      const identity = this.getIdentity(id);
      if (!identity || !sameIdentity(identity, state.director_session))
        throw Error(
          "Recuperação recusada: somente a sessão exata do Diretor ativo pode remover o lock.",
        );
      if (!Number.isInteger(entry.pid) || entry.pid <= 0)
        throw Error("Lock inválido; requer inspeção manual.");
      try {
        process.kill(entry.pid, 0);
        throw Error("Processo ainda ativo; lock preservado.");
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e;
      }
      await unlink(lock);
    } finally {
      await recoveryHandle.close();
      await unlink(recoveryLock);
    }
  }
  async list(): Promise<string[]> {
    await mkdir(this.root, { recursive: true });
    return (await readdir(this.root, { withFileTypes: true }))
      .filter((f) => f.isDirectory())
      .map((f) => f.name);
  }
}
export function costTotals(state: ProjectState): {
  spent: number;
  reserved: number;
  available: number;
} {
  const spent = state.costs
    .filter((c) => !isProductionCreditAction(c) && c.status === "settled")
    .reduce((a, c) => a + (c.actualMinor ?? c.amountMinor ?? 0), 0);
  const reserved = state.costs
    .filter(
      (c) =>
        !isProductionCreditAction(c) &&
        ["reserved", "submitted", "unknown"].includes(c.status),
    )
    .reduce((a, c) => a + (c.amountMinor ?? 0), 0);
  return {
    spent,
    reserved,
    available: state.config.costControl.maxBudgetMinor - spent - reserved,
  };
}
export function statusText(s: ProjectState): string {
  const total = costTotals(s);
  const preproduction = s.preproductionCosts ?? [];
  const authorizedCredits = s.scopedPreproductionAuthorization?.maxCredits ?? 0;
  const settledCredits = preproduction
    .filter((action) => action.status === "settled")
    .reduce((sum, action) => sum + (action.actualCredits ?? 0), 0);
  const reservedCredits = preproduction
    .filter((action) =>
      ["reserved", "submitted", "unknown"].includes(action.status),
    )
    .reduce((sum, action) => sum + action.quotedCredits, 0);
  const previews = s.voicePreviewCosts ?? [];
  const previewAuthorized =
    s.scopedVoicePreviewAuthorization?.maxMillicredits ?? 0;
  const previewSettled = previews
    .filter((a) => a.status === "settled")
    .reduce((n, a) => n + (a.actualMillicredits ?? 0), 0);
  const previewReserved = previews
    .filter((a) => ["reserved", "submitted", "unknown"].includes(a.status))
    .reduce((n, a) => n + a.quotedMillicredits, 0);
  const productionCredits = s.costs.filter(isProductionCreditAction);
  const productionAuthorized = (
    s.productionAuthorizations ??
    (s.scopedProductionAuthorization ? [s.scopedProductionAuthorization] : [])
  ).reduce((sum, authorization) => sum + authorization.maxCredits, 0);
  const productionSettled = productionCredits
    .filter((a) => a.status === "settled")
    .reduce((n, a) => n + (a.actualCredits ?? 0), 0);
  const productionReserved = productionCredits
    .filter((a) => ["reserved", "submitted", "unknown"].includes(a.status))
    .reduce((n, a) => n + a.quotedCredits, 0);
  const director = s.director_session
    ? `${s.director_session.director} (sessão aberta)`
    : `${s.config.active_director} (sem sessão aberta)`;
  return (
    `# ${s.config.name} — CINEMA 9D AI STUDIO\n\n${s.config.demo ? "**DEMO: mídia sintética; sem geração paga.**\n\n" : ""}Revisão ${s.revision} | ${s.updatedAt}\n\n` +
    `Diretor Geral: ${director}.\n\n` +
    STAGES.map(
      (k) =>
        `${s.stages[k].status === "complete" ? "✓" : s.stages[k].status === "awaiting_approval" ? "⏸" : s.stages[k].status === "working" ? "▶" : "○"} ${LABELS[k]} — ${s.stages[k].status}`,
    ).join("\n") +
    `\n\nOrçamento (${s.config.costControl.currency}, centésimos): gasto ${total.spent}, reservado ${total.reserved}, disponível ${total.available}.\n\nProdução Fase B (créditos, sem conversão monetária): autorizado ${productionAuthorized}, liquidado ${productionSettled}, reservado ${productionReserved}, disponível ${Math.max(0, productionAuthorized - productionSettled - productionReserved)}.\n\nPré-produção (créditos, sem conversão monetária): autorizado ${authorizedCredits}, liquidado ${settledCredits}, reservado ${reservedCredits}, disponível ${Math.max(0, authorizedCredits - settledCredits - reservedCredits)}.\n\nPreview de voz (millicredits): autorizado ${previewAuthorized}, liquidado ${previewSettled}, reservado ${previewReserved}, disponível ${Math.max(0, previewAuthorized - previewSettled - previewReserved)}.\n\nKeyframes Fase A (créditos): autorizado ${keyframeCreditLimit(s.keyframeAuthorization)}, liquidado ${(s.keyframeCosts ?? []).filter((a) => a.status === "settled").reduce((n, a) => n + (a.actualCredits ?? 0), 0)}, reservado ${(s.keyframeCosts ?? []).filter((a) => ["reserved", "submitted", "unknown"].includes(a.status)).reduce((n, a) => n + a.quotedCredits, 0)}.\n\nTarefas pendentes: ${
      s.tasks
        .filter((t) => t.status === "pending")
        .map((t) => t.id)
        .join(", ") || "nenhuma"
    }\n\nEstado autoritativo: .state/HEAD e .state/revisions/.\n`
  );
}

function sameIdentity(
  identity: DirectorIdentity,
  active: ProjectState["director_session"],
): boolean {
  return (
    active?.director === identity.director &&
    active.session === identity.session
  );
}
export async function saveArtifact(
  dir: string,
  stage: Stage,
  data: string | Buffer,
  extension: string,
  executor: string,
  demo: boolean,
  kind: Artifact["kind"] = "document",
): Promise<Artifact> {
  if (!/^[a-z0-9]+$/.test(extension)) throw Error("Extensão inválida.");
  const folder =
    stage === "rough_cut"
      ? "edit"
      : stage === "master"
        ? "masters"
        : stage === "sound"
          ? "audio"
          : stage === "generation"
            ? "renders"
            : stage;
  const rel = `${folder}/${stage}_${randomUUID()}.${extension}`;
  await exclusiveWrite(await safePath(dir, rel), data);
  return {
    path: rel,
    sha256: hash(data),
    createdAt: now(),
    executor,
    demo,
    kind,
  };
}
export async function importArtifact(
  dir: string,
  relative: string,
  source: string,
): Promise<string> {
  const actual = await realpath(source);
  const stat = await lstat(actual);
  if (!stat.isFile()) throw Error("Fonte não é arquivo.");
  const target = await safePath(dir, relative);
  await mkdir(path.dirname(target), { recursive: true });
  await copyFile(actual, target, constants.COPYFILE_EXCL);
  return hash(await readFile(target));
}
export async function verifyArtifacts(
  dir: string,
  state: ProjectState,
): Promise<void> {
  for (const authorization of state.productionAuthorizations ??
    (state.scopedProductionAuthorization
      ? [state.scopedProductionAuthorization]
      : [])) {
    const artifact = authorization.sourceBindingArtifact;
    const data = await readFile(await safePath(dir, artifact.path));
    if (hash(data) !== artifact.sha256)
      throw Error(`Mapa de fontes da produção alterado: ${artifact.path}`);
  }
  for (const stage of STAGES) {
    for (const a of state.stages[stage].artifacts) {
      const data = await readFile(await safePath(dir, a.path));
      if (hash(data) !== a.sha256)
        throw Error(
          `Artefato alterado fora do histórico: ${a.path}. Use revise.`,
        );
    }
  }
  for (const entry of [
    ...(state.people ?? []),
    ...(state.voice_profiles ?? []),
  ]) {
    for (const a of [entry.artifact, ...entry.references])
      if (hash(await readFile(await safePath(dir, a.path))) !== a.sha256)
        throw Error(`Referência alterada fora do histórico: ${a.path}`);
  }
  for (const shot of state.shots) {
    if (shot.selected) {
      const take = shot.takes.find((t) => t.file === shot.selected);
      if (
        !take ||
        hash(
          await readFile(await safePath(dir, `shots/${shot.id}/${take.file}`)),
        ) !== take.sha256
      )
        throw Error(`Take selecionado inválido: ${shot.id}`);
      const review = take.speechReview;
      if (
        review &&
        hash(await readFile(await safePath(dir, review.path))) !== review.sha256
      )
        throw Error(`Revisão de fala alterada: ${shot.id}`);
    }
  }
  for (const action of state.preproductionCosts ?? []) {
    for (const artifact of [
      ...action.inputArtifacts,
      action.consentArtifact,
      action.quoteEvidence,
      ...(action.reconciliationEvidence ? [action.reconciliationEvidence] : []),
    ]) {
      const data = await readFile(await safePath(dir, artifact.path));
      if (hash(data) !== artifact.sha256)
        throw Error(`Evidência de pré-produção alterada: ${artifact.path}`);
    }
  }
  for (const action of state.voicePreviewCosts ?? []) {
    for (const artifact of [
      action.inputArtifact,
      action.quoteEvidence,
      ...(action.reconciliationEvidence ? [action.reconciliationEvidence] : []),
      ...(action.outputArtifact ? [action.outputArtifact] : []),
    ]) {
      const data = await readFile(await safePath(dir, artifact.path));
      if (hash(data) !== artifact.sha256)
        throw Error(`Evidência de preview alterada: ${artifact.path}`);
    }
  }
  for (const action of state.keyframeCosts ?? []) {
    for (const artifact of [
      ...action.sourceArtifacts,
      action.quoteEvidence,
      ...(action.reconciliationEvidence ? [action.reconciliationEvidence] : []),
      ...(action.outputArtifact ? [action.outputArtifact] : []),
    ]) {
      const data = await readFile(await safePath(dir, artifact.path));
      if (hash(data) !== artifact.sha256)
        throw Error(`Evidência de keyframe alterada: ${artifact.path}`);
    }
  }
  for (const action of state.costs.filter(isProductionCreditAction)) {
    for (const artifact of [
      ...action.sourceArtifacts.map((source) => source.artifact),
      action.quoteEvidence,
      ...(action.operation === "performance_video"
        ? [action.directionArtifact]
        : [
            action.conditionArtifact,
            ...(action.derivationArtifact ? [action.derivationArtifact] : []),
          ]),
      ...(action.reconciliationEvidence ? [action.reconciliationEvidence] : []),
      ...(action.outputArtifact ? [action.outputArtifact] : []),
    ]) {
      const data = await readFile(await safePath(dir, artifact.path));
      if (hash(data) !== artifact.sha256)
        throw Error(`Evidência de produção alterada: ${artifact.path}`);
    }
  }
  for (const record of state.vfxArtifacts ?? []) {
    for (const artifact of [
      record.scene,
      record.output,
      ...(record.receipt ? [record.receipt] : []),
      ...(record.source ? [record.source] : []),
    ]) {
      const data = await readFile(await safePath(dir, artifact.path));
      if (hash(data) !== artifact.sha256)
        throw Error(`Artefato VFX alterado: ${artifact.path}`);
    }
  }
}
export function event(s: ProjectState, type: string, detail: string): void {
  s.events.push({ at: now(), type, detail });
}
