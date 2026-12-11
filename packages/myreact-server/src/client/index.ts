// Client-side RSC exports
export { createFlightClient, createServerActionReference, encodeReply, setServerCallback } from "./flight-client";
export type { FlightClient } from "./flight-client";

export { createClientReferencesModuleLoader } from "./client-references";
export type { ClientReferencesMap } from "./client-references";

export {
  createModuleLoader,
  createManifestModuleLoader,
  registerModule,
  requireModule,
  preloadModule,
  isModuleLoaded,
  getLoadedModules,
  assertSafeClientModuleId,
} from "./module-loader";

// Re-export types
export type {
  FlightClientOptions,
  ModuleLoader,
  ClientReferenceMetadata,
  ClientManifest,
  ClientManifestEntry,
  ServerActionManifest,
  ServerActionManifestEntry,
  RscPayload,
  RscActionReturnValue,
} from "../shared/types";
