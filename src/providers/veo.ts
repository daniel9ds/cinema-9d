import { DisabledProvider } from "./disabled-provider.js";

export class VeoProvider extends DisabledProvider {
  readonly name = "Veo API";
  readonly roadmapVersion = "V1.3";
}
