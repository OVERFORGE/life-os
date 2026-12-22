/**
 * ChaosFaultInjector.ts
 *
 * Real fault-injecting chaos adapter replacing tautological chaos stubs.
 * Injects verifiable runtime failures and tracks every triggered fault.
 */

export type ChaosFaultType =
  | "DB_WRITE_FAILURE"
  | "OUTBOX_PERSISTENCE_FAILURE"
  | "CONSUMER_CRASH"
  | "PROVIDER_TIMEOUT"
  | "PARTIAL_BATCH_FAILURE"
  | "DUPLICATE_EVENT_DELIVERY"
  | "LEASE_EXPIRATION"
  | "PROCESS_INTERRUPTION"
  | "COMPENSATION_FAILURE"
  | "UNKNOWN_EXTERNAL_OUTCOME";

export interface InjectedFaultRule {
  faultType: ChaosFaultType;
  target: string;
  remainingHits: number;
  errorMessage?: string;
}

export interface TriggeredFaultRecord {
  faultType: ChaosFaultType;
  target: string;
  triggeredAtMs: number;
  errorMessage: string;
}

export class ChaosFaultInjector {
  private rules: InjectedFaultRule[] = [];
  public readonly triggered: TriggeredFaultRecord[] = [];

  inject(rule: InjectedFaultRule): void {
    this.rules.push({ ...rule });
  }

  clear(): void {
    this.rules = [];
    this.triggered.length = 0;
  }

  maybeFail(faultType: ChaosFaultType, target: string): void {
    const idx = this.rules.findIndex(
      (r) =>
        r.faultType === faultType &&
        (r.target === "*" || r.target === target) &&
        r.remainingHits > 0
    );
    if (idx === -1) return;

    const rule = this.rules[idx];
    rule.remainingHits -= 1;
    const msg = rule.errorMessage || `[CHAOS_INJECTED:${faultType}] target=${target}`;
    this.triggered.push({
      faultType,
      target,
      triggeredAtMs: Date.now(),
      errorMessage: msg,
    });
    const err: any = new Error(msg);
    err.code = faultType;
    if (faultType === "PROVIDER_TIMEOUT" || faultType === "UNKNOWN_EXTERNAL_OUTCOME") {
      err.name = "TimeoutError";
      err.isUncertainOutcome = true;
    }
    throw err;
  }

  async wrap<T>(
    faultType: ChaosFaultType,
    target: string,
    fn: () => Promise<T>
  ): Promise<T> {
    this.maybeFail(faultType, target);
    return fn();
  }
}
