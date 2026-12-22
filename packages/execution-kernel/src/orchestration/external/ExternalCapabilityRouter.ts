/**
 * ExternalCapabilityRouter.ts
 *
 * Central fail-closed dispatch guard and domain router for external capabilities.
 * Enforces:
 * - Simulation isolation: real external side-effect capabilities are hard-blocked
 *   when LIFEOS_RUNTIME_ENV === "simulation" or execOptions.environment === "simulation".
 * - Replay isolation: live network dispatch is blocked in replay mode.
 * - Clean domain classification for routing diagnostics and observability.
 */

import {
  assertSimulationSideEffectAllowed,
  SimulationIsolationViolationError,
} from "../../simulation/SimulationRuntimeAdapter";

export type ExternalCapabilityDomain =
  | "communication"
  | "calendar"
  | "storage"
  | "developer"
  | "commerce"
  | "mobility"
  | "media"
  | "research"
  | "other";

export type ExternalExecutionEnvironment =
  | "production"
  | "staging"
  | "development"
  | "simulation"
  | "replay"
  | "test";

export interface ExternalDispatchGuardContext {
  capabilityURN?: string;
  providerId?: string;
  environment?: ExternalExecutionEnvironment;
  isReplay?: boolean;
}

export class ExternalCapabilityRouter {
  /**
   * Classifies a capability URN into a high-level domain for modular routing and tracing.
   */
  public static classifyDomain(capabilityURN?: string): ExternalCapabilityDomain {
    const urn = String(capabilityURN || "").toLowerCase();
    if (urn.includes("email") || urn.includes("messaging") || urn.includes("whatsapp") || urn.includes("slack")) {
      return "communication";
    }
    if (urn.includes("calendar") || urn.includes("schedule")) {
      return "calendar";
    }
    if (urn.includes("storage") || urn.includes("drive") || urn.includes("docs") || urn.includes("file")) {
      return "storage";
    }
    if (urn.includes("git") || urn.includes("github") || urn.includes("repo") || urn.includes("issue")) {
      return "developer";
    }
    if (urn.includes("commerce") || urn.includes("food") || urn.includes("quick")) {
      return "commerce";
    }
    if (urn.includes("mobility") || urn.includes("ride") || urn.includes("uber") || urn.includes("maps")) {
      return "mobility";
    }
    if (urn.includes("music") || urn.includes("spotify") || urn.includes("media")) {
      return "media";
    }
    if (urn.includes("search") || urn.includes("weather") || urn.includes("news") || urn.includes("research")) {
      return "research";
    }
    return "other";
  }

  /**
   * Resolves the effective runtime environment for external dispatch guards.
   */
  public static resolveEnvironment(
    explicit?: ExternalExecutionEnvironment
  ): ExternalExecutionEnvironment {
    if (explicit) return explicit;
    const raw = (process.env.LIFEOS_RUNTIME_ENV || "").toLowerCase();
    if (raw === "simulation") return "simulation";
    if (raw === "replay") return "replay";
    if (raw === "test" || process.env.NODE_ENV === "test") return "test";
    if (raw === "staging") return "staging";
    if (raw === "production" || process.env.NODE_ENV === "production") return "production";
    return "development";
  }

  /**
   * Fail-closed guard executed before any external provider dispatch intent or socket call.
   */
  public static guardBeforeDispatch(ctx: ExternalDispatchGuardContext): {
    allowed: true;
    domain: ExternalCapabilityDomain;
    environment: ExternalExecutionEnvironment;
  } {
    const environment = ExternalCapabilityRouter.resolveEnvironment(ctx.environment);
    const domain = ExternalCapabilityRouter.classifyDomain(ctx.capabilityURN);

    if (ctx.isReplay || environment === "replay") {
      throw new SimulationIsolationViolationError(
        `External capability '${ctx.capabilityURN || "unknown"}' cannot dispatch live in replay mode.`
      );
    }

    if (environment === "simulation") {
      assertSimulationSideEffectAllowed(ctx.capabilityURN);
    }

    return { allowed: true, domain, environment };
  }
}
