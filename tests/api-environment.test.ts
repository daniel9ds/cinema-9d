import assert from "node:assert/strict";
import {
  chmod,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import {
  loadLocalEnvironment,
  setupLocalEnvironment,
} from "../src/core/environment.js";
import {
  HIGGSFIELD_API_ORIGIN,
  HiggsfieldApiError,
  HiggsfieldApiProvider,
} from "../src/providers/higgsfield-api.js";

const testRoot = await mkdtemp(
  path.join(await realpath(tmpdir()), "cinema9d-api-environment-"),
);
after(async () => await rm(testRoot, { recursive: true, force: true }));

const requestId = "123e4567-e89b-42d3-a456-426614174000";
const otherRequestId = "223e4567-e89b-42d3-a456-426614174000";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function expectApiError(
  operation: () => unknown | Promise<unknown>,
  code: string,
): Promise<HiggsfieldApiError> {
  try {
    await operation();
  } catch (error) {
    assert.ok(error instanceof HiggsfieldApiError);
    assert.equal(error.code, code);
    return error;
  }
  assert.fail(`Esperava HiggsfieldApiError com codigo ${code}`);
}

test("api setup cria .env privado, vazio de credenciais e preserva arquivo existente", async () => {
  const directory = await mkdtemp(path.join(testRoot, "setup-"));
  const created = await setupLocalEnvironment(directory);
  const info = await stat(created.file);
  const original = await readFile(created.file, "utf8");

  assert.equal(created.created, true);
  assert.equal(info.mode & 0o777, 0o600);
  assert.match(original, /^HF_API_KEY=$/m);
  assert.doesNotMatch(original, /^HF_API_KEY=.+$/m);

  const sentinel = "HF_API_KEY=valor-existente\nCAMPO_USUARIO=preservar\n";
  await writeFile(created.file, sentinel);
  await chmod(created.file, 0o640);
  const preserved = await setupLocalEnvironment(directory);

  assert.equal(preserved.created, false);
  assert.equal(await readFile(created.file, "utf8"), sentinel);
  assert.equal((await stat(created.file)).mode & 0o777, 0o640);
});

test("carrega somente allowlist do .env e mantem precedencia do shell", async () => {
  const directory = await mkdtemp(path.join(testRoot, "load-"));
  await writeFile(
    path.join(directory, ".env"),
    [
      "HF_API_KEY=chave-do-arquivo",
      "CINEMA_PROJECTS_DIR=./projetos-do-arquivo",
      "FFMPEG_PATH=/opt/local/bin/ffmpeg",
      "FFPROBE_PATH=/opt/local/bin/ffprobe",
      "NAO_PERMITIDO=nao-carregar",
    ].join("\n"),
    { mode: 0o600 },
  );
  const environment: NodeJS.ProcessEnv = {
    HF_API_KEY: "chave-do-shell",
    FFMPEG_PATH: "/usr/bin/ffmpeg",
  };

  await loadLocalEnvironment(directory, environment);

  assert.equal(environment.NAO_PERMITIDO, undefined);
  assert.deepEqual(environment, {
    HF_API_KEY: "chave-do-shell",
    CINEMA_PROJECTS_DIR: "./projetos-do-arquivo",
    FFMPEG_PATH: "/usr/bin/ffmpeg",
    FFPROBE_PATH: "/opt/local/bin/ffprobe",
  });
});

test("diagnostico offline nao chama rede nem serializa a credencial", () => {
  const secret = "hf_segredo_que_nao_pode_aparecer";
  let calls = 0;
  const fetchMock = (async () => {
    calls += 1;
    throw new Error("rede nao deveria ser chamada");
  }) as typeof fetch;
  const provider = new HiggsfieldApiProvider({
    apiKey: secret,
    fetch: fetchMock,
  });

  const detection = provider.detect();
  const serialized = JSON.stringify({ provider, detection });

  assert.equal(calls, 0);
  assert.deepEqual(detection, {
    provider: "higgsfield-api",
    endpoint: HIGGSFIELD_API_ORIGIN,
    credential: "present",
    authentication: "not_verified",
    generationEnabled: false,
    httpRuntime: true,
  });
  assert.doesNotMatch(serialized, new RegExp(secret));
  assert.deepEqual(Object.keys(provider), ["name"]);
});

test("consulta rejeita credencial ausente ou invalida sem chamar rede", async () => {
  let calls = 0;
  const fetchMock = (async () => {
    calls += 1;
    return jsonResponse({ request_id: requestId, status: "completed" });
  }) as typeof fetch;

  for (const apiKey of ["", "chave com espaco", "x".repeat(8193)]) {
    const provider = new HiggsfieldApiProvider({ apiKey, fetch: fetchMock });
    const error = await expectApiError(
      () => provider.getRequestStatus(requestId),
      "CREDENTIAL_NOT_CONFIGURED",
    );
    assert.doesNotMatch(error.message, /chave com espaco|x{20}/);
  }
  assert.equal(calls, 0);
});

test("GET usa apenas endpoint fixo, UUID, Authorization Key e politica sem redirect", async () => {
  const secret = "hf_chave_completa";
  const calls: Array<{ input: string; init?: RequestInit }> = [];
  const fetchMock = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    calls.push({ input: String(input), init });
    return jsonResponse({
      request_id: requestId,
      status: "completed",
      output_url: "https://host-nao-confiavel.example/resultado.mp4",
      provider_internal: { credential: "nao-retornar" },
    });
  }) as typeof fetch;
  const provider = new HiggsfieldApiProvider({
    apiKey: secret,
    fetch: fetchMock,
    timeoutMs: 250,
  });

  const result = await provider.getRequestStatus(requestId);

  assert.deepEqual(result, { request_id: requestId, status: "completed" });
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0]?.input,
    `${HIGGSFIELD_API_ORIGIN}/requests/${requestId}/status`,
  );
  assert.equal(calls[0]?.init?.method, "GET");
  assert.equal(calls[0]?.init?.redirect, "error");
  assert.equal(
    new Headers(calls[0]?.init?.headers).get("Authorization"),
    `Key ${secret}`,
  );
  assert.equal(
    new Headers(calls[0]?.init?.headers).get("Accept"),
    "application/json",
  );
  assert.ok(calls[0]?.init?.signal instanceof AbortSignal);
});

test("recusa caminhos, query strings e IDs que nao sejam UUID sem chamar rede", async () => {
  let calls = 0;
  const fetchMock = (async () => {
    calls += 1;
    return jsonResponse({ request_id: requestId, status: "completed" });
  }) as typeof fetch;
  const provider = new HiggsfieldApiProvider({
    apiKey: "hf_chave_completa",
    fetch: fetchMock,
  });
  const invalidIds = [
    "../requests/outro",
    `${requestId}/resultado`,
    `${requestId}?url=https://example.com`,
    "https://api.higgsfield.ai/requests/id/status",
    "request_123",
  ];

  for (const invalidId of invalidIds) {
    await expectApiError(
      () => provider.getRequestStatus(invalidId),
      "INVALID_REQUEST_ID",
    );
  }
  assert.equal(calls, 0);
});

test("nao segue URL retornada e rejeita request_id divergente", async () => {
  let calls = 0;
  const fetchMock = (async () => {
    calls += 1;
    return jsonResponse({
      request_id: otherRequestId,
      status: "completed",
      url: "https://example.com/nao-seguir",
    });
  }) as typeof fetch;
  const provider = new HiggsfieldApiProvider({
    apiKey: "hf_chave_completa",
    fetch: fetchMock,
  });

  await expectApiError(
    () => provider.getRequestStatus(requestId),
    "REQUEST_MISMATCH",
  );
  assert.equal(calls, 1);
});

test("respostas fora do contrato sao rejeitadas e dados do provedor nao vazam", async () => {
  const providerSecret = "segredo-no-corpo-do-provedor";
  const fetchMock = (async () =>
    jsonResponse({
      request_id: requestId,
      status: "redirecting",
      error: providerSecret,
    })) as typeof fetch;
  const provider = new HiggsfieldApiProvider({
    apiKey: "hf_chave_completa",
    fetch: fetchMock,
  });

  const error = await expectApiError(
    () => provider.getRequestStatus(requestId),
    "INVALID_RESPONSE",
  );
  assert.doesNotMatch(error.message, new RegExp(providerSecret));
});

test("falha de rede ou timeout e redigida e nao causa retry", async () => {
  const secret = "hf_nao_expor";
  let calls = 0;
  const fetchMock = (async () => {
    calls += 1;
    throw new Error(`timeout consultando com ${secret}`);
  }) as typeof fetch;
  const provider = new HiggsfieldApiProvider({
    apiKey: secret,
    fetch: fetchMock,
  });

  const error = await expectApiError(
    () => provider.getRequestStatus(requestId),
    "NETWORK_ERROR",
  );
  assert.equal(calls, 1);
  assert.doesNotMatch(error.message, new RegExp(secret));
  assert.match(error.message, /não houve retry/);
});

test("erro HTTP descarta corpo e expoe somente mensagem segura", async () => {
  const providerSecret = "detalhe-interno-com-chave";
  let bodyCanceled = false;
  const response = new Response(providerSecret, { status: 401 });
  const originalCancel = response.body?.cancel.bind(response.body);
  if (response.body && originalCancel) {
    response.body.cancel = async (reason?: unknown) => {
      bodyCanceled = true;
      return originalCancel(reason);
    };
  }
  const provider = new HiggsfieldApiProvider({
    apiKey: "hf_chave_completa",
    fetch: (async () => response) as typeof fetch,
  });

  const error = await expectApiError(
    () => provider.getRequestStatus(requestId),
    "HTTP_ERROR",
  );
  assert.equal(error.status, 401);
  assert.equal(bodyCanceled, true);
  assert.doesNotMatch(error.message, new RegExp(providerSecret));
});

test("geracao por API permanece bloqueada mesmo com ambiente configurado", () => {
  let calls = 0;
  const provider = new HiggsfieldApiProvider({
    apiKey: "hf_chave_completa",
    fetch: (async () => {
      calls += 1;
      return jsonResponse({ request_id: requestId, status: "completed" });
    }) as typeof fetch,
  });

  assert.equal(provider.detect().generationEnabled, false);
  assert.throws(() => provider.submitVideo(), {
    name: "HiggsfieldApiError",
    code: "PAID_API_DISABLED",
  });
  assert.equal(calls, 0);
});
