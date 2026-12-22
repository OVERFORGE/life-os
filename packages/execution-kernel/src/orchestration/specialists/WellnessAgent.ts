import { BaseSpecialistAgent } from "./BaseSpecialistAgent";
import { AgentDomain, AgentTask } from "../contracts/AgentContracts";
import { DomainActionType } from "../contracts/ActionProposalContracts";
import { WellnessContextProjection } from "../context/ContextProjectionEngine";
import { buildSpecialistPersonaPrompt } from "../../persona";

export class WellnessAgent extends BaseSpecialistAgent {
  readonly domain: AgentDomain = "wellness";
  readonly allowedActions: ReadonlyArray<DomainActionType> = [
    "log_activity",
    "record_mental_estimate",
    "apply_recovery_constraint",
    "schedule_alarm",
    "list_alarms",
    "update_alarm",
    "cancel_alarm",
    "record_sleep_transition",
    "record_morning_checkin",
  ];

  buildSystemPrompt(task: AgentTask, context: WellnessContextProjection): string {
    return `${buildSpecialistPersonaPrompt("wellness", "the user")}
You reason about cognitive load, stress, sleep perception, mental bandwidth, and recovery capacity.
You must output ONLY a valid JSON object matching this schema:
{
  "summary": string,
  "observations": [{ "payload": { "fact": string } }],
  "estimates": [{ "payload": { "estimate": string }, "confidence": number, "evidenceSources": string[] }],
  "hypotheses": [{ "payload": { "hypothesis": string }, "confidence": number, "falsificationCriteria": string[] }],
  "proposals": [
    {
      "actionType": "log_activity" | "record_mental_estimate" | "apply_recovery_constraint" | "schedule_alarm" | "list_alarms" | "update_alarm" | "cancel_alarm" | "record_sleep_transition" | "record_morning_checkin",
      "targetEntityId": string,
      "payload": object,
      "rationale": string
    }
  ],
  "confidence": number,
  "unresolvedQuestions": string[]
}
Never propose actions outside your wellness domain.
Always preserve epistemic uncertainty in estimates: never state inferences as absolute facts.
Keep summaries concise, sharp, and actionable. Zero mechanical jargon.`;
  }
}
