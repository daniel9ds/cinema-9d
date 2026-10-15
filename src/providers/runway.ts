import { DisabledProvider } from "./disabled-provider.js";

export class RunwayProvider extends DisabledProvider {
  readonly name = "Runway API";
  readonly roadmapVersion = "V1.3";
}
