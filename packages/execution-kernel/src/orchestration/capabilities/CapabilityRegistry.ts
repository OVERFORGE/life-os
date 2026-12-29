/**
 * CapabilityRegistry.ts
 *
 * Authoritative registry managing capability discovery, deterministic RFC 8785
 * contract hashing, JSON Schema parameter validation, and 4-tier provider error classification.
 * Consolidates internal adapters, external modular providers, and MCP tools.
 */

import crypto from "node:crypto";
import {
  CapabilityDescriptor,
  CapabilityDiscoverySummary,
  CapabilityQueryFilter,
  CapabilitySource,
  CapabilityValidationResult,
  ProviderErrorCategory,
  ProviderErrorClassification,
} from "./CapabilityContracts";

const CAPABILITY_URN_ALIASES: Record<string, string> = {
  "lifeos.schedule.schedule_occurrence": "schedule_occurrence",
  "lifeos.schedule.reschedule_occurrence": "reschedule_occurrence",
  "lifeos.schedule.cancel_occurrence": "cancel_occurrence",
  "lifeos.schedule.create_temporal_series": "create_temporal_series",
  "lifeos.schedule.create_series": "create_temporal_series",
  "lifeos.schedule.delete_temporal_series": "delete_temporal_series",
  "lifeos.schedule.delete_series": "delete_temporal_series",
  "lifeos.schedule.cancel_series": "delete_temporal_series",
  "lifeos.schedule.cancel_schedule_range": "cancel_schedule_range",
  "lifeos.schedule.cancel_range": "cancel_schedule_range",
  "lifeos.schedule.log_execution_interval": "log_execution_interval",
  "lifeos.goals.propose": "propose_goal",
  "lifeos.goals.revise_proposal": "revise_goal_proposal",
  "lifeos.goals.confirm": "confirm_goal",
  "lifeos.goals.discard_proposal": "discard_goal_proposal",
  "lifeos.goals.create": "create_goal",
  "lifeos.goals.update": "update_goal",
  "lifeos.goals.delete": "delete_goal",
  "lifeos.signals.log": "log_signal",
  "lifeos.tasks.propose_batch": "propose_task_batch",
  "lifeos.tasks.revise_batch": "revise_task_batch",
  "lifeos.tasks.confirm_batch": "confirm_task_batch",
  "lifeos.tasks.discard_batch": "discard_task_batch",
  "google_calendar.create_event": "productivity.calendar.create_event",
  "calendar.create_event": "productivity.calendar.create_event",
  "google_calendar.read_events": "productivity.calendar.read_events",
  "calendar.read_events": "productivity.calendar.read_events",
};

export function resolveCanonicalCapabilityURN(urn: string): string {
  return CAPABILITY_URN_ALIASES[urn] || urn;
}

export class CapabilityRegistry {
  private static instance: CapabilityRegistry;
  private capabilities: Map<string, CapabilityDescriptor> = new Map();

  constructor() {
    this.seedStandardCapabilities();
  }

  static getInstance(): CapabilityRegistry {
    if (!CapabilityRegistry.instance) {
      CapabilityRegistry.instance = new CapabilityRegistry();
    }
    return CapabilityRegistry.instance;
  }

  static getCapability(capabilityURN: string): CapabilityDescriptor | undefined {
    return CapabilityRegistry.getInstance().getCapability(capabilityURN);
  }

  static hasCapability(capabilityURN: string): boolean {
    return CapabilityRegistry.getInstance().hasCapability(capabilityURN);
  }

  static resetForTesting(): void {
    CapabilityRegistry.instance = new CapabilityRegistry();
  }

  /**
   * RFC 8785 JSON Canonicalization Scheme (JCS)
   */
  static canonicalize(value: any): string {
    if (value === null) return "null";
    if (typeof value === "boolean") return value ? "true" : "false";
    if (typeof value === "number") {
      if (!Number.isFinite(value)) {
        throw new Error(`[JCS_ERROR]: Non-finite number (${value}) not allowed in canonical payload`);
      }
      return Object.is(value, -0) ? "0" : value.toString();
    }
    if (typeof value === "string") {
      return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
      const items = value.map((item) => CapabilityRegistry.canonicalize(item));
      return `[${items.join(",")}]`;
    }
    if (typeof value === "object") {
      const sortedKeys = Object.keys(value).sort();
      const entries = sortedKeys
        .filter((k) => value[k] !== undefined)
        .map((k) => `${JSON.stringify(k)}:${CapabilityRegistry.canonicalize(value[k])}`);
      return `{${entries.join(",")}}`;
    }
    return JSON.stringify(value);
  }

  /**
   * Deterministically computes the SHA-256 contractHash for a capability descriptor using RFC 8785 JCS.
   */
  static computeContractHash(descriptor: Partial<CapabilityDescriptor>): string {
    const canonicalPayload = {
      capabilityURN: descriptor.capabilityURN || "",
      source: descriptor.source || "INTERNAL_ADAPTER",
      category: descriptor.category || "general",
      operationKind: descriptor.operationKind || "",
      parametersSchema: descriptor.parametersSchema || {},
      outputSchema: descriptor.outputSchema || {},
      requiredResources: descriptor.requiredResources || [],
      isIdempotent: Boolean(descriptor.isIdempotent),
      isReversible: Boolean(descriptor.isReversible),
      requiresApproval: Boolean(descriptor.requiresApproval),
      verificationMethod: descriptor.verificationMethod || "NONE",
      timeoutMs: descriptor.timeoutMs || 30000,
    };

    const canonicalJson = CapabilityRegistry.canonicalize(canonicalPayload);
    return crypto.createHash("sha256").update(canonicalJson).digest("hex");
  }

  /**
   * Registers a capability descriptor. If contractHash is missing, computes it deterministically.
   */
  registerCapability(descriptor: Omit<CapabilityDescriptor, "contractHash"> & { contractHash?: string }): CapabilityDescriptor {
    const contractHash = descriptor.contractHash || CapabilityRegistry.computeContractHash(descriptor);
    const fullDescriptor: CapabilityDescriptor = {
      ...descriptor,
      contractHash,
      status: descriptor.status || "ACTIVE",
    };

    this.capabilities.set(fullDescriptor.capabilityURN, fullDescriptor);
    return fullDescriptor;
  }

  unregisterCapability(capabilityURN: string): boolean {
    return this.capabilities.delete(capabilityURN);
  }

  getCapability(capabilityURN: string): CapabilityDescriptor | undefined {
    const canonical = resolveCanonicalCapabilityURN(capabilityURN);
    return this.capabilities.get(capabilityURN) || this.capabilities.get(canonical);
  }

  /**
   * Single-source list of all live INTERNAL_ADAPTER capabilities for dynamic
   * LangGraph allowlisting and LLM prompt schema generation.
   */
  listInternalCapabilities(): CapabilityDescriptor[] {
    return Array.from(this.capabilities.values()).filter(
      (c) => c.source === "INTERNAL_ADAPTER" && c.status !== "REVOKED"
    );
  }

  /**
   * Compact, deterministic catalog summary injected into SemanticIntentInterpreter
   * so the LLM always sees every live capability without manual prompt drift.
   */
  getInternalCapabilityPromptSummary(): string {
    return this.listInternalCapabilities()
      .map((c) => {
        const props = Object.keys(c.parametersSchema?.properties || {});
        const req = new Set(c.parametersSchema?.required || []);
        const paramSig = props.map((p) => (req.has(p) ? p : `${p}?`)).join(", ");
        return `- ${c.capabilityURN} { ${paramSig} }`;
      })
      .join("\n");
  }

  hasCapability(capabilityURN: string): boolean {
    const canonical = resolveCanonicalCapabilityURN(capabilityURN);
    return this.capabilities.has(capabilityURN) || this.capabilities.has(canonical);
  }

  /**
   * Queries registered capabilities with tag, category, source, keyword matching.
   */
  listCapabilities(filter?: CapabilityQueryFilter): CapabilityDescriptor[] {
    const all = Array.from(this.capabilities.values());
    return all.filter((desc) => {
      // Exclude revoked capabilities by default
      if (desc.status === "REVOKED") return false;

      if (filter?.category && desc.category.toLowerCase() !== filter.category.toLowerCase()) {
        return false;
      }
      if (filter?.source && desc.source !== filter.source) {
        return false;
      }
      if (filter?.operationKind && desc.operationKind !== filter.operationKind) {
        return false;
      }
      if (filter?.supportsIdempotency !== undefined && desc.isIdempotent !== filter.supportsIdempotency) {
        return false;
      }
      if (filter?.tags && filter.tags.length > 0) {
        const descTags = (desc.tags || []).map((t) => t.toLowerCase());
        const hasTag = filter.tags.some((t) => descTags.includes(t.toLowerCase()));
        if (!hasTag) return false;
      }
      if (filter?.query && filter.query.trim().length > 0) {
        const q = filter.query.toLowerCase().trim();
        const matchesUrn = desc.capabilityURN.toLowerCase().includes(q);
        const matchesName = desc.displayName.toLowerCase().includes(q);
        const matchesDesc = desc.description.toLowerCase().includes(q);
        const matchesTag = (desc.tags || []).some((t) => t.toLowerCase().includes(q));
        if (!matchesUrn && !matchesName && !matchesDesc && !matchesTag) {
          return false;
        }
      }
      return true;
    });
  }

  /**
   * Dynamically ingests MCP tools into the capability catalog.
   */
  ingestMcpTools(
    serverId: string,
    tools: Array<{ name: string; description: string; inputSchema?: Record<string, any> }>
  ): CapabilityDescriptor[] {
    const registered: CapabilityDescriptor[] = [];
    for (const tool of tools) {
      const capabilityURN = `mcp.${serverId}.${tool.name}`;
      const descriptor = this.registerCapability({
        capabilityURN,
        source: "MCP_GATEWAY",
        displayName: tool.name,
        description: tool.description || `MCP Tool from server ${serverId}`,
        category: "mcp",
        parametersSchema: tool.inputSchema || { type: "object", properties: {} },
        isIdempotent: false,
        isReversible: false,
        requiresApproval: false,
        timeoutMs: 30000,
        tags: ["mcp", serverId, tool.name],
        status: "ACTIVE",
      });
      registered.push(descriptor);
    }
    return registered;
  }

  listReadCapabilities(
    filter?: Omit<CapabilityQueryFilter, "operationKind">
  ): CapabilityDescriptor[] {
    return this.listCapabilities({ ...filter, operationKind: "READ" });
  }

  getDiscoveryCatalog(filter?: CapabilityQueryFilter): CapabilityDiscoverySummary[] {
    return this.listCapabilities(filter).map((d) => ({
      capabilityURN: d.capabilityURN,
      displayName: d.displayName,
      description: d.description,
      category: d.category,
      source: d.source,
      operationKind: d.operationKind,
      contextDomain: d.contextDomain,
      parameterHints: d.parametersSchema?.properties ? Object.keys(d.parametersSchema.properties) : undefined,
      outputFields: d.outputSchema?.properties ? Object.keys(d.outputSchema.properties) : undefined,
      parametersSchema: d.parametersSchema,
      outputSchema: d.outputSchema,
      requiresApproval: d.requiresApproval,
      isIdempotent: d.isIdempotent,
      tags: d.tags,
    }));
  }

  /**
   * Formats a compact, token-efficient summary of registered READ capabilities
   * for turn-1 semantic interpretation (full schemas stay in DynamicWorkflowPlanner).
   */
  formatCompactReadCatalogForInterpreter(
    filter?: Omit<CapabilityQueryFilter, "operationKind">
  ): string {
    const reads = this.listReadCapabilities(filter);
    return reads
      .map((d) => {
        const filters = d.parametersSchema?.properties ? Object.keys(d.parametersSchema.properties).join(", ") : "none";
        const returns = d.outputSchema?.properties ? Object.keys(d.outputSchema.properties).join(", ") : "structured";
        const domain = d.contextDomain ? ` domain=${d.contextDomain}` : "";
        return `- ${d.capabilityURN} [${d.source}${domain}]: ${d.description} (filters: ${filters}; returns: ${returns})`;
      })
      .join("\n");
  }

  /**
   * Shortlists the most relevant capabilities for a planning query so prompts
   * stay compact instead of serializing the entire registry JSON on every turn.
   */
  shortlistCapabilities(query: string, maxCount = 24): CapabilityDescriptor[] {
    const all = Array.from(this.capabilities.values());
    if (all.length <= maxCount) return all;

    const tokens = (query || "")
      .toLowerCase()
      .split(/[^a-z0-9_]+/)
      .filter((t) => t.length >= 3);

    const scored = all.map((cap) => {
      const haystack = [
        cap.capabilityURN,
        cap.displayName,
        cap.description,
        cap.category,
        cap.contextDomain || "",
        cap.targetEntityType || "",
        ...(cap.tags || []),
      ]
        .join(" ")
        .toLowerCase();

      let score = 0;
      for (const tok of tokens) {
        if (cap.capabilityURN.toLowerCase().includes(tok)) score += 4;
        else if (haystack.includes(tok)) score += 2;
      }
      if (cap.source === "INTERNAL_ADAPTER") score += 1;
      return { cap, score };
    });

    scored.sort((a, b) => b.score - a.score || a.cap.capabilityURN.localeCompare(b.cap.capabilityURN));
    return scored.slice(0, maxCount).map((s) => s.cap);
  }

  /**
   * Schema-driven required parameter validation for OperationalRoutingGate.
   * Returns missing/invalid required field metadata so callers can ask targeted clarifications
   * without hardcoding capability URNs outside CapabilityRegistry.
   */
  validateRequiredParameters(
    capabilityURN: string,
    params: Record<string, any>
  ): {
    valid: boolean;
    missingParameterName?: string;
    clarificationQuestion?: string;
    userExplanation?: string;
  } {
    const desc = this.getCapability(capabilityURN);
    if (!desc) return { valid: false, missingParameterName: "capabilityURN", userExplanation: "Unknown capability." };
    const schema = desc.parametersSchema || {};
    const required: string[] = Array.isArray(schema.required) ? schema.required : [];
    const properties: Record<string, any> = schema.properties || {};

    for (const field of required) {
      const val = params?.[field];
      const prop = properties[field] || {};
      const isEmptyString = typeof val === "string" && !val.trim();
      const isEmptyArray = Array.isArray(val) && val.filter(Boolean).length === 0;
      if (val === undefined || val === null || isEmptyString || isEmptyArray) {
        const humanFieldPrompts: Record<string, string> = {
          content: "What would you like me to note down?",
          title: "What should I call this?",
          startTime: "What time should this start?",
          endTime: "What time should this wrap up?",
          dueDate: "Which date works best for this?",
          dueTime: "What time should I put this down for?",
          query: "What would you like me to look up?",
          description: "Could you share a quick detail about this?",
        };
        const naturalField = field
          .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
          .replace(/[_.-]/g, " ")
          .toLowerCase();
        const fallbackPrompt = capabilityURN === "lifeos.memory.save_explicit" && field === "content"
          ? "What would you like me to remember?"
          : humanFieldPrompts[field] ||
            (prop.description
              ? `Could you share ${prop.description.toLowerCase()}?`
              : `What should the ${naturalField} be?`);
        return {
          valid: false,
          missingParameterName: field,
          clarificationQuestion: fallbackPrompt,
          userExplanation: `Required parameter '${field}' is missing for ${desc.displayName}.`,
        };
      }
      if (prop.format === "email" || (field === "to" && capabilityURN.includes(".email."))) {
        const list = Array.isArray(val) ? val.filter(Boolean) : [val];
        const hasValidEmail = list.some(
          (entry) => typeof entry === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry.trim())
        );
        if (!hasValidEmail) {
          const targetName = list[0] ? ` for ${String(list[0]).trim()}` : "";
          return {
            valid: false,
            missingParameterName: field,
            clarificationQuestion: `What email address${targetName} should I send this to?`,
            userExplanation: "A valid recipient email address is required before sending.",
          };
        }
      }
    }
    return { valid: true };
  }

  /**
   * Validates any value/object against a JSON Schema subset deterministically.
   */
  static validateObjectAgainstSchema(
    schema: Record<string, any> | undefined,
    value: any,
    options?: { allowDynamicRefs?: boolean }
  ): CapabilityValidationResult {
    if (!schema || schema.type !== "object") {
      return { valid: true };
    }

    if (value !== undefined && (typeof value !== "object" || value === null || Array.isArray(value))) {
      return {
        valid: false,
        reason: `Invalid payload type: expected object`,
        errors: [`Expected object payload`],
      };
    }

    const params = (value || {}) as Record<string, any>;
    const errors: string[] = [];
    const required: string[] = Array.isArray(schema.required) ? schema.required : [];
    const properties: Record<string, any> = schema.properties || {};

    // 1. Required fields check
    for (const reqField of required) {
      if (params[reqField] === undefined || params[reqField] === null) {
        errors.push(`Missing required parameter: "${reqField}"`);
      }
    }

    // 2. Reject undeclared properties when additionalProperties === false
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(params)) {
        if (!Object.prototype.hasOwnProperty.call(properties, key)) {
          errors.push(`Unknown parameter "${key}" is not allowed`);
        }
      }
    }

    // 3. Property type, enum, bounds, length, pattern, and array item checks
    for (const [key, propDef] of Object.entries(properties)) {
      let val = params[key];
      if (val === undefined || val === null) continue;
      if (options?.allowDynamicRefs && typeof val === "string" && val.startsWith("$ref:")) {
        continue;
      }

      // Case-insensitive enum coercion (e.g. "ACTIVE" -> "active") across all capabilities
      if (typeof val === "string" && Array.isArray(propDef?.enum) && !propDef.enum.includes(val)) {
        const matched = propDef.enum.find(
          (e: any) => typeof e === "string" && e.toLowerCase() === val.toLowerCase()
        );
        if (matched !== undefined) {
          params[key] = matched;
          val = matched;
        }
      }

      CapabilityRegistry.validatePropertyValue(key, val, propDef, errors, options);
    }

    if (errors.length > 0) {
      return {
        valid: false,
        reason: errors.join("; "),
        errors,
      };
    }

    return { valid: true };
  }

  private static validatePropertyValue(
    key: string,
    val: any,
    propDef: Record<string, any> | undefined,
    errors: string[],
    options?: { allowDynamicRefs?: boolean }
  ): void {
    if (!propDef) return;
    const expectedType = propDef.type;

    if (expectedType === "string") {
      if (typeof val !== "string") {
        errors.push(`Invalid type for "${key}": expected string, got ${typeof val}`);
        return;
      }
      if (typeof propDef.minLength === "number" && val.length < propDef.minLength) {
        errors.push(`Parameter "${key}" length ${val.length} is less than minLength ${propDef.minLength}`);
      }
      if (typeof propDef.maxLength === "number" && val.length > propDef.maxLength) {
        errors.push(`Parameter "${key}" length ${val.length} exceeds maxLength ${propDef.maxLength}`);
      }
      if (typeof propDef.pattern === "string" && !new RegExp(propDef.pattern).test(val)) {
        errors.push(`Parameter "${key}" does not match required pattern ${propDef.pattern}`);
      }
    } else if (expectedType === "number" || expectedType === "integer") {
      if (typeof val !== "number" || !Number.isFinite(val)) {
        errors.push(`Invalid type for "${key}": expected ${expectedType}, got ${typeof val}`);
        return;
      }
      if (expectedType === "integer" && !Number.isInteger(val)) {
        errors.push(`Invalid type for "${key}": expected integer, got non-integer ${val}`);
      }
      if (typeof propDef.minimum === "number" && val < propDef.minimum) {
        errors.push(`Parameter "${key}" (${val}) is below minimum ${propDef.minimum}`);
      }
      if (typeof propDef.maximum === "number" && val > propDef.maximum) {
        errors.push(`Parameter "${key}" (${val}) exceeds maximum ${propDef.maximum}`);
      }
    } else if (expectedType === "boolean") {
      if (typeof val !== "boolean") {
        errors.push(`Invalid type for "${key}": expected boolean, got ${typeof val}`);
        return;
      }
    } else if (expectedType === "array") {
      if (!Array.isArray(val)) {
        errors.push(`Invalid type for "${key}": expected array, got ${typeof val}`);
        return;
      }
      if (typeof propDef.minItems === "number" && val.length < propDef.minItems) {
        errors.push(`Parameter "${key}" has ${val.length} items, below minItems ${propDef.minItems}`);
      }
      if (typeof propDef.maxItems === "number" && val.length > propDef.maxItems) {
        errors.push(`Parameter "${key}" has ${val.length} items, exceeding maxItems ${propDef.maxItems}`);
      }
      if (propDef.items) {
        val.forEach((item, idx) => {
          CapabilityRegistry.validatePropertyValue(`${key}[${idx}]`, item, propDef.items, errors, options);
        });
      }
    } else if (expectedType === "object") {
      if (typeof val !== "object" || Array.isArray(val)) {
        errors.push(`Invalid type for "${key}": expected object, got ${Array.isArray(val) ? "array" : typeof val}`);
        return;
      }
      if (propDef.properties) {
        const nested = CapabilityRegistry.validateObjectAgainstSchema(propDef, val, options);
        if (!nested.valid && nested.errors) {
          for (const err of nested.errors) {
            errors.push(`${key}: ${err}`);
          }
        }
      }
    }

    if (Array.isArray(propDef.enum) && !propDef.enum.includes(val)) {
      errors.push(`Invalid value for "${key}": "${val}" is not in allowed enum [${propDef.enum.join(", ")}]`);
    }
  }

  /**
   * Validates parameters against a capability's JSON Schema parametersSchema.
   */
  validateParameters(capabilityURN: string, params: Record<string, any>): CapabilityValidationResult {
    const descriptor = this.capabilities.get(capabilityURN);
    if (!descriptor) {
      return {
        valid: false,
        reason: `UNKNOWN_CAPABILITY_URN: Capability "${capabilityURN}" is not registered in catalog.`,
        errors: [`Unregistered capability: ${capabilityURN}`],
      };
    }

    if (descriptor.status === "REVOKED") {
      return {
        valid: false,
        reason: `CAPABILITY_REVOKED: Capability "${capabilityURN}" has been revoked and cannot be executed.`,
        errors: [`Revoked capability: ${capabilityURN}`],
      };
    }

    return CapabilityRegistry.validateObjectAgainstSchema(descriptor.parametersSchema, params);
  }

  /**
   * Validates a capability output envelope against its declared outputSchema.
   */
  validateOutput(capabilityURN: string, output: Record<string, any>): CapabilityValidationResult {
    const descriptor = this.capabilities.get(capabilityURN);
    if (!descriptor) {
      return {
        valid: false,
        reason: `UNKNOWN_CAPABILITY_URN: Capability "${capabilityURN}" is not registered in catalog.`,
        errors: [`Unregistered capability: ${capabilityURN}`],
      };
    }
    if (!descriptor.outputSchema) {
      return { valid: true };
    }
    return CapabilityRegistry.validateObjectAgainstSchema(descriptor.outputSchema, output);
  }

  /**
   * Authoritative Four-Tier Provider Error Classification (Correction A)
   */
  classifyProviderError(capabilityURN: string | undefined, error: any): ProviderErrorClassification {
    // 1. Check for explicit error classification if provider supplied one
    if (error && typeof error === "object" && error.category && error.auditStatus) {
      return {
        category: error.category,
        isUncertainMutation: error.isUncertainMutation ?? (error.category === "AMBIGUOUS_PROVIDER_FAILURE"),
        auditStatus: error.auditStatus,
        nodeStatus: error.nodeStatus ?? (error.auditStatus === "SUCCEEDED" ? "VERIFICATION_PENDING" : error.auditStatus === "FAILED_CONFIRMED" ? "FAILED" : "OUTCOME_UNKNOWN"),
        safeToRetryWithoutProbe: error.safeToRetryWithoutProbe ?? (error.category === "DEFINITIVE_REJECTION"),
        code: error.code || "PROVIDER_CLASSIFIED_ERROR",
        message: error.message || String(error),
        rawError: error,
      };
    }

    const statusCode = error?.statusCode || error?.status || error?.response?.status;
    const msg = (error?.message || String(error || "")).toLowerCase();
    const code = String(error?.code || "").toUpperCase();

    // 2. Confirmed Success
    if (statusCode && statusCode >= 200 && statusCode < 300) {
      return {
        category: "CONFIRMED_SUCCESS",
        isUncertainMutation: false,
        auditStatus: "SUCCEEDED",
        nodeStatus: "VERIFICATION_PENDING",
        safeToRetryWithoutProbe: false,
        code: `HTTP_${statusCode}`,
        message: error?.message || `HTTP ${statusCode} Success`,
        rawError: error,
      };
    }

    // 3. Definitive Rejection (400, 401, 403, 404, 422, or explicit schema rejection)
    const isDefinitiveStatus = statusCode === 400 || statusCode === 401 || statusCode === 403 || statusCode === 404 || statusCode === 422;
    const isDefinitiveMsg =
      msg.includes("invalid parameter") ||
      msg.includes("schema validation failed") ||
      msg.includes("precondition failed") ||
      msg.includes("unauthorized") ||
      msg.includes("forbidden") ||
      msg.includes("not found") ||
      msg.includes("permission denied") ||
      msg.includes("eacces") ||
      msg.includes("access denied") ||
      msg.includes("unregistered_action_type") ||
      msg.includes("no kernel adapter") ||
      code === "INVALID_PARAMETER" ||
      code === "VALIDATION_ERROR" ||
      code === "RESOURCE_NOT_FOUND" ||
      code === "EACCES";

    if (isDefinitiveStatus || isDefinitiveMsg) {
      return {
        category: "DEFINITIVE_REJECTION",
        isUncertainMutation: false,
        auditStatus: "FAILED_CONFIRMED",
        nodeStatus: "FAILED",
        safeToRetryWithoutProbe: true,
        code: code || (statusCode ? `HTTP_${statusCode}` : "DEFINITIVE_REJECTION"),
        message: error?.message || `Definitive provider rejection (${statusCode || "precondition"})`,
        rawError: error,
      };
    }

    // 4. Ambiguous Provider Failure (500, 502, 503, 504, network timeouts, connection drops)
    const isAmbiguousStatus = statusCode >= 500 && statusCode < 600;
    const isNetworkError =
      code === "ETIMEDOUT" ||
      code === "ECONNRESET" ||
      code === "EPIPE" ||
      code === "ENOTFOUND" ||
      code === "ECONNREFUSED" ||
      msg.includes("timeout") ||
      msg.includes("timed out") ||
      msg.includes("socket hang up") ||
      msg.includes("connection reset") ||
      msg.includes("interrupted response") ||
      msg.includes("econnreset");

    if (isAmbiguousStatus || isNetworkError) {
      return {
        category: "AMBIGUOUS_PROVIDER_FAILURE",
        isUncertainMutation: true,
        auditStatus: "OUTCOME_UNKNOWN",
        nodeStatus: "OUTCOME_UNKNOWN",
        safeToRetryWithoutProbe: false,
        code: code || (statusCode ? `HTTP_${statusCode}` : "AMBIGUOUS_TIMEOUT"),
        message: error?.message || `Ambiguous provider failure (${statusCode || code})`,
        rawError: error,
      };
    }

    // 5. Unknown Provider Semantics (Fails closed into OUTCOME_UNKNOWN)
    return {
      category: "UNKNOWN_PROVIDER_SEMANTICS",
      isUncertainMutation: true,
      auditStatus: "OUTCOME_UNKNOWN",
      nodeStatus: "OUTCOME_UNKNOWN",
      safeToRetryWithoutProbe: false,
      code: code || "UNKNOWN_PROVIDER_ERROR",
      message: error?.message || "Unrecognized provider error semantics; failing closed to OUTCOME_UNKNOWN.",
      rawError: error,
    };
  }

  /**
   * Seeds standard LifeOS capabilities.
   */
  private seedStandardCapabilities(): void {
    const seed = (
      urn: string,
      source: CapabilitySource,
      category: string,
      displayName: string,
      description: string,
      paramsSchema: Record<string, any>,
      options: {
        operationKind?: CapabilityDescriptor["operationKind"];
        contextDomain?: CapabilityDescriptor["contextDomain"];
        targetEntityType?: string;
        reversibility?: CapabilityDescriptor["reversibility"];
        isIdempotent?: boolean;
        isReversible?: boolean;
        compensationCapabilityURN?: string;
        requiresApproval?: boolean;
        verificationMethod?: CapabilityDescriptor["verificationMethod"];
        observationProbeCapabilityURN?: string;
        requiredResources?: CapabilityDescriptor["requiredResources"];
        outputSchema?: Record<string, any>;
        timeoutMs?: number;
        tags?: string[];
      } = {}
    ) => {
      this.registerCapability({
        capabilityURN: urn,
        source,
        category,
        displayName,
        description,
        operationKind: options.operationKind,
        contextDomain: options.contextDomain,
        targetEntityType: options.targetEntityType,
        reversibility: options.reversibility || (options.isReversible ? "reversible_with_compensation" : "atomic_single_doc"),
        parametersSchema: paramsSchema,
        outputSchema: options.outputSchema,
        isIdempotent: options.isIdempotent ?? true,
        isReversible: options.isReversible ?? false,
        compensationCapabilityURN: options.compensationCapabilityURN,
        requiresApproval: options.requiresApproval ?? false,
        verificationMethod: options.verificationMethod ?? "NONE",
        observationProbeCapabilityURN: options.observationProbeCapabilityURN,
        requiredResources: options.requiredResources ?? [],
        timeoutMs: options.timeoutMs ?? 30000,
        tags: options.tags || [category, urn.split(".").pop() || ""],
        status: "ACTIVE",
      });
    };

    // --- Core Action Types ---
    seed("create_task", "INTERNAL_ADAPTER", "productivity", "Create Task", "Creates a new task in LifeOS", {
      type: "object",
      properties: { title: { type: "string" }, description: { type: "string" }, dueDate: { type: "string" } },
      required: ["title"],
    }, { operationKind: "CREATE", isIdempotent: false, isReversible: true, reversibility: "reversible_with_compensation", compensationCapabilityURN: "delete_task", verificationMethod: "READ_BACK" });

    seed("productivity.tasks.create_task", "INTERNAL_ADAPTER", "productivity", "Create Task", "Creates a new task in LifeOS", {
      type: "object",
      properties: { title: { type: "string" }, description: { type: "string" }, dueDate: { type: "string" } },
      required: ["title"],
    }, { operationKind: "CREATE", isIdempotent: false, isReversible: true, reversibility: "reversible_with_compensation", compensationCapabilityURN: "delete_task", verificationMethod: "READ_BACK" });

    seed("complete_task", "INTERNAL_ADAPTER", "productivity", "Complete Task", "Marks a task as completed", {
      type: "object",
      properties: { taskId: { type: "string" } },
      required: ["taskId"],
    }, { operationKind: "COMPLETE", isIdempotent: true, isReversible: true, reversibility: "reversible_with_compensation", compensationCapabilityURN: "update_task", verificationMethod: "READ_BACK" });

    seed("productivity.tasks.complete_task", "INTERNAL_ADAPTER", "productivity", "Complete Task", "Marks a task as completed", {
      type: "object",
      properties: { taskId: { type: "string" } },
      required: ["taskId"],
    }, { operationKind: "COMPLETE", isIdempotent: true, isReversible: true, reversibility: "reversible_with_compensation", compensationCapabilityURN: "update_task", verificationMethod: "READ_BACK" });

    seed("update_task", "INTERNAL_ADAPTER", "productivity", "Update Task", "Updates an existing task", {
      type: "object",
      properties: { taskId: { type: "string" } },
      required: ["taskId"],
    }, { operationKind: "UPDATE", isIdempotent: true, isReversible: true, reversibility: "reversible_with_compensation", verificationMethod: "READ_BACK" });

    seed("delete_task", "INTERNAL_ADAPTER", "productivity", "Delete Task", "Deletes a task by ID", {
      type: "object",
      properties: { taskId: { type: "string" } },
      required: ["taskId"],
    }, { operationKind: "DELETE", isIdempotent: true, isReversible: false, reversibility: "reversible_with_compensation", requiresApproval: true, verificationMethod: "READ_BACK" });

    seed("log_workout", "INTERNAL_ADAPTER", "health", "Log Workout", "Logs a workout session", {
      type: "object",
      properties: { workoutType: { type: "string" }, durationMinutes: { type: "number" } },
      required: ["workoutType", "durationMinutes"],
    }, { isIdempotent: false, isReversible: true, verificationMethod: "READ_BACK" });

    seed("schedule_alarm", "INTERNAL_ADAPTER", "wellness", "Schedule Alarm", "Schedules one or more device alarms (explicit times, range/interval cascade, relative minutes, or offset before a scheduled event)", {
      type: "object",
      properties: {
        times: { type: "array", items: { type: "string" } },
        range: { type: "object" },
        date: { type: "string" },
        relativeMinutesFromNow: { type: "number" },
        relativeToEventTitle: { type: "string" },
        offsetMinutes: { type: "number" },
        count: { type: "number" },
        intervalMinutes: { type: "number" },
        label: { type: "string" },
        purpose: { type: "string", enum: ["WAKE_UP", "NAP_WAKE", "REMINDER"] },
      },
    }, { operationKind: "CREATE", targetEntityType: "alarm", isIdempotent: false, isReversible: true, compensationCapabilityURN: "cancel_alarm", verificationMethod: "READ_BACK" });

    seed("list_alarms", "INTERNAL_ADAPTER", "wellness", "List Alarms", "Lists active and upcoming device alarms", {
      type: "object",
      properties: { includeHistory: { type: "boolean" } },
    }, { operationKind: "READ", targetEntityType: "alarm", isIdempotent: true, isReversible: false });

    seed("update_alarm", "INTERNAL_ADAPTER", "wellness", "Update Alarm", "Updates an existing alarm time, label, or enabled state", {
      type: "object",
      properties: { alarmId: { type: "string" }, localTime: { type: "string" }, localDate: { type: "string" }, label: { type: "string" }, enabled: { type: "boolean" } },
      required: ["alarmId"],
    }, { operationKind: "UPDATE", targetEntityType: "alarm", isIdempotent: true, isReversible: true });

    seed("cancel_alarm", "INTERNAL_ADAPTER", "wellness", "Cancel Alarm", "Cancels one or more scheduled alarms by ID, group, purpose, or date", {
      type: "object",
      properties: { alarmId: { type: "string" }, groupId: { type: "string" }, purpose: { type: "string" }, localDate: { type: "string" }, cancelAllUpcoming: { type: "boolean" } },
    }, { operationKind: "CANCEL", targetEntityType: "alarm", isIdempotent: true, isReversible: false });

    seed("record_sleep_transition", "INTERNAL_ADAPTER", "wellness", "Record Sleep Transition", "Records bedtime or nap transition with semantic 1-5 mood, stress, and energy", {
      type: "object",
      properties: {
        sleepKind: { type: "string", enum: ["MAIN_SLEEP", "NAP", "AUTO"] },
        durationHintMinutes: { type: "number" },
        eodMood: { type: "number" },
        eodStrain: { type: "number" },
        eodEnergy: { type: "number" },
      },
    }, { operationKind: "UPDATE", targetEntityType: "sleep_session", isIdempotent: true, isReversible: false });

    seed("record_morning_checkin", "INTERNAL_ADAPTER", "wellness", "Record Morning Check-in", "Logs morning sleep quality and energy (auto-computes sleep hours and disarms wake cascade) or nap wake recovery", {
      type: "object",
      properties: {
        wakeKind: { type: "string", enum: ["MAIN_WAKE", "NAP_WAKE"] },
        sleepQuality: { type: "number" },
        morningEnergy: { type: "number" },
        refreshedScore: { type: "number" },
      },
    }, { operationKind: "UPDATE", targetEntityType: "sleep_session", isIdempotent: true, isReversible: false });

    // --- Goal & Habit Co-Design Capabilities (V3) ---
    seed("propose_goal", "INTERNAL_ADAPTER", "productivity", "Propose Goal or Habit", "Creates a structured pending GoalProposal draft (either finite_deliverable with dated milestones/tasks or habitual_cadence with weighted signals) for user review before creation", {
      type: "object",
      properties: {
        title: { type: "string" },
        description: { type: "string" },
        nature: { type: "string", enum: ["finite_deliverable", "habitual_cadence"] },
        type: { type: "string" },
        horizon: { type: "string" },
        targetCompletionDate: { type: "string" },
        definitionOfDone: { type: "string" },
        cadence: { type: "string", enum: ["daily", "weekly", "flexible"] },
        rules: { type: "object" },
        signals: { type: "array" },
        newSignals: { type: "array" },
        milestones: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              description: { type: "string" },
              targetDate: { type: "string" },
              tasks: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    title: { type: "string" },
                    dueDate: { type: "string" },
                    dueTime: { type: "string" },
                    estimatedMinutes: { type: "number" },
                    priority: { type: "string", enum: ["low", "medium", "high"] },
                  },
                },
              },
            },
          },
        },
        researchContext: { type: "array" },
        capacityContext: { type: "object" },
      },
      required: ["title"],
    }, { operationKind: "CREATE", targetEntityType: "goal_proposal", isIdempotent: false, isReversible: true, compensationCapabilityURN: "discard_goal_proposal" });

    seed("revise_goal_proposal", "INTERNAL_ADAPTER", "productivity", "Revise Goal Proposal", "Updates the active pending GoalProposal draft with user edits (signals, weights, cadence, milestone dates, tasks)", {
      type: "object",
      properties: {
        proposalId: { type: "string" },
        modificationInstructions: { type: "string" },
        updates: { type: "object" },
      },
    }, { operationKind: "UPDATE", targetEntityType: "goal_proposal", isIdempotent: true, isReversible: true });

    seed("confirm_goal", "INTERNAL_ADAPTER", "productivity", "Confirm Goal Proposal", "Confirms a pending GoalProposal (creating the Goal, dated milestones, linked tasks, and GoalStats) or confirms a proposed goal by ID", {
      type: "object",
      properties: {
        proposalId: { type: "string" },
        goalId: { type: "string" },
        action: { type: "string", enum: ["confirm", "reject", "modify"] },
        modificationInstructions: { type: "string" },
        updates: { type: "object" },
      },
    }, { operationKind: "CREATE", targetEntityType: "goal", isIdempotent: false, isReversible: true, compensationCapabilityURN: "delete_goal" });

    seed("discard_goal_proposal", "INTERNAL_ADAPTER", "productivity", "Discard Goal Proposal", "Cancels the active pending GoalProposal draft", {
      type: "object",
      properties: {
        proposalId: { type: "string" },
      },
    }, { operationKind: "CANCEL", targetEntityType: "goal_proposal", isIdempotent: true, isReversible: false });

    seed("create_goal", "INTERNAL_ADAPTER", "productivity", "Create Goal", "Directly creates an active Goal (finite deliverable or supporting habit)", {
      type: "object",
      properties: {
        title: { type: "string" },
        description: { type: "string" },
        nature: { type: "string", enum: ["finite_deliverable", "habitual_cadence"] },
        cadence: { type: "string" },
        horizon: { type: "string" },
        targetCompletionDate: { type: "string" },
        signals: { type: "array" },
        milestones: { type: "array" },
      },
      required: ["title"],
    }, { operationKind: "CREATE", targetEntityType: "goal", isIdempotent: false, isReversible: true, compensationCapabilityURN: "delete_goal" });

    seed("update_goal", "INTERNAL_ADAPTER", "productivity", "Update Goal", "Updates an existing Goal's metadata, milestones, cadence, or signals", {
      type: "object",
      properties: {
        goalId: { type: "string" },
        title: { type: "string" },
        status: { type: "string" },
        signals: { type: "array" },
        milestones: { type: "array" },
      },
      required: ["goalId"],
    }, { operationKind: "UPDATE", targetEntityType: "goal", isIdempotent: true, isReversible: true });

    seed("delete_goal", "INTERNAL_ADAPTER", "productivity", "Delete Goal", "Archives or deletes a Goal by ID", {
      type: "object",
      properties: {
        goalId: { type: "string" },
      },
      required: ["goalId"],
    }, { operationKind: "CANCEL", targetEntityType: "goal", isIdempotent: true, isReversible: false });

    seed("log_signal", "INTERNAL_ADAPTER", "wellness", "Log Habit Signal", "Logs a built-in or custom habit signal into today's DailyLog so habit scores and goal pressure update immediately", {
      type: "object",
      properties: {
        signalKey: { type: "string" },
        value: {},
        date: { type: "string" },
        note: { type: "string" },
      },
      required: ["signalKey"],
    }, { operationKind: "CREATE", targetEntityType: "activity", isIdempotent: false, isReversible: false });

    // --- Task Rescheduling, Priority & Active Execution ---
    seed("reschedule_task", "INTERNAL_ADAPTER", "productivity", "Reschedule Task", "Moves an existing task to a new due date or time", {
      type: "object",
      properties: {
        taskId: { type: "string" },
        title: { type: "string" },
        dueDate: { type: "string" },
        dueTime: { type: "string" },
      },
    }, { operationKind: "RESCHEDULE", targetEntityType: "task", isIdempotent: true, isReversible: true });

    seed("adjust_task_priority", "INTERNAL_ADAPTER", "productivity", "Adjust Task Priority", "Changes a task's priority (low, medium, high)", {
      type: "object",
      properties: {
        taskId: { type: "string" },
        title: { type: "string" },
        priority: { type: "string", enum: ["low", "medium", "high"] },
      },
      required: ["priority"],
    }, { operationKind: "UPDATE", targetEntityType: "task", isIdempotent: true, isReversible: true });

    seed("start_execution", "INTERNAL_ADAPTER", "productivity", "Start Execution", "Starts a live focus/execution timer for a task or block", {
      type: "object",
      properties: {
        entityId: { type: "string" },
        title: { type: "string" },
        plannedMinutes: { type: "number" },
      },
    }, { operationKind: "UPDATE", targetEntityType: "task", isIdempotent: true, isReversible: true });

    seed("pause_execution", "INTERNAL_ADAPTER", "productivity", "Pause Execution", "Pauses the currently active focus session", {
      type: "object",
      properties: { entityId: { type: "string" }, reason: { type: "string" } },
    }, { operationKind: "UPDATE", targetEntityType: "task", isIdempotent: true, isReversible: true });

    seed("defer_execution", "INTERNAL_ADAPTER", "productivity", "Defer Execution", "Defers or extends the active or upcoming focus block", {
      type: "object",
      properties: { entityId: { type: "string" }, deferMinutes: { type: "number" }, reason: { type: "string" } },
    }, { operationKind: "UPDATE", targetEntityType: "task", isIdempotent: true, isReversible: true });

    // --- Health, Nutrition, Wellness & Context Mode ---
    seed("log_meal", "INTERNAL_ADAPTER", "health", "Log Meal", "Logs a meal and estimates calories/macros", {
      type: "object",
      properties: {
        description: { type: "string" },
        mealType: { type: "string" },
        calories: { type: "number" },
        date: { type: "string" },
      },
      required: ["description"],
    }, { operationKind: "CREATE", targetEntityType: "meal", isIdempotent: false, isReversible: false });

    seed("log_workout", "INTERNAL_ADAPTER", "health", "Log Workout", "Logs a gym or exercise session", {
      type: "object",
      properties: {
        workoutType: { type: "string" },
        name: { type: "string" },
        durationMinutes: { type: "number" },
        exercises: { type: "array" },
        date: { type: "string" },
      },
    }, { operationKind: "CREATE", targetEntityType: "workout", isIdempotent: false, isReversible: false });

    seed("modify_workout", "INTERNAL_ADAPTER", "health", "Modify Workout", "Modifies an existing workout plan or logged session", {
      type: "object",
      properties: {
        workoutId: { type: "string" },
        name: { type: "string" },
        exercises: { type: "array" },
        notes: { type: "string" },
      },
    }, { operationKind: "UPDATE", targetEntityType: "workout", isIdempotent: true, isReversible: true });

    seed("update_weight", "INTERNAL_ADAPTER", "health", "Update Weight", "Records the user's body weight", {
      type: "object",
      properties: {
        weight: { type: "number" },
        unit: { type: "string", enum: ["kg", "lb"] },
        date: { type: "string" },
      },
      required: ["weight"],
    }, { operationKind: "CREATE", targetEntityType: "weight", isIdempotent: false, isReversible: false });

    seed("record_mental_estimate", "INTERNAL_ADAPTER", "wellness", "Record Mental Check-in", "Logs energy, stress, mood, or focus check-in scores", {
      type: "object",
      properties: {
        energy: { type: "number" },
        stress: { type: "number" },
        mood: { type: "number" },
        focus: { type: "number" },
        anxiety: { type: "number" },
        notes: { type: "string" },
      },
    }, { operationKind: "CREATE", targetEntityType: "activity", isIdempotent: false, isReversible: false });

    seed("apply_recovery_constraint", "INTERNAL_ADAPTER", "wellness", "Apply Recovery Constraint", "Applies a temporary recovery constraint reducing strain/demand", {
      type: "object",
      properties: {
        reason: { type: "string" },
        durationHours: { type: "number" },
        intensityCap: { type: "string" },
      },
    }, { operationKind: "UPDATE", targetEntityType: "context_mode", isIdempotent: true, isReversible: true });

    seed("log_activity", "INTERNAL_ADAPTER", "wellness", "Log Activity", "Logs a general daily activity or habit occurrence", {
      type: "object",
      properties: {
        activityType: { type: "string" },
        durationMinutes: { type: "number" },
        notes: { type: "string" },
        date: { type: "string" },
      },
      required: ["activityType"],
    }, { operationKind: "CREATE", targetEntityType: "activity", isIdempotent: false, isReversible: false });

    seed("set_context_mode", "INTERNAL_ADAPTER", "wellness", "Set Life Season Mode", "Activates a seasonal context mode (sprint, sanctuary, sabbatical, recovery)", {
      type: "object",
      properties: {
        mode: { type: "string" },
        reason: { type: "string" },
        endDate: { type: "string" },
      },
      required: ["mode"],
    }, { operationKind: "UPDATE", targetEntityType: "context_mode", isIdempotent: true, isReversible: true });

    seed("clear_context_mode", "INTERNAL_ADAPTER", "wellness", "Clear Life Season Mode", "Clears the active context mode and returns to baseline", {
      type: "object",
      properties: { reason: { type: "string" } },
    }, { operationKind: "UPDATE", targetEntityType: "context_mode", isIdempotent: true, isReversible: false });

    // --- Temporal & RoutineAI Schedule Capabilities (V3) ---
    seed("schedule_occurrence", "INTERNAL_ADAPTER", "productivity", "Schedule Occurrence", "Schedules a single timeline block or routine occurrence", {
      type: "object",
      properties: {
        title: { type: "string" },
        dateOnly: { type: "string" },
        startTime: { type: "string" },
        durationMinutes: { type: "number" },
        kind: { type: "string" },
      },
      required: ["title", "dateOnly", "startTime"],
    }, { operationKind: "CREATE", targetEntityType: "schedule_block", isIdempotent: false, isReversible: true, compensationCapabilityURN: "cancel_occurrence" });

    seed("reschedule_occurrence", "INTERNAL_ADAPTER", "productivity", "Reschedule Occurrence", "Moves or resizes an existing timeline block", {
      type: "object",
      properties: {
        occurrenceId: { type: "string" },
        newDateOnly: { type: "string" },
        newStartTime: { type: "string" },
        newDurationMinutes: { type: "number" },
      },
    }, { operationKind: "RESCHEDULE", targetEntityType: "schedule_block", isIdempotent: true, isReversible: true });

    seed("cancel_occurrence", "INTERNAL_ADAPTER", "productivity", "Cancel Schedule Occurrence", "Cancels or skips a single timeline occurrence", {
      type: "object",
      properties: {
        occurrenceId: { type: "string" },
        title: { type: "string" },
        dateOnly: { type: "string" },
        status: { type: "string", enum: ["CANCELLED", "SKIPPED"] },
      },
    }, { operationKind: "CANCEL", targetEntityType: "schedule_block", isIdempotent: true, isReversible: true });

    seed("create_temporal_series", "INTERNAL_ADAPTER", "productivity", "Create Recurring Schedule Series", "Creates a recurring timeline series template and generates upcoming occurrences", {
      type: "object",
      properties: {
        title: { type: "string" },
        kind: { type: "string" },
        baseStartTime: { type: "string" },
        baseDurationMinutes: { type: "number" },
        recurrence: { type: "object" },
      },
      required: ["title"],
    }, { operationKind: "CREATE", targetEntityType: "schedule_block", isIdempotent: false, isReversible: true, compensationCapabilityURN: "delete_temporal_series" });

    seed("delete_temporal_series", "INTERNAL_ADAPTER", "productivity", "Delete Recurring Schedule Series", "Archives one or all matching recurring schedule series and cancels all upcoming occurrences while preserving past history", {
      type: "object",
      properties: {
        seriesId: { type: "string" },
        seriesIds: { type: "array", items: { type: "string" } },
        matchAll: { type: "boolean" },
        startTime: { type: "string" },
        daysOfWeek: { type: "array", items: { type: "number" } },
        title: { type: "string" },
        effectiveFromDate: { type: "string" },
        preservePastHistory: { type: "boolean" },
        reason: { type: "string" },
      },
    }, { operationKind: "DELETE", targetEntityType: "schedule_block", isIdempotent: true, isReversible: true });

    seed("cancel_schedule_range", "INTERNAL_ADAPTER", "productivity", "Cancel Schedule Range", "Cancels or skips matching schedule blocks across a bounded date range without ending the recurring series", {
      type: "object",
      properties: {
        startDate: { type: "string" },
        endDate: { type: "string" },
        seriesId: { type: "string" },
        title: { type: "string" },
        daysOfWeek: { type: "array", items: { type: "number" } },
        kind: { type: "string" },
        targetStatus: { type: "string", enum: ["CANCELLED", "SKIPPED"] },
      },
      required: ["startDate", "endDate"],
    }, { operationKind: "CANCEL", targetEntityType: "schedule_block", isIdempotent: true, isReversible: true });

    seed("log_execution_interval", "INTERNAL_ADAPTER", "productivity", "Log Execution Interval", "Records a completed work or focus interval on the timeline", {
      type: "object",
      properties: {
        title: { type: "string" },
        startedAtMs: { type: "number" },
        endedAtMs: { type: "number" },
      },
      required: ["title", "startedAtMs", "endedAtMs"],
    }, { operationKind: "CREATE", targetEntityType: "schedule_block", isIdempotent: false, isReversible: false });

    seed("synthesis", "INTERNAL_ADAPTER", "synthesis", "Synthesize Information", "Synthesizes data across steps", {
      type: "object",
      properties: { targetPrompt: { type: "string" }, sourceStepId: { type: "string" } },
      required: ["targetPrompt"],
    }, { isIdempotent: true, isReversible: false, verificationMethod: "NONE" });

    seed("external_capability_action", "INTERNAL_ADAPTER", "general", "External Action", "Generic external action wrapper", {
      type: "object",
      properties: { capabilityURN: { type: "string" }, parameters: { type: "object" } },
      required: ["capabilityURN"],
    }, { isIdempotent: false, isReversible: false });

    // --- Productivity Domain ---
    seed("productivity.email.search_messages", "MODULAR_PROVIDER", "productivity", "Search Emails", "Searches user emails", {
      type: "object",
      properties: { query: { type: "string" }, maxResults: { type: "number" } },
      required: ["query"],
    }, { operationKind: "READ", targetEntityType: "email", isIdempotent: true, verificationMethod: "NONE", tags: ["email", "search", "gmail"] });

    seed("productivity.email.read_message", "MODULAR_PROVIDER", "productivity", "Read Email", "Reads an email message", {
      type: "object",
      properties: { messageId: { type: "string" }, query: { type: "string" }, sender: { type: "string" }, index: { type: "number" }, intent: { type: "string" }, summarize: { type: "boolean" } },
    }, { operationKind: "READ", targetEntityType: "email", isIdempotent: true, tags: ["email", "read", "gmail"] });

    seed("productivity.email.read_thread", "MODULAR_PROVIDER", "productivity", "Read Email Thread", "Reads an email thread", {
      type: "object",
      properties: { threadId: { type: "string" } },
      required: ["threadId"],
    }, { operationKind: "READ", targetEntityType: "email", isIdempotent: true, tags: ["email", "thread", "gmail"] });

    seed("productivity.email.create_draft", "MODULAR_PROVIDER", "productivity", "Create Draft Email", "Creates an email draft", {
      type: "object",
      properties: { to: { type: "array" }, subject: { type: "string" }, bodyText: { type: "string" }, body: { type: "string" } },
      required: ["subject"],
    }, { operationKind: "CREATE", targetEntityType: "email", isIdempotent: false, isReversible: true, verificationMethod: "OBSERVATION_PROBE", observationProbeCapabilityURN: "productivity.email.search_messages", tags: ["email", "draft", "gmail"] });

    seed("productivity.email.update_draft", "MODULAR_PROVIDER", "productivity", "Update Draft Email", "Updates an email draft", {
      type: "object",
      properties: { draftId: { type: "string" }, subject: { type: "string" }, bodyText: { type: "string" }, body: { type: "string" } },
      required: ["draftId"],
    }, { operationKind: "UPDATE", targetEntityType: "email", isIdempotent: true, isReversible: true, verificationMethod: "OBSERVATION_PROBE", tags: ["email", "draft", "gmail"] });

    seed("productivity.email.send_message", "MODULAR_PROVIDER", "productivity", "Send Email", "Sends an email message", {
      type: "object",
      properties: { to: { type: "array" }, subject: { type: "string" }, bodyText: { type: "string" }, body: { type: "string" } },
      required: ["to", "subject"],
    }, { operationKind: "CREATE", targetEntityType: "email", isIdempotent: false, isReversible: false, requiresApproval: true, verificationMethod: "POLL", tags: ["email", "send", "gmail"] });

    seed("productivity.storage.read_file", "MODULAR_PROVIDER", "productivity", "Read File", "Reads file content from local or remote storage", {
      type: "object",
      properties: { path: { type: "string" }, intent: { type: "string" }, summarize: { type: "boolean" } },
      required: ["path"],
    }, {
      operationKind: "READ",
      contextDomain: "TASKS",
      targetEntityType: "file",
      isIdempotent: true,
      requiredResources: [{ type: "FILESYSTEM", uriTemplate: "{path}", accessMode: "SHARED_READ" }],
      verificationMethod: "READ_BACK",
      tags: ["storage", "filesystem", "read"],
    });

    seed("productivity.storage.write_file", "MODULAR_PROVIDER", "productivity", "Write File", "Writes content to file", {
      type: "object",
      properties: { path: { type: "string" }, content: { type: "string" } },
      required: ["path", "content"],
    }, {
      operationKind: "CREATE",
      targetEntityType: "file",
      isIdempotent: true,
      isReversible: true,
      requiresApproval: true,
      requiredResources: [{ type: "FILESYSTEM", uriTemplate: "{path}", accessMode: "EXCLUSIVE_LOCK" }],
      verificationMethod: "READ_BACK",
      tags: ["storage", "filesystem", "write"],
    });

    seed("productivity.storage.list_files", "MODULAR_PROVIDER", "productivity", "List Files", "Lists files in directory", {
      type: "object",
      properties: { path: { type: "string" }, pattern: { type: "string" }, extension: { type: "string" }, type: { type: "string" } },
    }, { operationKind: "READ", targetEntityType: "file", isIdempotent: true, tags: ["storage", "filesystem", "list"] });

    seed("productivity.calendar.create_event", "MODULAR_PROVIDER", "productivity", "Create Calendar Event", "Creates a new calendar event", {
      type: "object",
      properties: { title: { type: "string" }, startTime: { type: "string" }, endTime: { type: "string" } },
      required: ["title", "startTime"],
    }, {
      operationKind: "CREATE",
      targetEntityType: "calendar_event",
      isIdempotent: false,
      isReversible: true,
      requiresApproval: true,
      compensationCapabilityURN: "productivity.calendar.delete_event",
      verificationMethod: "OBSERVATION_PROBE",
      observationProbeCapabilityURN: "productivity.calendar.read_events",
      tags: ["calendar", "event"],
    });

    seed("productivity.calendar.read_events", "MODULAR_PROVIDER", "productivity", "Read Calendar Events", "Reads calendar events", {
      type: "object",
      properties: { timeMin: { type: "string" }, timeMax: { type: "string" } },
    }, { operationKind: "READ", isIdempotent: true, tags: ["calendar", "events"] });

    seed("productivity.calendar.update_event", "MODULAR_PROVIDER", "productivity", "Update Calendar Event", "Updates an event", {
      type: "object",
      properties: { eventId: { type: "string" } },
      required: ["eventId"],
    }, { isIdempotent: true, isReversible: true, verificationMethod: "OBSERVATION_PROBE", tags: ["calendar", "event"] });

    seed("productivity.calendar.delete_event", "MODULAR_PROVIDER", "productivity", "Delete Calendar Event", "Deletes a calendar event", {
      type: "object",
      properties: { eventId: { type: "string" } },
      required: ["eventId"],
    }, { isIdempotent: true, isReversible: false, requiresApproval: true, verificationMethod: "READ_BACK", tags: ["calendar", "event"] });

    seed("productivity.task.create_external", "MODULAR_PROVIDER", "productivity", "Create External Task", "Creates task in external provider", {
      type: "object",
      properties: { title: { type: "string" } },
      required: ["title"],
    }, { isIdempotent: false, isReversible: true, tags: ["tasks", "external"] });

    seed("productivity.task.sync_tasks", "MODULAR_PROVIDER", "productivity", "Sync External Tasks", "Syncs tasks", {
      type: "object",
      properties: {},
    }, { operationKind: "READ", isIdempotent: true, tags: ["tasks", "sync"] });

    seed("productivity.git.create_issue", "MODULAR_PROVIDER", "productivity", "Create Git Issue", "Creates a GitHub issue", {
      type: "object",
      properties: { repo: { type: "string" }, title: { type: "string" }, body: { type: "string" } },
      required: ["repo", "title"],
    }, { isIdempotent: false, isReversible: false, tags: ["git", "github", "issue"] });

    seed("productivity.git.list_prs", "MODULAR_PROVIDER", "productivity", "List Git Pull Requests", "Lists pull requests", {
      type: "object",
      properties: { repo: { type: "string" } },
      required: ["repo"],
    }, { operationKind: "READ", isIdempotent: true, tags: ["git", "github", "pr"] });

    seed("productivity.git.list_repos", "MODULAR_PROVIDER", "productivity", "List Git Repositories", "Lists repositories", {
      type: "object",
      properties: {},
    }, { operationKind: "READ", isIdempotent: true, tags: ["git", "github", "repos"] });

    seed("productivity.git.search_code", "MODULAR_PROVIDER", "productivity", "Search Git Code", "Searches code in repo", {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    }, { operationKind: "READ", isIdempotent: true, tags: ["git", "github", "code"] });

    seed("productivity.contacts.search_contacts", "MODULAR_PROVIDER", "productivity", "Search Contacts", "Searches user contacts", {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    }, { operationKind: "READ", isIdempotent: true, tags: ["contacts", "search"] });

    seed("productivity.contacts.get_contact", "MODULAR_PROVIDER", "productivity", "Get Contact", "Gets contact details", {
      type: "object",
      properties: { contactId: { type: "string" } },
      required: ["contactId"],
    }, { operationKind: "READ", isIdempotent: true, tags: ["contacts"] });

    // --- Health & Wellness Domain ---
    seed("health.activity.record_workout", "MODULAR_PROVIDER", "health", "Record Workout Telemetry", "Records workout telemetry", {
      type: "object",
      properties: { workoutType: { type: "string" }, durationMinutes: { type: "number" } },
      required: ["workoutType"],
    }, { isIdempotent: false, isReversible: true, tags: ["health", "workout"] });

    seed("health.activity.sync_telemetry", "MODULAR_PROVIDER", "health", "Sync Health Telemetry", "Syncs health metrics", {
      type: "object",
      properties: {},
    }, { isIdempotent: true, tags: ["health", "sync"] });

    seed("health.biometrics.read_sleep", "MODULAR_PROVIDER", "health", "Read Sleep Biometrics", "Reads sleep data", {
      type: "object",
      properties: {},
    }, { operationKind: "READ", isIdempotent: true, tags: ["health", "sleep"] });

    seed("health.biometrics.read_daily_summary", "MODULAR_PROVIDER", "health", "Read Daily Health Summary", "Reads daily health summary", {
      type: "object",
      properties: {},
    }, { operationKind: "READ", isIdempotent: true, tags: ["health", "summary"] });

    seed("health.nutrition.log_food", "MODULAR_PROVIDER", "health", "Log Nutrition Food", "Logs nutrition food entry", {
      type: "object",
      properties: { foodName: { type: "string" }, calories: { type: "number" } },
      required: ["foodName"],
    }, { isIdempotent: false, isReversible: true, tags: ["health", "nutrition"] });

    seed("wellness.media.playback_control", "MODULAR_PROVIDER", "wellness", "Media Playback Control", "Controls media playback", {
      type: "object",
      properties: { action: { type: "string" } },
      required: ["action"],
    }, { isIdempotent: true, tags: ["media", "music"] });

    seed("wellness.media.read_current_track", "MODULAR_PROVIDER", "wellness", "Read Current Track", "Reads active playing track", {
      type: "object",
      properties: {},
    }, { operationKind: "READ", isIdempotent: true, tags: ["media", "music"] });

    seed("wellness.smarthome.set_light_state", "MODULAR_PROVIDER", "wellness", "Set Smart Light State", "Sets smart light status", {
      type: "object",
      properties: { lightId: { type: "string" }, on: { type: "boolean" } },
      required: ["lightId", "on"],
    }, { isIdempotent: true, tags: ["smarthome", "lights"] });

    seed("wellness.smarthome.set_thermostat", "MODULAR_PROVIDER", "wellness", "Set Smart Thermostat", "Sets thermostat temperature", {
      type: "object",
      properties: { temperature: { type: "number" } },
      required: ["temperature"],
    }, { isIdempotent: true, tags: ["smarthome", "thermostat"] });

    // --- Context & Mobility Domain ---
    seed("context.system.read_clipboard", "INTERNAL_ADAPTER", "context", "Read Clipboard", "Reads clipboard text", {
      type: "object",
      properties: {},
    }, { operationKind: "READ", isIdempotent: true, tags: ["system", "clipboard"] });

    seed("context.system.search_web", "INTERNAL_ADAPTER", "context", "Search Web", "Always-on built-in web research engine returning grounded sources and coverage status", {
      type: "object",
      properties: { query: { type: "string" }, maxResults: { type: "number" } },
      required: ["query"],
    }, { operationKind: "READ", isIdempotent: true, tags: ["search", "web", "research"] });

    seed("lifeos.research.web_search", "INTERNAL_ADAPTER", "context", "Web Research", "Always-on built-in web research engine for up-to-date facts, curricula, technical docs, and roadmaps. Returns grounded sources and coverageStatus (VERIFIED_WEB | INSUFFICIENT_EVIDENCE | SEARCH_UNAVAILABLE).", {
      type: "object",
      properties: {
        query: { type: "string" },
        maxResults: { type: "number" },
        freshness: { type: "string", enum: ["evergreen", "live"] },
      },
      required: ["query"],
    }, { operationKind: "READ", isIdempotent: true, tags: ["search", "web", "research", "read"] });

    seed("lifeos.research.fetch_url", "INTERNAL_ADAPTER", "context", "Analyze Webpage or GitHub Repo", "Reads and analyzes a public webpage, documentation link, article, or GitHub repository URL safely (SSRF-protected). Returns metadata, README/content, and clean error notes when a repo is private or misspelled.", {
      type: "object",
      properties: {
        url: { type: "string" },
        focus: { type: "string" },
      },
      required: ["url"],
    }, { operationKind: "READ", isIdempotent: true, tags: ["url", "github", "webpage", "read", "analyze", "research"] });

    seed("propose_task_batch", "INTERNAL_ADAPTER", "productivity", "Propose Daily Task Batch", "Creates a durable pending TaskBatchProposal (rolling-wave day-by-day action steps with variable durations 15m-180m+) linked to a goal, milestone, or parent task for user review before creation.", {
      type: "object",
      properties: {
        title: { type: "string" },
        goalId: { type: "string" },
        goalTitle: { type: "string" },
        milestoneId: { type: "string" },
        milestoneTitle: { type: "string" },
        parentTaskId: { type: "string" },
        parentTaskTitle: { type: "string" },
        tasks: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              description: { type: "string" },
              dueDate: { type: "string" },
              dueTime: { type: "string" },
              estimatedMinutes: { type: "number" },
              priority: { type: "string", enum: ["low", "medium", "high"] },
            },
          },
        },
      },
      required: ["title", "tasks"],
    }, { operationKind: "CREATE", targetEntityType: "task_batch_proposal", isIdempotent: false, isReversible: true, compensationCapabilityURN: "discard_task_batch" });

    seed("revise_task_batch", "INTERNAL_ADAPTER", "productivity", "Revise Task Batch Proposal", "Updates the active pending TaskBatchProposal (shifting dates, skipping a day, adjusting variable durations, adding/removing steps).", {
      type: "object",
      properties: {
        batchId: { type: "string" },
        modificationInstructions: { type: "string" },
        updates: { type: "object" },
      },
    }, { operationKind: "UPDATE", targetEntityType: "task_batch_proposal", isIdempotent: true, isReversible: true });

    seed("confirm_task_batch", "INTERNAL_ADAPTER", "productivity", "Confirm Task Batch Proposal", "Confirms and materializes every task inside the pending TaskBatchProposal into MongoDB Tasks linked to its goal/milestone/parent task and projected onto the Timeline.", {
      type: "object",
      properties: {
        batchId: { type: "string" },
        action: { type: "string", enum: ["confirm", "reject"] },
      },
    }, { operationKind: "CREATE", targetEntityType: "task", isIdempotent: false, isReversible: false });

    seed("discard_task_batch", "INTERNAL_ADAPTER", "productivity", "Discard Task Batch Proposal", "Discards the active pending TaskBatchProposal draft.", {
      type: "object",
      properties: {
        batchId: { type: "string" },
      },
    }, { operationKind: "CANCEL", targetEntityType: "task_batch_proposal", isIdempotent: true, isReversible: false });

    seed("lifeos.planning.find_capacity_slots", "INTERNAL_ADAPTER", "productivity", "Find Capacity Slots", "Finds optimal conflict-free daily schedule windows matched to the user's live schedule, 14-day circadian energy curve, focus preferences, and current goal load.", {
      type: "object",
      properties: {
        startDate: { type: "string" },
        horizonDays: { type: "number" },
        sessionDurationMinutes: { type: "number" },
        slotsPerDay: { type: "number" },
        preferredTimeOfDay: { type: "string", enum: ["morning", "afternoon", "evening", "any"] },
      },
    }, { operationKind: "READ", isIdempotent: true, tags: ["planning", "schedule", "energy", "capacity", "read"] });

    seed("context.system.open_url", "INTERNAL_ADAPTER", "context", "Open URL", "Opens a URL in default browser", {
      type: "object",
      properties: { url: { type: "string" } },
      required: ["url"],
    }, { isIdempotent: true, tags: ["system", "browser"] });

    seed("context.environment.read_weather", "MODULAR_PROVIDER", "context", "Read Weather", "Reads current weather", {
      type: "object",
      properties: { location: { type: "string" } },
    }, { operationKind: "READ", isIdempotent: true, tags: ["weather"] });

    seed("context.environment.get_forecast", "MODULAR_PROVIDER", "context", "Get Weather Forecast", "Gets weather forecast", {
      type: "object",
      properties: { location: { type: "string" }, days: { type: "number" } },
    }, { operationKind: "READ", isIdempotent: true, tags: ["weather", "forecast"] });

    seed("travel.itinerary.generate", "MODULAR_PROVIDER", "travel", "Generate Travel Itinerary", "Generates travel itinerary", {
      type: "object",
      properties: { destination: { type: "string" } },
      required: ["destination"],
    }, { isIdempotent: true, tags: ["travel"] });

    seed("travel.places.search", "MODULAR_PROVIDER", "travel", "Search Places", "Searches places or landmarks", {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    }, { isIdempotent: true, tags: ["travel", "places"] });

    seed("travel.flights.search", "MODULAR_PROVIDER", "travel", "Search Flights", "Searches flight options", {
      type: "object",
      properties: { origin: { type: "string" }, destination: { type: "string" } },
      required: ["origin", "destination"],
    }, { isIdempotent: true, tags: ["travel", "flights"] });

    seed("travel.hotels.search", "MODULAR_PROVIDER", "travel", "Search Hotels", "Searches hotels", {
      type: "object",
      properties: { location: { type: "string" } },
      required: ["location"],
    }, { isIdempotent: true, tags: ["travel", "hotels"] });

    seed("shopping.products.search", "MODULAR_PROVIDER", "shopping", "Search Products", "Searches products", {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    }, { isIdempotent: true, tags: ["shopping"] });

    seed("shopping.cart.add", "MODULAR_PROVIDER", "shopping", "Add to Cart", "Adds product to cart", {
      type: "object",
      properties: { productId: { type: "string" }, quantity: { type: "number" } },
      required: ["productId"],
    }, { isIdempotent: false, isReversible: true, tags: ["shopping", "cart"] });

    seed("mobility.rides.estimate", "MODULAR_PROVIDER", "mobility", "Estimate Ride", "Estimates ride price and ETA", {
      type: "object",
      properties: { origin: { type: "string" }, destination: { type: "string" } },
      required: ["origin", "destination"],
    }, { isIdempotent: true, tags: ["mobility", "rides"] });

    seed("mobility.rides.request", "MODULAR_PROVIDER", "mobility", "Request Ride", "Dispatches a ride request", {
      type: "object",
      properties: { origin: { type: "string" }, destination: { type: "string" } },
      required: ["origin", "destination"],
    }, { isIdempotent: false, isReversible: true, compensationCapabilityURN: "mobility.rides.cancel", requiresApproval: true, tags: ["mobility", "rides"] });

    seed("mobility.rides.status", "MODULAR_PROVIDER", "mobility", "Get Ride Status", "Checks ride status", {
      type: "object",
      properties: { rideId: { type: "string" } },
      required: ["rideId"],
    }, { isIdempotent: true, tags: ["mobility", "rides"] });

    seed("mobility.rides.cancel", "MODULAR_PROVIDER", "mobility", "Cancel Ride", "Cancels requested ride", {
      type: "object",
      properties: { rideId: { type: "string" } },
      required: ["rideId"],
    }, { isIdempotent: true, tags: ["mobility", "rides"] });

    seed("commerce.food.search_restaurants", "MODULAR_PROVIDER", "commerce", "Search Restaurants", "Searches restaurants", {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    }, { isIdempotent: true, tags: ["food", "restaurants"] });

    seed("commerce.quick.search_catalog", "MODULAR_PROVIDER", "commerce", "Search Quick Commerce", "Searches catalog", {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    }, { isIdempotent: true, tags: ["commerce"] });

    // --- Stage 1: Generic LifeOS Read Capabilities (Internal Kernel) ---
    seed("lifeos.tasks.query", "INTERNAL_ADAPTER", "productivity", "Query LifeOS Tasks", "Queries user tasks with bounded filtering, sorting, and pagination", {
      type: "object",
      additionalProperties: false,
      properties: {
        status: { type: "string", enum: ["pending", "completed", "skipped", "in_progress", "waiting", "blocked", "all"] },
        overdue: { type: "boolean" },
        priority: { type: "string", enum: ["low", "medium", "high"] },
        dueDateFrom: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
        dueDateTo: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
        goalId: { type: "string", minLength: 1, maxLength: 64 },
        search: { type: "string", minLength: 1, maxLength: 120 },
        includeSubtasks: { type: "boolean" },
        sortBy: { type: "string", enum: ["dueDate", "priority", "createdAt", "updatedAt"] },
        sortOrder: { type: "string", enum: ["asc", "desc"] },
        limit: { type: "integer", minimum: 1, maximum: 100 },
        offset: { type: "integer", minimum: 0, maximum: 5000 },
      },
    }, {
      operationKind: "READ",
      contextDomain: "TASKS",
      isIdempotent: true,
      isReversible: false,
      requiresApproval: false,
      verificationMethod: "NONE",
      timeoutMs: 10000,
      requiredResources: [{ type: "LIFEOS_TASKS", accessMode: "SHARED_READ" }],
      outputSchema: {
        type: "object",
        required: ["items", "totalCount", "returnedCount", "hasMore", "emptyReason"],
        properties: {
          items: { type: "array" },
          totalCount: { type: "integer" },
          returnedCount: { type: "integer" },
          hasMore: { type: "boolean" },
          emptyReason: { type: "string" },
        },
      },
      tags: ["lifeos", "tasks", "read", "query", "stage1"],
    });

    seed("lifeos.goals.query", "INTERNAL_ADAPTER", "productivity", "Query LifeOS Goals", "Queries user goals with optional GoalStats and milestones", {
      type: "object",
      additionalProperties: false,
      properties: {
        status: { type: "string", enum: ["active", "proposed", "archived", "completed", "all"] },
        nature: { type: "string", enum: ["finite_deliverable", "habitual_cadence"] },
        cadence: { type: "string", enum: ["daily", "weekly", "flexible"] },
        includeStats: { type: "boolean" },
        includeMilestones: { type: "boolean" },
        search: { type: "string", minLength: 1, maxLength: 120 },
        limit: { type: "integer", minimum: 1, maximum: 100 },
        offset: { type: "integer", minimum: 0, maximum: 1000 },
      },
    }, {
      operationKind: "READ",
      contextDomain: "TASKS",
      isIdempotent: true,
      isReversible: false,
      requiresApproval: false,
      verificationMethod: "NONE",
      timeoutMs: 10000,
      requiredResources: [{ type: "LIFEOS_GOALS", accessMode: "SHARED_READ" }],
      outputSchema: {
        type: "object",
        required: ["items", "totalCount", "returnedCount", "hasMore", "emptyReason"],
        properties: {
          items: { type: "array" },
          totalCount: { type: "integer" },
          returnedCount: { type: "integer" },
          hasMore: { type: "boolean" },
          emptyReason: { type: "string" },
        },
      },
      tags: ["lifeos", "goals", "read", "query", "stage1"],
    });

    seed("lifeos.schedule.query_occurrences", "INTERNAL_ADAPTER", "productivity", "Query LifeOS Schedule Occurrences", "Queries bounded date-range schedule occurrences and optional execution chronicle", {
      type: "object",
      additionalProperties: false,
      required: ["startDate", "endDate"],
      properties: {
        startDate: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
        endDate: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
        timezone: { type: "string", minLength: 1, maxLength: 64 },
        status: { type: "string", enum: ["SCHEDULED", "IN_PROGRESS", "COMPLETED", "SKIPPED", "CANCELLED", "RESCHEDULED", "all"] },
        kind: { type: "string", enum: ["HARD_EVENT", "ROUTINE_BLOCK", "WORK_SESSION", "TRANSITION_BUFFER", "EPHEMERAL_PING"] },
        includeExecutionChronicle: { type: "boolean" },
        limit: { type: "integer", minimum: 1, maximum: 200 },
        offset: { type: "integer", minimum: 0, maximum: 2000 },
      },
    }, {
      operationKind: "READ",
      contextDomain: "SCHEDULE",
      isIdempotent: true,
      isReversible: false,
      requiresApproval: false,
      verificationMethod: "NONE",
      timeoutMs: 10000,
      requiredResources: [{ type: "LIFEOS_SCHEDULE", accessMode: "SHARED_READ" }],
      outputSchema: {
        type: "object",
        required: ["items", "totalCount", "returnedCount", "hasMore", "resolvedTimezone", "emptyReason"],
        properties: {
          items: { type: "array" },
          chronicleItems: { type: "array" },
          totalCount: { type: "integer" },
          returnedCount: { type: "integer" },
          hasMore: { type: "boolean" },
          resolvedTimezone: { type: "string" },
          emptyReason: { type: "string" },
        },
      },
      tags: ["lifeos", "schedule", "occurrences", "calendar", "read", "query", "stage1"],
    });

    seed("lifeos.daily_logs.query_range", "INTERNAL_ADAPTER", "wellness", "Query LifeOS Daily Logs", "Queries bounded date-range daily logs with coverage metadata and privacy allowlisting", {
      type: "object",
      additionalProperties: false,
      required: ["startDate", "endDate"],
      properties: {
        startDate: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
        endDate: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
        sections: {
          type: "array",
          maxItems: 8,
          items: { type: "string", enum: ["mental", "sleep", "physical", "work", "habits", "planning", "signals", "reflection"] },
        },
        includeReflection: { type: "boolean" },
        limit: { type: "integer", minimum: 1, maximum: 90 },
        offset: { type: "integer", minimum: 0, maximum: 1000 },
      },
    }, {
      operationKind: "READ",
      contextDomain: "HEALTH",
      isIdempotent: true,
      isReversible: false,
      requiresApproval: false,
      verificationMethod: "NONE",
      timeoutMs: 10000,
      requiredResources: [{ type: "LIFEOS_DAILY_LOGS", accessMode: "SHARED_READ" }],
      outputSchema: {
        type: "object",
        required: ["items", "totalCount", "returnedCount", "hasMore", "coverage", "emptyReason"],
        properties: {
          items: { type: "array" },
          totalCount: { type: "integer" },
          returnedCount: { type: "integer" },
          hasMore: { type: "boolean" },
          coverage: { type: "object" },
          emptyReason: { type: "string" },
        },
      },
      tags: ["lifeos", "daily_logs", "wellness", "read", "query", "stage1"],
    });

    seed("lifeos.telemetry.query_state_history", "INTERNAL_ADAPTER", "wellness", "Query LifeOS Telemetry State History", "Queries cognitive state history and bounded telemetry observations with explicit availability status", {
      type: "object",
      additionalProperties: false,
      properties: {
        startDate: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
        endDate: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
        includeObservations: { type: "boolean" },
        observationTypes: {
          type: "array",
          maxItems: 15,
          items: { type: "string", minLength: 1, maxLength: 64 },
        },
        limit: { type: "integer", minimum: 1, maximum: 100 },
        offset: { type: "integer", minimum: 0, maximum: 1000 },
      },
    }, {
      operationKind: "READ",
      contextDomain: "HEALTH",
      isIdempotent: true,
      isReversible: false,
      requiresApproval: false,
      verificationMethod: "NONE",
      timeoutMs: 10000,
      requiredResources: [{ type: "LIFEOS_TELEMETRY", accessMode: "SHARED_READ" }],
      outputSchema: {
        type: "object",
        required: ["items", "totalCount", "returnedCount", "hasMore", "availabilityStatus", "emptyReason"],
        properties: {
          items: { type: "array" },
          observations: { type: "array" },
          totalCount: { type: "integer" },
          returnedCount: { type: "integer" },
          hasMore: { type: "boolean" },
          availabilityStatus: { type: "string" },
          emptyReason: { type: "string" },
        },
      },
      tags: ["lifeos", "telemetry", "cognitive_state", "read", "query", "stage1"],
    });

    seed("lifeos.memory.search", "INTERNAL_ADAPTER", "context", "Search LifeOS Personal Memory", "Queries durable personal memories, preferences, constraints, and past statements using hybrid lexical and semantic retrieval", {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string", maxLength: 300 },
        domain: { type: "string", enum: ["productivity", "health", "wellness", "identity", "general"] },
        memoryType: {
          type: "string",
          enum: [
            "semantic_fact",
            "episodic_event",
            "behavioral_pattern",
            "goal_intelligence",
            "incident",
            "intervention",
          ],
        },
        includeStale: { type: "boolean" },
        includeSuperseded: { type: "boolean" },
        minConfidence: { type: "number", minimum: 0, maximum: 1 },
        referenceTime: { type: "string", maxLength: 64 },
        limit: { type: "integer", minimum: 1, maximum: 50 },
        offset: { type: "integer", minimum: 0, maximum: 500 },
      },
    }, {
      operationKind: "READ",
      contextDomain: "GENERAL",
      isIdempotent: true,
      isReversible: false,
      requiresApproval: false,
      verificationMethod: "NONE",
      timeoutMs: 10000,
      requiredResources: [{ type: "LIFEOS_MEMORY", accessMode: "SHARED_READ" }],
      outputSchema: {
        type: "object",
        required: ["items", "totalCount", "returnedCount", "hasMore", "retrievalMode", "emptyReason"],
        properties: {
          items: { type: "array" },
          totalCount: { type: "integer" },
          returnedCount: { type: "integer" },
          hasMore: { type: "boolean" },
          retrievalMode: { type: "string" },
          emptyReason: { type: "string" },
        },
      },
      tags: ["lifeos", "memory", "preferences", "constraints", "recall", "read", "query", "stage4"],
    });

    seed("lifeos.memory.save_explicit", "INTERNAL_ADAPTER", "context", "Save Explicit Personal Memory", "Saves an explicit personal fact, preference, or constraint requested by the user", {
      type: "object",
      additionalProperties: false,
      required: ["content"],
      properties: {
        content: { type: "string", minLength: 3, maxLength: 2000 },
        summary: { type: "string", minLength: 2, maxLength: 300 },
        domain: { type: "string", enum: ["productivity", "health", "wellness", "identity", "general"] },
        memoryType: {
          type: "string",
          enum: [
            "semantic_fact",
            "episodic_event",
            "behavioral_pattern",
            "goal_intelligence",
            "incident",
            "intervention",
          ],
        },
        slotKey: { type: "string", minLength: 2, maxLength: 80 },
      },
    }, {
      operationKind: "CREATE",
      contextDomain: "GENERAL",
      isIdempotent: false,
      isReversible: true,
      requiresApproval: false,
      verificationMethod: "NONE",
      timeoutMs: 10000,
      requiredResources: [{ type: "LIFEOS_MEMORY", accessMode: "EXCLUSIVE_LOCK" }],
      tags: ["lifeos", "memory", "write", "ws3"],
    });

    seed("lifeos.memory.correct", "INTERNAL_ADAPTER", "context", "Correct Personal Memory", "Appends a corrected version of an existing personal memory while superseding the prior version", {
      type: "object",
      additionalProperties: false,
      required: ["memoryId", "content"],
      properties: {
        memoryId: { type: "string", minLength: 2, maxLength: 120 },
        content: { type: "string", minLength: 3, maxLength: 2000 },
        summary: { type: "string", minLength: 2, maxLength: 300 },
        domain: { type: "string", enum: ["productivity", "health", "wellness", "identity", "general"] },
        reason: { type: "string", maxLength: 300 },
      },
    }, {
      operationKind: "UPDATE",
      contextDomain: "GENERAL",
      isIdempotent: false,
      isReversible: true,
      requiresApproval: false,
      verificationMethod: "NONE",
      timeoutMs: 10000,
      requiredResources: [{ type: "LIFEOS_MEMORY", accessMode: "EXCLUSIVE_LOCK" }],
      tags: ["lifeos", "memory", "correct", "ws3"],
    });
  }
}
