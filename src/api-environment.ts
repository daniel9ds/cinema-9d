import { parseArgs } from "node:util";
import {
  loadLocalEnvironment,
  setupLocalEnvironment,
} from "./core/environment.js";
import { HiggsfieldApiProvider } from "./providers/higgsfield-api.js";

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { "request-id": { type: "string" } },
  });
  const command = positionals[0] ?? "status";
  if (command === "setup") {
    console.log(JSON.stringify(await setupLocalEnvironment(), null, 2));
    return;
  }
  if (!["status", "check"].includes(command))
    throw new Error("Use setup, status ou check --request-id UUID.");
  await loadLocalEnvironment();
  const provider = new HiggsfieldApiProvider();
  if (command === "status") {
    console.log(JSON.stringify(provider.detect(), null, 2));
    return;
  }
  if (!values["request-id"])
    throw new Error(
      "Informe --request-id de uma requisição existente. Não será criada geração para testar a chave.",
    );
  const result = await provider.getRequestStatus(values["request-id"]);
  console.log(
    JSON.stringify(
      {
        authentication: "verified_by_existing_request",
        ...result,
        generationEnabled: false,
      },
      null,
      2,
    ),
  );
}
main().catch((error) => {
  console.error(
    error instanceof Error
      ? error.message
      : "Não foi possível verificar o ambiente da API.",
  );
  process.exitCode = 1;
});
