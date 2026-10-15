import { ProviderNotConfiguredError } from "./errors.js";

export abstract class DisabledProvider {
  abstract readonly name: string;
  abstract readonly roadmapVersion: string;

  protected notConfigured(): never {
    throw new ProviderNotConfiguredError(this.name, this.roadmapVersion);
  }

  detect(): never {
    return this.notConfigured();
  }

  listModels(): never {
    return this.notConfigured();
  }

  prepareVideo(): never {
    return this.notConfigured();
  }

  submitVideo(): never {
    return this.notConfigured();
  }
}
