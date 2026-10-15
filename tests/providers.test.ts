import assert from "node:assert/strict";
import test from "node:test";
import {
  AuthorizationAlreadyUsedError,
  ExternalMediaConsentRequiredError,
  HiggsfieldProvider,
  MockMcpTransport,
  ProviderNotConfiguredError,
  RunwayProvider,
  SubmissionAlreadyAttemptedError,
  assertModelRequest,
  chooseModel,
  createCodexTransport,
  loadModelsConfig,
  validateModelRequest,
} from "../src/providers/index.js";

const prefix = "mcp__codex_apps__";
const tool = (name: string) => `${prefix}${name}`;

test("detecta as ferramentas Higgsfield com prefixo do Codex Apps", async () => {
  const transport = new MockMcpTransport({
    tools: [
      tool("higgsfield_generate_video"),
      tool("higgsfield_models_search"),
    ],
  });
  const detection = await new HiggsfieldProvider(transport).detect();
  assert.equal(detection.available, true);
  assert.equal(detection.generationReady, true);
  assert.deepEqual(detection.discoveredTools, [
    "higgsfield_generate_video",
    "higgsfield_models_search",
  ]);
  assert.deepEqual(detection.missingTools, ["higgsfield_models_get"]);
  assert.equal(transport.calls.length, 0);
});

test("lista modelos decodificando structuredContent sem gerar midia", async () => {
  const search = tool("higgsfield_models_search");
  const transport = new MockMcpTransport({
    tools: [search],
    responses: {
      [search]: {
        structuredContent: {
          items: [
            {
              id: "cinematic_studio_3_0",
              output_type: "video",
              durations: [4, 6, 8, 10, 12, 15],
            },
          ],
        },
      },
    },
  });
  const models = await new HiggsfieldProvider(transport).listModels(
    "cinematic studio",
  );
  assert.equal(models[0]?.id, "cinematic_studio_3_0");
  assert.equal(transport.calls.length, 1);
  assert.equal(transport.calls[0]?.name, search);
  assert.deepEqual(transport.calls[0]?.args, {
    query: "cinematic studio",
    type: "video",
    limit: 20,
  });
});

test("decodifica resposta MCP textual em JSON", async () => {
  const search = tool("higgsfield_models_search");
  const transport = new MockMcpTransport({
    tools: [search],
    responses: {
      [search]: {
        content: [
          {
            type: "text",
            text: JSON.stringify({ items: [{ id: "seedance" }] }),
          },
        ],
      },
    },
  });
  const models = await new HiggsfieldProvider(transport).listModels("motion");
  assert.equal(models[0]?.id, "seedance");
});

test("prepareVideo e puro e nao submete geracao", () => {
  const transport = new MockMcpTransport({
    tools: [tool("higgsfield_generate_video")],
  });
  const request = new HiggsfieldProvider(transport).prepareVideo({
    model: "cinematic_studio_3_0",
    prompt: "Dolly in lento em produto",
    duration: 6,
  });
  assert.equal(request.tool, "higgsfield_generate_video");
  assert.deepEqual(request.arguments.params, {
    model: "cinematic_studio_3_0",
    prompt: "Dolly in lento em produto",
    duration: 6,
  });
  assert.equal(transport.calls.length, 0);
  assert.equal(transport.listToolsCalls, 0);
});

test("preparacao cria snapshot profundamente imutavel", async () => {
  const generate = tool("higgsfield_generate_video");
  let authorizedArguments: Record<string, unknown> | undefined;
  const transport = {
    async listTools() {
      return [generate];
    },
    async callTool(_name: string, args: Record<string, unknown>) {
      assert.equal(args, authorizedArguments);
      return { structuredContent: { results: [] } };
    },
  };
  const params = {
    model: "cinematic_studio_3_0",
    duration: 4,
    medias: [{ role: "start_image" as const, value: "media-uuid" }],
  };
  const provider = new HiggsfieldProvider(transport);
  const request = provider.prepareVideo(params);
  params.medias[0]!.value = "mutated-after-prepare";

  await provider.submitVideo(request, async (action) => {
    authorizedArguments = action.arguments;
    assert.throws(() => {
      (action.arguments.params.medias![0] as { value: string }).value =
        "mutated-in-guard";
    }, TypeError);
    return true as const;
  });
  assert.equal(request.arguments.params.medias?.[0]?.value, "media-uuid");
});

test("midia HTTPS exige permissao explicita para auto upload", () => {
  const provider = new HiggsfieldProvider(new MockMcpTransport());
  const params = {
    model: "cinematic_studio_3_0",
    medias: [
      { role: "start_image" as const, value: "https://example.com/frame.png" },
    ],
  };
  assert.throws(
    () => provider.prepareVideo(params),
    ExternalMediaConsentRequiredError,
  );
  assert.doesNotThrow(() =>
    provider.prepareVideo(params, { allowHttpsAutoUpload: true }),
  );
});

test("estimativa tambem recusa auto upload HTTPS e usa somente metadata", async () => {
  const get = tool("higgsfield_models_get");
  const transport = new MockMcpTransport({
    tools: [get],
    responses: {
      [get]: {
        structuredContent: {
          id: "cinematic_studio_3_0",
          credit_unit: "per_second",
          credits_per_unit: 2,
        },
      },
    },
  });
  const provider = new HiggsfieldProvider(transport);
  const params = {
    model: "cinematic_studio_3_0",
    duration: 4,
    medias: [
      { role: "start_image" as const, value: "https://example.com/frame.png" },
    ],
  };
  await assert.rejects(
    () => provider.estimateVideo(params),
    ExternalMediaConsentRequiredError,
  );
  assert.equal(transport.calls.length, 0);
  assert.deepEqual(
    await provider.estimateVideo(params, { allowHttpsAutoUpload: true }),
    { known: true, credits: 8, unit: "per_second", rate: 2 },
  );
  assert.equal(transport.calls[0]?.name, get);
  assert.deepEqual(transport.calls[0]?.args, {
    model_id: "cinematic_studio_3_0",
  });
});

test("submissao paga exige autorizacao literal e de uso unico", async () => {
  const generate = tool("higgsfield_generate_video");
  const transport = new MockMcpTransport({
    tools: [generate],
    responses: {
      [generate]: { structuredContent: { results: [{ id: "job_1" }] } },
    },
  });
  const provider = new HiggsfieldProvider(transport);
  const request = provider.prepareVideo({
    model: "cinematic_studio_3_0",
    duration: 4,
  });
  let authorizations = 0;
  const guard = async () => {
    authorizations += 1;
    return true as const;
  };
  const result = await provider.submitVideo(request, guard);
  assert.deepEqual(result, { results: [{ id: "job_1" }] });
  assert.equal(authorizations, 1);
  assert.equal(transport.calls.length, 1);
  await assert.rejects(
    () => provider.submitVideo(request, guard),
    SubmissionAlreadyAttemptedError,
  );

  const second = provider.prepareVideo({
    model: "cinematic_studio_3_0",
    duration: 4,
  });
  await assert.rejects(
    () => provider.submitVideo(second, guard),
    AuthorizationAlreadyUsedError,
  );
  assert.equal(transport.calls.length, 1);
});

test("autorizacao falsa falha fechada sem chamar a ferramenta paga", async () => {
  const generate = tool("higgsfield_generate_video");
  const transport = new MockMcpTransport({ tools: [generate] });
  const provider = new HiggsfieldProvider(transport);
  const request = provider.prepareVideo({
    model: "cinematic_studio_3_0",
    duration: 4,
  });
  await assert.rejects(() => provider.submitVideo(request, async () => false), {
    code: "PAID_ACTION_NOT_AUTHORIZED",
  });
  assert.equal(transport.calls.length, 0);
});

test("timeout de transporte nao causa retry automatico", async () => {
  const generate = tool("higgsfield_generate_video");
  const transport = new MockMcpTransport({
    tools: [generate],
    errors: { [generate]: new Error("transport timeout; outcome unknown") },
  });
  const provider = new HiggsfieldProvider(transport);
  const request = provider.prepareVideo({
    model: "cinematic_studio_3_0",
    duration: 4,
  });
  await assert.rejects(
    () => provider.submitVideo(request, async () => true as const),
    /outcome unknown/,
  );
  assert.equal(transport.calls.length, 1);
  await assert.rejects(
    () => provider.submitVideo(request, async () => true as const),
    SubmissionAlreadyAttemptedError,
  );
  assert.equal(transport.calls.length, 1);
});

test("roteador seleciona modelos diferentes por caracteristicas do shot", async () => {
  const config = await loadModelsConfig();
  const commercial = await chooseModel(
    ["commercial", "controlled lens"],
    config,
  );
  const action = await chooseModel(["complex action", "motion"], config);
  const character = await chooseModel(["character consistency"], config);
  assert.equal(commercial.model, "cinematic_studio_3_0");
  assert.equal(action.model, "seedance_2_0");
  assert.equal(character.model, "seedance_2_0");
  assert.match(character.reason, /Soul ID/);
  assert.notEqual(commercial.reason, action.reason);
});

test("valida duracao e aspect ratio do modelo antes da cotacao", async () => {
  const config = await loadModelsConfig();
  assert.deepEqual(
    await validateModelRequest(
      { model: "kling3_0", duration: 3, aspectRatio: "9:16" },
      config,
    ),
    { valid: true, issues: [] },
  );
  const invalid = await validateModelRequest(
    { model: "kling3_0", duration: 16, aspectRatio: "4:3" },
    config,
  );
  assert.equal(invalid.valid, false);
  assert.equal(invalid.issues.length, 2);
  await assert.rejects(
    () =>
      assertModelRequest(
        { model: "soul_id", duration: 4, aspectRatio: "1:1" },
        config,
      ),
    /nao esta habilitado para roteamento/,
  );
});

test("providers futuros falham com NotConfigured descritivo", () => {
  assert.throws(
    () => new RunwayProvider().detect(),
    (error) => {
      assert.ok(error instanceof ProviderNotConfiguredError);
      assert.match(error.message, /V1\.3/);
      return true;
    },
  );
});

test("adaptador Codex usa somente o mapa de tools injetado", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const transport = createCodexTransport({
    [tool("higgsfield_models_search")]: async (
      args: Record<string, unknown>,
    ) => {
      calls.push(args);
      return { structuredContent: { items: [] } };
    },
  });
  assert.deepEqual(await transport.listTools(), [
    tool("higgsfield_models_search"),
  ]);
  await transport.callTool(tool("higgsfield_models_search"), {
    query: "video",
  });
  assert.deepEqual(calls, [{ query: "video" }]);
});
