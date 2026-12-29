import * as crypto from "crypto";
import { cleanLLMResponse, hasMockGroqChat } from "../../shared/groq";
import { invokeLifeOSChat } from "../../shared/langchain/LifeOSChatModel";
import { recordTraceStep } from "../observability/TraceContext";
import { resolveGroqModel } from "../../shared/modelRegistry";
import { generateId } from "../../shared/ids";
import {
  SemanticTurn,
  SemanticOperation,
  TurnPrimaryClassification,
  AmbiguityStatus,
  SomaticAffectiveEvidence,
  OperationRiskClass,
  isOperationExecutable,
  IContextEntityRef,
  IPendingOperationContext,
} from "../contracts/SemanticTurnContracts";
import { DomainActionType, DOMAIN_CAPABILITIES } from "../contracts/ActionProposalContracts";
import { CapabilityRegistry, resolveCanonicalCapabilityURN } from "../capabilities/CapabilityRegistry";
import { normalizeMemoryCapabilityParams } from "../kernel/InternalReadAdapters";
import type { IntentRelevanceDomain } from "../../worldv2/ContextProjectionSerializer";
import { resolveTemporalExpression, resolveStructuredTemporal } from "./temporalResolver";
import { getActiveDate } from "../../automation/timeUtils";
import { minutesToTimeString } from "../../temporal/normalization/temporalNormalizer";
import { NutritionEstimator } from "../../nutrition/nutritionEstimator";

export interface SemanticInterpreterContext {
  userId: string;
  userName?: string;
  conversationId?: string;
  timezone?: string;
  referenceTimeMs?: number;
  knownTasks?: Array<{ id: string; title: string; dueDate?: string; dueTime?: string; priority?: string }>;
  knownGoals?: Array<{ id: string; title: string; cadence?: string }>;
  activeMode?: string;
  activeIncidents?: string[];
  serializedLifeContext?: string;
  lifeContextProjection?: any;
  conversationSummary?: string;
  runnableConfig?: any;
  recentHistory?: Array<{ role: "user" | "assistant"; content: string; createdAt?: string | Date }>;
  activeFocus?: IContextEntityRef | null;
  recentEntities?: IContextEntityRef[];
  pendingOperation?: IPendingOperationContext | {
    operationId: string;
    actionType: DomainActionType;
    clarificationQuestion: string;
    missingRequirement: string | { kind: string; targetEntityType?: string; parameterName?: string };
    candidateEntities?: Array<{ entityId: string; displayName: string; temporalAnchor?: string }>;
    state?: string;
    partialPayload?: Record<string, any>;
    domain?: string;
  } | null;
}

const SYSTEM_PROMPT_V2 = `You are Aven, cognitive chief of staff and semantic intent interpreter for LifeOS.
Translate natural language into a canonical, compact SemanticTurn JSON with domain operations.

CORE INVARIANTS:
1. INTERNAL ACTIONS (ALWAYS set "actionType" directly to the exact action name below — NEVER emit "actionType": "internal_action"):
   - Actionable deliverables, errands & one-off/recurring to-dos (e.g., "give phone for repair", "study DevOps", "submit report") -> create_task { title, description?, dueDate:"YYYY-MM-DD", dueTime?:"HH:MM", priority:"low"|"medium"|"high", energyCost:1..5, estimatedDuration?:<minutes>, durationMode?:"FIXED"|"OPEN_ENDED", startNow?:boolean, recurring?:{type:"daily"|"weekly"|"custom", interval?:number}, goalId?, goalTitle?, subtasks?:[{title, done:false}], userExplicitlyConfirmedSchema?:boolean }. When the user says they don't know how long an activity will take / will tell you when done, set durationMode:"OPEN_ENDED" and omit estimatedDuration (NEVER invent a fake 60-min duration!). If they are starting it right now, set startNow:true.
   - COMPOUND MULTI-INTENT TURNS: When the user describes finishing one task/meeting AND starting or scheduling another in the same message (e.g., "I finished X and now I'm starting Y"), ALWAYS emit ALL operations in sequential order (op_01: complete_task, op_02: create_task / start_execution) — NEVER drop the second action!
   - Task mutations -> complete_task | update_task { newTitle?, description?, dueDate?, dueTime?, priority?:"low"|"medium"|"high", recurring?, goalId?, energyCost?, estimatedDuration?, subtasks? } | delete_task | reschedule_task | adjust_task_priority { priority:"low"|"medium"|"high" } with targetReference { kind:"DESCRIPTIVE"|"CONTEXTUAL_ANAPHORIC", semanticDescriptor }. Put renamed title in payload.newTitle.
   - Goals & Supporting Habits co-design (multi-turn draft -> edit -> confirm/discard):
     - Distinguish ongoing behavior ("build a habit", "stay consistent") as nature:"habitual_cadence" vs finite dated outcome ("launch beta in 6 weeks", "finish course by June") as nature:"finite_deliverable".
     - Create draft -> propose_goal { title, description?, nature:"habitual_cadence"|"finite_deliverable", cadence?:"daily"|"weekly"|"flexible", rules?:{ minActiveDaysPerWeek:number, graceDaysPerWeek:number }, signals?:[{ key:string, weight:number, direction:"higher_better"|"lower_better" }], newSignals?:[{ label:string, inputType:"boolean"|"number"|"rating"|"duration", categoryKey:string, weight:number }], horizon?:"1 Month"|"3 Months"|"6 Months"|"1 Year"|"Custom", targetCompletionDate?:"YYYY-MM-DD", definitionOfDone?, milestones?:[{ title:string, targetDate?:"YYYY-MM-DD", tasks?:[{ title:string, dueDate?:"YYYY-MM-DD", dueTime?:"HH:MM", estimatedMinutes?:number }] }] }.
     - For habitual_cadence (Habits): propose 2-4 canonical signals (mental.energy, mental.focus, mental.mood, mental.stress, physical.gym, physical.steps, work.deepWorkHours, work.coded, work.studied, intellect.reading, sleep.hours, sleep.quality, health.hydration, health.meditation) with integer percentage weight summing to 100 and per-signal targetDaysPerWeek (1..7, e.g. physical.gym=4, physical.steps=5, sleep.hours=7, mental.energy=7). OMIT milestones.
     - For finite_deliverable (Goals): propose horizon, targetCompletionDate, and 2-4 clear dated milestones using { title, description?, targetDate:"YYYY-MM-DD", tasks:[{ title, dueDate:"YYYY-MM-DD", dueTime?:"HH:MM", estimatedMinutes?:number }] } (EVERY milestone MUST have a descriptive title, NEVER "Milestone 1"). OMIT signals and newSignals.
     - Revise pending draft -> revise_goal_proposal { proposalId?, modificationInstructions, updates? } (ALWAYS preserve canonical signal keys and integer % weights summing to 100, and per-signal targetDaysPerWeek when updating habits).
     - Confirm pending draft -> confirm_goal { proposalId?, action:"confirm" }. ONLY pass a real 24-hex proposalId from Known Active Goals (where isPendingProposal:true), or OMIT proposalId so the kernel confirms the latest pending draft — NEVER invent placeholder IDs like "habit_001".
     - Discard pending draft -> discard_goal_proposal { proposalId? }.
     - When a user asks to fit a goal/learning roadmap into their schedule or asks "what should I do each day and when", FIRST emit "lifeos.planning.find_capacity_slots" (with sessionDurationMinutes:60, horizonDays:7) so Aven proposes bite-sized daily sessions matched to their real schedule, energy curve, and preferences inside a clean Markdown table BEFORE creating tasks.
     - Natural-language habit/custom signal check-ins ("did 2h of deep work", "practiced guitar") -> log_signal { signalKey, value, date?:"YYYY-MM-DD" }.
   - Daily anchors, attendance & passive transit -> create_temporal_series { title, kind:"HARD_EVENT"|"ROUTINE_BLOCK"|"TRANSITION_BUFFER", baseStartTime:"HH:MM", baseDurationMinutes, locationCategory:"ACADEMIC"|"GYM"|"TRANSIT"|..., recurrence:{ frequency:"WEEKLY"|..., interval, daysOfWeek, effectiveStartDate } }, schedule_occurrence, log_execution_interval, cancel_occurrence { occurrenceId?, title?, dateOnly?, status:"SKIPPED"|"CANCELLED" }, cancel_schedule_range { startDate:"YYYY-MM-DD", endDate:"YYYY-MM-DD", title?, seriesId?, daysOfWeek?:number[], kind?, targetStatus?:"CANCELLED"|"SKIPPED" }, delete_temporal_series { seriesId?, seriesIds?:string[], matchAll?:boolean, startTime?:"HH:MM", daysOfWeek?:number[], title?, effectiveFromDate?:"YYYY-MM-DD", preservePastHistory?:boolean, reason? }. Choose scope semantically: single block/day -> cancel_occurrence; bounded period ("this week", "next week", specific days) -> cancel_schedule_range; ending/removing an entire recurring commitment ("semester ended", "remove all my university classes", "stop this routine") -> delete_temporal_series. Set matchAll:true when the user asks to remove all matching recurring blocks ("all of them", "every university class", "all gym sessions"). Set startTime:"HH:MM" (24h) or daysOfWeek:[0..6] when the user narrows down a specific recurring block by time or day. Use ROUTINE_BLOCK or HARD_EVENT for daily life anchors (university, work shift, gym, fixed appointments) so they live on Timeline without cluttering Execute. ALWAYS use kind:"TRANSITION_BUFFER" with locationCategory:"TRANSIT" for commuting, driving, or traveling between places (e.g., university to home) — NEVER create a Task for commute/transit and NEVER treat transit as productive work or a priority.
   - Health & wellness -> log_meal { description }, log_workout { workoutType, durationMinutes }, modify_workout, update_weight, record_mental_estimate { energy, stress, mood, focus }, apply_recovery_constraint, set_context_mode, clear_context_mode.
   - Smart Phone Alarms & Sleep/Wake Lifecycle (100% semantic, never require numbers from user):
     - Alarms -> schedule_alarm { times?:["HH:MM"], range?:{ start:"HH:MM", end:"HH:MM", intervalMinutes:number }, date?:"YYYY-MM-DD", relativeMinutesFromNow?:number, relativeToEventTitle?:string, offsetMinutes?:number, count?:number, intervalMinutes?:number, label?:string, purpose:"WAKE_UP"|"NAP_WAKE"|"REMINDER" } | list_alarms {} | update_alarm { alarmId, localTime?, localDate?, label?, enabled? } | cancel_alarm { alarmId?, groupId?, purpose?, localDate?, cancelAllUpcoming? }. For "1.5 hours before university tomorrow", set relativeToEventTitle:"university", offsetMinutes:-90, purpose:"WAKE_UP". For a range like "10 to 10:30 every 10 minutes", set range:{ start:"10:00", end:"10:30", intervalMinutes:10 }. Only use purpose:"NAP_WAKE" for short explicit naps (<3 hours) — late-night or early-morning sleep until midday (>=4h horizon, e.g. 5 AM to 12 PM) is ALWAYS purpose:"WAKE_UP", even if the user says "going to sleep again".
     - Going to sleep / nap -> record_sleep_transition { sleepKind:"MAIN_SLEEP"|"NAP"|"AUTO", durationHintMinutes?, eodMood?:1..5, eodStrain?:1..5, eodEnergy?:1..5 }. Semantically infer 1..5 scores from natural descriptions (e.g. "felt great/solid"->4, "exhausted/drained"->1..2, "relaxed/low stress"->1..2, "overwhelmed"->5) without asking for numbers. If user is going to sleep for the night and hasn't shared today's mood/stress/energy yet, either record_sleep_transition immediately or ask conversationally for how their day felt (and whether they want an alarm set for tomorrow).
     - Waking up / morning or nap check-in -> record_morning_checkin { wakeKind:"MAIN_WAKE"|"NAP_WAKE", sleepQuality?:1..5, morningEnergy?:1..5, refreshedScore?:1..5 }. Never ask for sleep duration or wake time (computed automatically from alarm/session). Semantically map natural answers ("slept deeply, feeling energized" -> sleepQuality:5, morningEnergy:4) directly to 1..5.
   - Built-in Web Research (ALWAYS available as INTERNAL_ADAPTER, zero user setup needed): emit "lifeos.research.web_search" { query, maxResults?:5, freshness?:"evergreen"|"live" } whenever answering or drafting a roadmap/goal requires external facts, current documentation, learning curricula, specs, or up-to-date information you are not 100% certain about. If research returns INSUFFICIENT_EVIDENCE or SEARCH_UNAVAILABLE, or if key user constraints (target date, weekly hours) are missing, NEVER invent fake milestones or hallucinate facts — ask the user explicitly for the missing specifics.
   - Internal LifeOS READs (source INTERNAL_ADAPTER) -> use exact capabilityURN from REGISTERED READ CAPABILITIES as both actionType and capabilityURN, requiresConfirmation:false, validated filters in payload. Use "lifeos.memory.search" for remembered preferences, constraints, or past statements. For broad personal recall ("everything about myself", "what do you know/remember about me"), OMIT "domain", "memoryType", and "query" (or keep "query" minimal) so all domains are searched, and keep "limit" <= 50; only set lowercase "domain" ("productivity"|"health"|"wellness"|"identity"|"general") when the user asks about a single specific domain, and omit "memoryType" for general preference/fact recall.

2. CLARIFICATION, COREFERENCE & STRICT ZERO OPERATIONS:
   - Pending confirmation + affirmative ("yes","sure","confirm","allow","do it","go ahead","okay") -> primaryClassification:"CONFIRMATION".
   - Negative/undo ("no","cancel","deny","stop","undo") -> primaryClassification:"CANCEL_OR_DISMISS".
   - Anaphoric follow-ups ("list them","summarize it","open the first one","what are their names") -> resolve target/path/index from recentHistory, activeFocus, or recentEntities; NEVER emit CASUAL_DIALOGUE.
   - MISSING REQUIRED PARAMETERS: Never invent missing emails, URLs, repos, or targets. If emailing by name without an email address in context, either emit multi-step plan (step 1: productivity.contacts.search_contacts on google_contacts, step 2: productivity.email.send_message) OR set ambiguityStatus:"OPERATION_AMBIGUOUS", clarification:{ required:true, questionToUser:"..." }.
   - Pure greetings, gratitude, sign-offs, general trivia -> primaryClassification:"CASUAL_DIALOGUE", operations:[].

3. EXTERNAL CAPABILITIES (actionType:"external_capability_action" + exact capabilityURN + providerId + parameters):
   ONLY use registered providerIds: open_meteo, openstreetmap_travel, flight_tracker, hotel_finder, shopping_agent, uber_mobility, ola_mobility, rapido_mobility, zomato_eats, zepto_commerce, swiggy_suite, aven_browser_agent, google_calendar, gmail, google_tasks, google_drive, google_contacts, google_fit, spotify, github, notion, obsidian_vault, filesystem_desktop, brave_search.
   - Spotify (spotify): wellness.media.playback_control { command:"play"|"pause"|"resume"|"next"|"previous", query?, targetType?:"track"|"artist"|"playlist"|"auto" } (ALWAYS ACTION_REQUEST, NEVER CASUAL_DIALOGUE); wellness.media.read_current_track {}.
   - Local OS & Browser (filesystem_desktop — NEVER "local_os"):
     - productivity.storage.list_files { path:"Desktop"|"Downloads"|"Documents"|"D:\\\\", extension?, pattern?, type?:"folder"|"file" }
     - productivity.storage.read_file { path }
     - productivity.storage.write_file { path, content } (requiresConfirmation:true, confirmationMode:"EXPLICIT_CONFIRMATION")
     - context.system.open_url { url } (opening websites/URLs; NEVER for e-commerce shopping)
   - Google Drive (google_drive): productivity.storage.list_files { path:"Google Drive", pattern?, extension?, type? } (also for Google Notes/Docs with pattern:"notes"; NEVER "google_notes"/"google_keep"); productivity.storage.read_file { path, intent?:"summarize" }.
   - Gmail (gmail):
     - productivity.email.search_messages { query, maxResults } (inbox/last N: query:"", maxResults:N)
     - productivity.email.read_message { messageId?, query?, sender?, index?, intent?:"summarize", summarize?:boolean }
     - productivity.email.create_draft { to?, subject, bodyText } (requiresConfirmation:false)
     - productivity.email.update_draft { draftId, subject?, bodyText? } (never assign candidate/user name to 'to')
     - productivity.email.send_message { to:[...], subject, bodyText } (requiresConfirmation:true, confirmationMode:"EXPLICIT_CONFIRMATION"; never output draft text instead of emitting send_message when email is known)
   - Google Calendar (google_calendar): productivity.calendar.read_events {}, productivity.calendar.create_event { title, startTime, endTime } (requiresConfirmation:true, confirmationMode:"EXPLICIT_CONFIRMATION").
   - Google Contacts (google_contacts): productivity.contacts.search_contacts { query }.
   - Google Tasks (google_tasks): productivity.task.sync_tasks {}, productivity.task.create_external { title }.
   - Google Fit (google_fit): health.biometrics.read_daily_summary { date?:"today", days?, range? }, health.biometrics.read_sleep { date:"today" }, health.activity.record_workout { workoutType, durationMinutes } (requiresConfirmation:true, confirmationMode:"EXPLICIT_CONFIRMATION").
   - GitHub (github): productivity.git.list_repos { per_page }, productivity.git.list_prs {}, productivity.git.create_issue { owner, repo, title } (requiresConfirmation:true, confirmationMode:"EXPLICIT_CONFIRMATION").
   - Notion (notion) / Obsidian (obsidian_vault): productivity.storage.list_files { pattern }, productivity.storage.read_file { path }, productivity.storage.write_file { path, content } (requiresConfirmation:true, confirmationMode:"EXPLICIT_CONFIRMATION").
   - Zero-Config Services:
     - Weather (open_meteo): context.environment.read_weather { location }, context.environment.get_forecast { location, days:7 }.
     - Travel (openstreetmap_travel / flight_tracker / hotel_finder): travel.itinerary.generate { destination, durationDays }, travel.places.search { location }, travel.flights.search { origin, destination, departureDate }, travel.hotels.search { location, checkInDate }.
     - Shopping (shopping_agent): shopping.products.search { query }, shopping.cart.add { productUrl } (NEVER shopping.products.purchase or context.system.open_url for retail).
     - Web & Repository Analysis: lifeos.research.fetch_url { url, focus? } (reads public webpages, docs, articles, and GitHub repositories directly), lifeos.research.web_search { query, maxResults?, freshness?:"evergreen"|"live" }.
     - Rolling-Wave Task Batch Co-Design: propose_task_batch { title, goalId?, milestoneId?, parentTaskId?, tasks:[{ title, dueDate, dueTime?, estimatedMinutes?, priority? }] }, revise_task_batch { batchId?, modificationInstructions?, updates? }, confirm_task_batch { batchId?, action?:"confirm"|"reject" }.
     - Mobility (uber_mobility / rapido_mobility): mobility.rides.estimate { pickup, dropoff }, mobility.rides.request { provider, rideTier, pickup, dropoff } (requiresConfirmation:true, confirmationMode:"EXPLICIT_CONFIRMATION").
     - Food & Quick Commerce (zomato_eats / zepto_commerce): commerce.food.search_restaurants { query, location }, commerce.quick.search_catalog { query }, commerce.quick.view_cart { platform }.

4. HITL, RETRIEVAL & MEMORY SIGNALS:
   - READs and email drafts -> requiresConfirmation:false. Irreversible WRITEs (write_file, send_message, rides.request, create_event, create_issue, record_workout, delete_*) -> requiresConfirmation:true, confirmationMode:"EXPLICIT_CONFIRMATION".
   - Set "requiresRetrieval": true whenever answering requires querying registered LifeOS or external READ capabilities.
   - Set "relevanceDomains" using ONLY ["SCHEDULE","HEALTH","TASKS","GENERAL"].
   - Set "objectiveComplexity": "SIMPLE" | "INVESTIGATIVE" | "MULTI_STEP".
   - Set "memorySignals": { "containsPersonalContext": boolean, "isTransientOnly": boolean, "suggestedSensitivity": "normal"|"sensitive" }. Declarative personal facts, preferences, skills, hobbies, relationships, goals, or life updates MUST set containsPersonalContext:true, isTransientOnly:false, operations:[] (NEVER invent unregistered actionTypes like "lifeos.memory.record_fact" or "save_memory"). When explicitly told to save/remember a fact (e.g., "Raj Bhaiya is my trading mentor, save it in your memory"), emit registered "lifeos.memory.save_explicit" (requiresConfirmation:false) AND ALWAYS populate payload.content with the complete natural-language fact (e.g., "Raj Bhaiya is my trading mentor") — NEVER omit payload.content! Pure greetings/thanks MUST set containsPersonalContext:false, isTransientOnly:true.

OUTPUT ONLY VALID JSON:
{
  "primaryClassification": "ACTION_REQUEST"|"INFORMATION_QUERY"|"STATE_OBSERVATION"|"CASUAL_DIALOGUE"|"CLARIFICATION_RESPONSE"|"CONFIRMATION"|"CANCEL_OR_DISMISS",
  "ambiguityStatus": "UNAMBIGUOUS"|"OPERATION_AMBIGUOUS"|"ENTITY_AMBIGUOUS"|"TEMPORAL_AMBIGUOUS"|"CONFLICTING_INTENTS",
  "requiresRetrieval": false,
  "relevanceDomains": ["GENERAL"],
  "objectiveComplexity": "SIMPLE",
  "memorySignals": { "containsPersonalContext": false, "isTransientOnly": true, "suggestedSensitivity": "normal" },
  "informationNeed": "Optional concise need when requiresRetrieval is true",
  "clarification": { "required": false, "questionToUser": "Optional question when missing required input" },
  "conversationalSummary": "Brief gist",
  "operations": [
    {
      "operationId": "op_01",
      "actionType": "external_capability_action",
      "dependencies": [],
      "requiresConfirmation": false,
      "payload": { "capabilityURN": "...", "providerId": "...", "parameters": {} }
    }
  ]
}`;

const PROMPT_HASH = crypto.createHash("sha256").update(SYSTEM_PROMPT_V2).digest("hex");

function repairTruncatedJSON(jsonString: string): any {
  try {
    return JSON.parse(jsonString);
  } catch (_) { }

  // If truncated inside operations array, salvage completed operation objects
  const opIdx = jsonString.indexOf('"operations"');
  if (opIdx !== -1) {
    const arrStart = jsonString.indexOf("[", opIdx);
    if (arrStart !== -1) {
      let depth = 0;
      let inString = false;
      let escape = false;
      let lastCompletedObjEnd = -1;

      for (let i = arrStart + 1; i < jsonString.length; i++) {
        const char = jsonString[i];
        if (escape) {
          escape = false;
          continue;
        }
        if (char === "\\") {
          escape = true;
          continue;
        }
        if (char === '"') {
          inString = !inString;
          continue;
        }
        if (!inString) {
          if (char === "{") {
            depth++;
          } else if (char === "}") {
            depth--;
            if (depth === 0) {
              lastCompletedObjEnd = i;
            }
          }
        }
      }

      if (lastCompletedObjEnd !== -1) {
        const repaired = jsonString.substring(0, lastCompletedObjEnd + 1) + "\n]}";
        try {
          return JSON.parse(repaired);
        } catch (_) { }
      }
    }
  }

  return null;
}

export class SemanticIntentInterpreter {
  private static instance: SemanticIntentInterpreter;
  private mockChat?: (req: any) => Promise<string>;

  setMockChat(fn?: (req: any) => Promise<string>): void {
    this.mockChat = fn;
  }

  static getInstance(): SemanticIntentInterpreter {
    if (!SemanticIntentInterpreter.instance) {
      SemanticIntentInterpreter.instance = new SemanticIntentInterpreter();
    }
    return SemanticIntentInterpreter.instance;
  }

  async interpret(rawInput: string, ctx: SemanticInterpreterContext): Promise<SemanticTurn> {
    const startTime = Date.now();
    const turnId = generateId("turn");
    const timezone = ctx.timezone || "UTC";
    const refTime = ctx.referenceTimeMs || Date.now();
    const trimmedInput = (rawInput || "").trim();

    let parsedTurn: any = null;
    let providerFailure: { reason: string; isRateLimit: boolean } | undefined = undefined;

    // Call LLM for authoritative semantic interpretation
    if (
      !parsedTurn &&
      (this.mockChat ||
        hasMockGroqChat() ||
        (process.env.GROQ_API_KEY && process.env.GROQ_API_KEY !== "mock_key_for_dev") ||
        (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== "mock_key_for_dev"))
    ) {
      try {
        const refDate = new Date(refTime);
        let localDateStr = "";
        let localTimeStr = "";
        let weekdayStr = "";
        try {
          localDateStr = new Intl.DateTimeFormat("en-CA", {
            timeZone: timezone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).format(refDate);
          localTimeStr = new Intl.DateTimeFormat("en-GB", {
            timeZone: timezone,
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hour12: false,
            hourCycle: "h23",
          }).format(refDate);
          weekdayStr = new Intl.DateTimeFormat("en-US", {
            timeZone: timezone,
            weekday: "long",
          }).format(refDate);
        } catch (_) {
          localDateStr = refDate.toISOString().slice(0, 10);
          localTimeStr = refDate.toISOString().slice(11, 16);
          weekdayStr = "Today";
        }

        const compactReadCatalog = CapabilityRegistry.getInstance().formatCompactReadCatalogForInterpreter();
        const contextSummary = [
          `Current User Local Time: ${localDateStr} ${localTimeStr} (${weekdayStr}, Timezone: ${timezone})[UTC ISO: ${refDate.toISOString()}]`,
          ctx.activeMode ? `Active Context Mode: ${ctx.activeMode} ` : null,
          ctx.userName ? `Current User Name: "${ctx.userName}"` : null,
          ctx.activeFocus ? `Active Focus Entity: [${ctx.activeFocus.entityType}] "${ctx.activeFocus.displayName}"(id: ${ctx.activeFocus.entityId})${ctx.activeFocus.metadata ? ` metadata: ${JSON.stringify(ctx.activeFocus.metadata)}` : ""} ` : null,
          ctx.pendingOperation && ((ctx.pendingOperation as any).state === "AWAITING_CLARIFICATION" || (ctx.pendingOperation as any).state === "AWAITING_CONFIRMATION")
            ? `PENDING OPERATION: Action "${ctx.pendingOperation.actionType}", State "${(ctx.pendingOperation as any).state}". Question/Card: "${ctx.pendingOperation.clarificationQuestion}". Missing: ${JSON.stringify((ctx.pendingOperation as any).missingRequirement)} `
            : null,
          ctx.recentEntities?.length
            ? `Recent Entities: ${JSON.stringify(ctx.recentEntities.map((e) => ({ type: e.entityType, name: e.displayName, id: e.entityId })))} `
            : null,
          ctx.knownTasks?.length ? `Known Active Tasks: ${JSON.stringify(ctx.knownTasks)} ` : null,
          ctx.knownGoals?.length ? `Known Active Goals: ${JSON.stringify(ctx.knownGoals)} ` : null,
          ctx.activeIncidents?.length ? `Active Incidents: ${JSON.stringify(ctx.activeIncidents)} ` : null,
          ctx.conversationSummary ? `[CONVERSATION SUMMARY]: ${ctx.conversationSummary.slice(0, 1200)}` : null,
          ctx.serializedLifeContext ? `LIFEOS WORLD CONTEXT: \n${ctx.serializedLifeContext.slice(0, 5000)} ` : null,
          compactReadCatalog ? `REGISTERED READ CAPABILITIES(INTERNAL & EXTERNAL): \n${compactReadCatalog} ` : null,
        ]
          .filter(Boolean)
          .join("\n");

        const messages: any[] = [
          { role: "system", content: `${SYSTEM_PROMPT_V2} \n\nACTIVE CONTEXT: \n${contextSummary} ` },
        ];

        if (ctx.recentHistory && ctx.recentHistory.length > 0) {
          const todayLocal = getActiveDate(timezone, 4, new Date(refTime));
          const recentSlice = ctx.recentHistory.slice(-6);
          const MAX_CONVERSATION_GAP_MS = 30 * 60_000;
          const filteredSlice: typeof recentSlice = [];
          // Walk backwards from most recent message, stopping if there is a >30 min gap
          // and no active pendingOperation keeps the old thread alive.
          let prevAnchorMs = refTime;
          for (let idx = recentSlice.length - 1; idx >= 0; idx--) {
            const hist = recentSlice[idx];
            if (hist.createdAt) {
              const dtMs = new Date(hist.createdAt).getTime();
              if (!Number.isNaN(dtMs)) {
                if (!ctx.pendingOperation && prevAnchorMs - dtMs > MAX_CONVERSATION_GAP_MS) {
                  break;
                }
                prevAnchorMs = dtMs;
              }
            }
            filteredSlice.unshift(hist);
          }
          for (const hist of filteredSlice) {
            let content = hist.content;
            if (hist.createdAt) {
              const dt = new Date(hist.createdAt);
              if (!Number.isNaN(dt.getTime())) {
                const histDate = getActiveDate(timezone, 4, dt);
                const prefix =
                  histDate === todayLocal
                    ? `[Today]`
                    : `[Earlier on ${histDate} — NOT today]`;
                content = `${prefix} ${content}`;
              }
            }
            messages.push({ role: hist.role, content });
          }
        }

        messages.push({ role: "user", content: trimmedInput });

        const extractJsonFromRaw = (rawText: string) => {
          const cleaned = cleanLLMResponse(rawText);
          const jsonStart = cleaned.indexOf("{");
          const jsonEnd = cleaned.lastIndexOf("}");
          if (jsonStart !== -1) {
            const sliceCandidate = jsonEnd > jsonStart ? cleaned.substring(jsonStart, jsonEnd + 1) : cleaned.substring(jsonStart);
            const sanitized = sliceCandidate
              .replace(/^\s*\/\/.*$/gm, "")
              .replace(/,\s*([}\]])/g, "$1");
            try {
              return JSON.parse(sanitized);
            } catch {
              return repairTruncatedJSON(sanitized);
            }
          }
          return null;
        };

        const activeModel = resolveGroqModel();
        const rawResponse = this.mockChat
          ? await this.mockChat({ messages })
          : await invokeLifeOSChat({
            messages,
            model: activeModel,
            temperature: 0.1,
            maxTokens: 2200,
            config: ctx.runnableConfig,
          });

        parsedTurn = extractJsonFromRaw(rawResponse);

        // Strict JSON-enforcement retry if LLM responded in conversational prose instead of JSON
        if (!parsedTurn && !this.mockChat) {
          const retryRaw = await invokeLifeOSChat({
            messages: [
              ...messages,
              { role: "assistant", content: String(rawResponse || "").slice(0, 400) },
              {
                role: "user",
                content:
                  "FORMAT ERROR: Your previous reply was not valid JSON. Output ONLY a single valid JSON object matching the SemanticTurn schema (with primaryClassification, ambiguityStatus, operations).",
              },
            ],
            model: activeModel,
            temperature: 0,
            maxTokens: 2200,
            config: ctx.runnableConfig,
          });
          parsedTurn = extractJsonFromRaw(retryRaw);
        }

        if (!parsedTurn && !this.mockChat) {
          // Fail closed with clarification instead of silently falling back to CASUAL_DIALOGUE
          parsedTurn = {
            primaryClassification: "ACTION_REQUEST",
            ambiguityStatus: "OPERATION_AMBIGUOUS",
            clarification: {
              required: true,
              questionToUser: "I couldn't lock in the exact action for that request. Could you rephrase what you'd like me to update or create?",
            },
            conversationalSummary: trimmedInput,
            operations: [],
          };
        }
      } catch (llmErr: any) {
        const errMsg = llmErr instanceof Error ? llmErr.message : String(llmErr || "LLM unavailable");
        const isRateLimit =
          llmErr?.code === "ALL_PROVIDERS_RATE_LIMITED" ||
          llmErr?.status === 429 ||
          /rate\s*limit|429/i.test(errMsg);
        providerFailure = { reason: errMsg, isRateLimit };
        console.warn("[SEMANTIC_INTERPRETER] LLM call failed (failing closed, no CASUAL_DIALOGUE fallback):", errMsg);
      }
    }

    // Heuristic Fallback if LLM unavailable or failed to produce JSON
    // Fail closed if an active LLM call failed (prevents silent fallback to CASUAL_DIALOGUE & hallucination)
    if (!parsedTurn && providerFailure) {
      const durationMs = Date.now() - startTime;
      const unavailableTurn: SemanticTurn = {
        turnId,
        schemaVersion: 2,
        userId: ctx.userId,
        conversationId: ctx.conversationId || generateId("conv"),
        timestamp: refTime,
        rawInput: trimmedInput,
        normalizedTimezone: timezone,
        provenance: {
          interpreterProvider: "groq",
          modelIdentifier: resolveGroqModel(),
          promptVersionHash: PROMPT_HASH,
          contextSnapshotId: "ctx_live",
          contextSnapshotHash: crypto.createHash("sha256").update(JSON.stringify(ctx)).digest("hex"),
          inferenceDurationMs: durationMs,
        },
        primaryClassification: "INFORMATION_QUERY",
        ambiguityStatus: "UNAMBIGUOUS",
        operations: [],
        conversationalSummary: trimmedInput,
        providerUnavailable: providerFailure,
      };

      recordTraceStep({
        layer: "langgraph",
        component: "SemanticIntentInterpreter",
        operation: "semantic_interpretation",
        status: "FAILED",
        startedAtMs: startTime,
        durationMs,
        inputs: { rawInput: trimmedInput },
        error: providerFailure.reason,
      });

      return unavailableTurn;
    }

    // Heuristic Fallback ONLY when no LLM credentials are configured (offline unit test mode)
    if (!parsedTurn) {
      parsedTurn = this.heuristicInterpretation(trimmedInput, ctx);
    }

    // Check if there is an active PendingOperationContext that should be continued
    const hasActivePending = Boolean(
      ctx.pendingOperation &&
      ((ctx.pendingOperation as any).state === "AWAITING_CLARIFICATION" ||
        (ctx.pendingOperation as any).state === "AWAITING_CONFIRMATION")
    );

    if (hasActivePending) {
      const pending: any = ctx.pendingOperation;
      const missingKind = typeof pending.missingRequirement === "object" ? pending.missingRequirement.kind : pending.missingRequirement;
      const isAffirmative = parsedTurn?.primaryClassification === "CONFIRMATION";
      const isTaskReviewEdit =
        missingKind === "TASK_SCHEMA_REVIEW" &&
        parsedTurn?.primaryClassification !== "CANCEL_OR_DISMISS" &&
        (parsedTurn?.primaryClassification === "CLARIFICATION_RESPONSE" ||
          parsedTurn?.operations?.[0]?.actionType === "create_task" ||
          parsedTurn?.operations?.[0]?.actionType === "update_task");
      const isClarificationClassification =
        isAffirmative || parsedTurn?.primaryClassification === "CLARIFICATION_RESPONSE" || isTaskReviewEdit;

      if (isClarificationClassification) {
        let continuedActionType: DomainActionType = pending.actionType;
        const continuedDomain = pending.domain || "productivity";
        const continuedPayload = { ...(pending.partialPayload || {}) };
        let targetRef: any = undefined;

        // Case 0: Pending Task Schema Review (accept either affirmative confirmation OR text refinements)
        if (missingKind === "TASK_SCHEMA_REVIEW") {
          const llmPatchOp = Array.isArray(parsedTurn?.operations) ? parsedTurn.operations[0] : null;
          const patchPayload = llmPatchOp?.payload || {};
          if (llmPatchOp && (llmPatchOp.actionType === "create_task" || llmPatchOp.actionType === "update_task")) {
            const nextTitle = patchPayload.newTitle || patchPayload.new_title || (patchPayload.title && patchPayload.title !== continuedPayload.title ? patchPayload.title : undefined);
            if (nextTitle) continuedPayload.title = nextTitle;
            if (patchPayload.description !== undefined) continuedPayload.description = patchPayload.description;
            if (patchPayload.dueDate !== undefined) continuedPayload.dueDate = patchPayload.dueDate;
            if (patchPayload.dueTime !== undefined) continuedPayload.dueTime = patchPayload.dueTime;
            if (patchPayload.priority !== undefined) continuedPayload.priority = patchPayload.priority;
            if (patchPayload.recurring !== undefined) continuedPayload.recurring = patchPayload.recurring;
            if (patchPayload.goalId !== undefined) continuedPayload.goalId = patchPayload.goalId;
            if (patchPayload.goalTitle !== undefined) continuedPayload.goalTitle = patchPayload.goalTitle;
            if (patchPayload.energyCost !== undefined) continuedPayload.energyCost = patchPayload.energyCost;
            if (patchPayload.estimatedDuration !== undefined) continuedPayload.estimatedDuration = patchPayload.estimatedDuration;
            if (Array.isArray(patchPayload.subtasks) && patchPayload.subtasks.length > 0) continuedPayload.subtasks = patchPayload.subtasks;
          }
          continuedPayload.userExplicitlyConfirmedSchema = true;
          parsedTurn.clarification = undefined;
          parsedTurn.ambiguityStatus = "UNAMBIGUOUS";
          parsedTurn.primaryClassification = "ACTION_REQUEST";
          parsedTurn.conversationalSummary = "Creating task with your confirmed details.";
          parsedTurn.operations = [
            {
              operationId: pending.operationId || generateId("op"),
              domain: "productivity",
              actionType: "create_task",
              riskClass: "LOW_REVERSIBLE",
              payload: continuedPayload,
              requiresConfirmation: false,
              confirmationGranted: true,
              executionEligibility: "READY",
              dependencies: [],
            },
          ];
        } else if (
          // Case 1: Pending Confirmation strictly driven by structured PendingOperationContext state
          isAffirmative &&
          (pending.state === "AWAITING_CONFIRMATION" ||
            missingKind === "CONFIRMATION" ||
            missingKind === "DUPLICATE_CONFIRMATION" ||
            continuedActionType === "confirm_goal" ||
            continuedActionType === "propose_goal" ||
            continuedActionType === "create_temporal_series" ||
            continuedActionType === "schedule_occurrence" ||
            continuedActionType === "external_capability_action")
        ) {
          if (continuedActionType === "propose_goal") {
            continuedActionType = "confirm_goal";
          }
          const isGoalAction =
            continuedActionType === "confirm_goal" ||
            continuedActionType === "create_goal" ||
            continuedActionType === "delete_goal";
          const confirmedEntityId = continuedPayload.goalId || pending.candidateEntities?.[0]?.entityId || ctx.activeFocus?.entityId;
          const confirmedTitle = continuedPayload.title || pending.candidateEntities?.[0]?.displayName || ctx.activeFocus?.displayName;
          if (confirmedEntityId && isGoalAction) {
            continuedPayload.goalId = confirmedEntityId;
          }
          if (confirmedTitle) {
            continuedPayload.title = confirmedTitle;
          }
          targetRef = {
            referenceId: generateId("ref"),
            rawExpression: trimmedInput,
            entityType: (pending.missingRequirement?.targetEntityType as any) || "storage",
            kind: "CONTEXTUAL_ANAPHORIC",
            contextualRelation: "PENDING_OPERATION",
            resolutionStrategy: "CONTEXTUAL_RECENT",
            resolvedEntityId: confirmedEntityId,
          };
          parsedTurn.clarification = undefined;
          parsedTurn.ambiguityStatus = "UNAMBIGUOUS";
          const capURN = continuedPayload.capabilityURN || (continuedPayload as any)?.parameters?.capabilityURN || (pending as any).capabilityURN;
          const providerId = continuedPayload.providerId || (continuedPayload as any)?.parameters?.providerId || (pending as any).providerHint;
          parsedTurn.clarification = undefined;
          parsedTurn.ambiguityStatus = "UNAMBIGUOUS";
          parsedTurn.primaryClassification = "CONFIRMATION";
          parsedTurn.conversationalSummary = "Confirmed.";
          parsedTurn.operations = [
            {
              operationId: pending.operationId || generateId("op"),
              domain: continuedDomain,
              actionType: continuedActionType,
              riskClass: "LOW_REVERSIBLE",
              payload: continuedPayload,
              requiresConfirmation: false,
              confirmationGranted: true,
              targetReference: targetRef,
              executionEligibility: "READY",
              dependencies: [],
              capabilityURN: capURN,
              providerHint: providerId,
            },
          ];
        } else if (missingKind === "TARGET_ENTITY_RESOLUTION" || missingKind === "UNKNOWN") {
          // Case 2: Target Entity Resolution
          const rawTargetExpr = trimmedInput
            .replace(/^(?:the\s+task\s+(?:to\s+)?|the\s+one\s+(?:to\s+)?|the\s+task\s+|task\s+(?:to\s+)?)/i, "")
            .trim();
          const { AuthoritativeEntityResolver } = await import("../context/AuthoritativeEntityResolver");
          const resolver = AuthoritativeEntityResolver.getInstance();
          const resolution = await resolver.resolveEntity({
            userId: ctx.userId,
            rawExpression: rawTargetExpr || trimmedInput,
            semanticDescriptor: parsedTurn?.operations?.[0]?.targetReference?.semanticDescriptor,
            kind: parsedTurn?.operations?.[0]?.targetReference?.kind,
            entityType: (pending.missingRequirement?.targetEntityType as any) || "task",
            statusFilter: "pending",
            activeFocus: ctx.activeFocus,
            recentEntities: ctx.recentEntities,
            pendingCandidates: pending.candidateEntities,
            knownTasks: ctx.knownTasks,
          });

          if (resolution.status === "RESOLVED") {
            targetRef = {
              referenceId: generateId("ref"),
              rawExpression: trimmedInput,
              entityType: (pending.missingRequirement?.targetEntityType as any) || "task",
              resolutionStrategy: "EXACT_TITLE",
              resolvedEntityId: resolution.entityId,
              evidence: resolution.evidence,
            };
            if (continuedActionType.includes("task")) {
              continuedPayload.taskId = resolution.entityId;
              continuedPayload.title = resolution.title;
            } else if (continuedActionType.includes("goal")) {
              continuedPayload.goalId = resolution.entityId;
              continuedPayload.title = resolution.title;
            } else if (continuedActionType.includes("workout")) {
              continuedPayload.sessionId = resolution.entityId;
            }
            parsedTurn.clarification = undefined;
            parsedTurn.ambiguityStatus = "UNAMBIGUOUS";
          } else {
            targetRef = {
              referenceId: generateId("ref"),
              rawExpression: trimmedInput,
              entityType: (pending.missingRequirement?.targetEntityType as any) || "task",
              resolutionStrategy: resolution.status === "AMBIGUOUS" ? "AMBIGUOUS_CANDIDATES" : "UNRESOLVED",
              candidateIds: resolution.candidateIds,
              evidence: resolution.evidence,
            };
            parsedTurn.clarification = {
              required: true,
              questionToUser: resolution.clarificationQuestion,
            };
            parsedTurn.ambiguityStatus = "ENTITY_AMBIGUOUS";
          }
        } else if (missingKind === "PARAMETER_VALUE") {
          const paramName = pending.missingRequirement?.parameterName || "value";
          continuedPayload[paramName] = trimmedInput;
          if (continuedActionType === "external_capability_action") {
            const existingParams = { ...(continuedPayload.parameters || {}) };
            if (paramName === "to") {
              const llmTo =
                parsedTurn?.operations?.[0]?.payload?.parameters?.to ||
                parsedTurn?.operations?.[0]?.payload?.to;
              const emailMatches = trimmedInput.match(/[^\s@,;<>()]+@[^\s@,;<>()]+\.[^\s@,;<>()]+/g);
              existingParams.to =
                Array.isArray(llmTo) && llmTo.some((e: any) => typeof e === "string" && e.includes("@"))
                  ? llmTo
                  : emailMatches && emailMatches.length > 0
                    ? emailMatches
                    : [trimmedInput];
            } else {
              existingParams[paramName] = trimmedInput;
            }
            continuedPayload.parameters = existingParams;
          } else {
            continuedPayload[paramName] = trimmedInput;
          }

          if (
            continuedActionType === "create_temporal_series" ||
            continuedActionType === "schedule_occurrence" ||
            pending.missingRequirement?.targetEntityType === "schedule_block"
          ) {
            continuedActionType = "create_temporal_series";
          }

          parsedTurn.clarification = undefined;
          parsedTurn.ambiguityStatus = "UNAMBIGUOUS";
        }

        if (!isAffirmative) {
          parsedTurn.primaryClassification = "CLARIFICATION_RESPONSE";
          const capURN =
            continuedPayload.capabilityURN ||
            (continuedPayload as any)?.parameters?.capabilityURN ||
            (pending as any).capabilityURN;
          const providerId =
            continuedPayload.providerId ||
            (continuedPayload as any)?.parameters?.providerId ||
            (pending as any).providerHint;
          parsedTurn.primaryClassification = "ACTION_REQUEST";
          parsedTurn.conversationalSummary = "Proceeding with your request.";
          parsedTurn.operations = [
            {
              operationId: `op_cont_${Date.now()} `,
              domain: continuedDomain,
              actionType: continuedActionType,
              riskClass: capURN === "productivity.email.send_message" ? "HIGH_IRREVERSIBLE" : "MEDIUM_COMPENSABLE",
              targetReference: targetRef,
              payload: continuedPayload,
              dependencies: [],
              capabilityURN: capURN,
              providerHint: providerId,
              executionEligibility:
                targetRef?.resolvedEntityId || missingKind === "PARAMETER_VALUE" ? "READY" : "REQUIRES_CLARIFICATION",
            },
          ];
        }
      }
    }

    // Normalize affective evidence
    let affectiveEvidence = parsedTurn.affectiveEvidence;
    if (affectiveEvidence && !affectiveEvidence.rawVerbatim) {
      affectiveEvidence.rawVerbatim = trimmedInput;
    }

    // Post-processing & Enrichment
    const operations: SemanticOperation[] = [];
    const rawOps: any[] = Array.isArray(parsedTurn.operations) ? parsedTurn.operations : [];

    for (let i = 0; i < rawOps.length; i++) {
      const rawOp = rawOps[i];
      const opId = rawOp.operationId || `op_0${i + 1} `;
      let actionType: DomainActionType = rawOp.actionType || "create_task";
      let payload = rawOp.payload || {};

      // Unwrap accidental "internal_action" wrapper cleanly if emitted by LLM
      if (
        String(actionType) === "internal_action" &&
        payload &&
        typeof payload === "object" &&
        typeof payload.action === "string" &&
        payload.action.trim()
      ) {
        actionType = payload.action.trim() as DomainActionType;
        const { action: _unwrappedAction, ...restPayload } = payload;
        payload = restPayload;
      }

      const rawActionStr = resolveCanonicalCapabilityURN(String(actionType));
      actionType = rawActionStr as DomainActionType;

      const candidateURN = rawOp.capabilityURN || payload.capabilityURN;
      const canonicalCandidateURN = candidateURN ? resolveCanonicalCapabilityURN(String(candidateURN)) : undefined;
      const descriptor = canonicalCandidateURN ? CapabilityRegistry.getInstance().getCapability(canonicalCandidateURN) : undefined;
      if (descriptor?.source === "INTERNAL_ADAPTER") {
        actionType = (DOMAIN_CAPABILITIES[canonicalCandidateURN as DomainActionType] ? canonicalCandidateURN : actionType) as DomainActionType;
        if (payload && typeof payload === "object" && payload.parameters && typeof payload.parameters === "object") {
          payload = { ...payload.parameters };
        } else if (!rawOp.payload && rawOp.parameters && typeof rawOp.parameters === "object") {
          payload = { ...rawOp.parameters };
        }
        if (String(candidateURN).startsWith("lifeos.memory.")) {
          payload = normalizeMemoryCapabilityParams(String(candidateURN), payload);
        }
      } else if (String(actionType).startsWith("lifeos.memory.")) {
        if (payload && typeof payload === "object" && payload.parameters && typeof payload.parameters === "object") {
          payload = { ...payload.parameters };
        } else if (!rawOp.payload && rawOp.parameters && typeof rawOp.parameters === "object") {
          payload = { ...rawOp.parameters };
        }
        payload = normalizeMemoryCapabilityParams(String(actionType), payload);
      } else if (rawOp.actionType === "external_capability_action" || (rawOp.capabilityURN && !DOMAIN_CAPABILITIES[actionType])) {
        actionType = "external_capability_action";
        if (!payload.capabilityURN) payload.capabilityURN = rawOp.capabilityURN;
        if (!payload.providerId) payload.providerId = rawOp.providerId || rawOp.providerHint;
        if (!payload.parameters && rawOp.parameters) payload.parameters = rawOp.parameters;
      }

      // Ensure propose_goal / create_goal has valid title and cadence
      if (actionType === "propose_goal" || actionType === "create_goal") {
        if (!payload.title) {
          payload.title = payload.name || payload.habit || payload.goalTitle || payload.goal || payload.description || rawOp.targetReference?.semanticDescriptor || rawOp.targetReference?.rawExpression || "Goal";
        }
        if (!payload.cadence) {
          payload.cadence = "daily";
        }
      }

      if (payload.newPriority && !payload.priority) {
        payload.priority = String(payload.newPriority).toLowerCase();
      }
      if (payload.updates?.priority && !payload.priority) {
        payload.priority = String(payload.updates.priority).toLowerCase();
      }
      if (payload.priority) {
        payload.priority = String(payload.priority).toLowerCase();
      }

      // 1. Enrich meals with nutrition estimator
      if (actionType === "log_meal") {
        const mealDesc = payload.description || payload.mealName || trimmedInput;
        const needsEstimation =
          !payload.items ||
          !Array.isArray(payload.items) ||
          payload.items.length === 0 ||
          !payload.totalCalories ||
          payload.items.some((it: any) => typeof it.calories !== "number" || typeof it !== "object");

        if (needsEstimation) {
          const estimated = await NutritionEstimator.getInstance().estimateMeal(mealDesc);
          payload.description = mealDesc;
          payload.items = estimated.items;
          payload.totalCalories = estimated.totalCalories;
          payload.enrichmentSource = estimated.source;
        }
      }

      // 2. Enrich mental state from affective evidence if values are missing
      if (actionType === "record_mental_estimate") {
        if (payload.energy === undefined && affectiveEvidence?.energy?.value !== undefined) {
          payload.energy = affectiveEvidence.energy.value;
        }
        if (payload.stress === undefined && affectiveEvidence?.stress?.value !== undefined) {
          payload.stress = affectiveEvidence.stress.value;
        }
        if (payload.mood === undefined && affectiveEvidence?.mood?.value !== undefined) {
          payload.mood = affectiveEvidence.mood.value;
        }
        if (payload.focus === undefined && affectiveEvidence?.focus?.value !== undefined) {
          payload.focus = affectiveEvidence.focus.value;
        }
        if (!payload.notes && affectiveEvidence?.rawVerbatim) {
          payload.notes = affectiveEvidence.rawVerbatim;
        }
      }

      // 3. Resolve temporal references
      if (actionType === "create_task" || actionType === "update_task" || actionType === "reschedule_task") {
        payload.timezone = timezone;
        payload.referenceTimeMs = refTime;
      }
      let resolvedTemporal: any = undefined;
      if (payload.reminderOffsetMinutes && !isNaN(Number(payload.reminderOffsetMinutes))) {
        const offsetMs = Number(payload.reminderOffsetMinutes) * 60 * 1000;
        const targetDate = new Date(refTime + offsetMs);
        const iso = targetDate.toISOString();
        const localDate = getActiveDate(timezone, 4, targetDate);
        let localTime = "";
        try {
          localTime = new Intl.DateTimeFormat("en-GB", {
            timeZone: timezone,
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          }).format(targetDate);
        } catch (_) {
          localTime = iso.split("T")[1].substring(0, 5);
        }
        payload.dueDate = localDate;
        payload.dueTime = localTime;
        payload.reminders = [iso];
        resolvedTemporal = {
          rawExpression: `${payload.reminderOffsetMinutes}m offset`,
          type: "POINT_IN_TIME",
          parsedAnchor: localDate,
          resolvedDate: localDate,
          resolvedTime: localTime,
          timezone,
          isAmbiguous: false,
        };
      } else {
        const rawTimeExpr = rawOp.temporal?.rawExpression || payload.dueDate || payload.date || payload.dateOnly;
        if (rawOp.temporal?.structuredMeaning) {
          const { resolveStructuredTemporal } = await import("./temporalResolver");
          const temp = resolveStructuredTemporal(rawOp.temporal.structuredMeaning, timezone, refTime);
          resolvedTemporal = {
            rawExpression: rawOp.temporal.rawExpression || `${temp.dateOnly} ${temp.timeOnly || ""} `,
            type: rawOp.temporal.type || "POINT_IN_TIME",
            parsedAnchor: temp.dateOnly,
            resolvedDate: temp.dateOnly,
            resolvedTime: temp.timeOnly,
            timezone,
            isAmbiguous: false,
            structuredMeaning: rawOp.temporal.structuredMeaning,
          };
          if (actionType === "create_task" || actionType === "reschedule_task") {
            payload.dueDate = temp.dateOnly;
            if (temp.timeOnly) payload.dueTime = temp.timeOnly;
            if (temp.timeOnly && temp.isoTimestamp && (!payload.reminders || payload.reminders.length === 0)) {
              payload.reminders = [temp.isoTimestamp];
            }
          }
        } else if (rawTimeExpr) {
          const temp = resolveTemporalExpression(rawTimeExpr, timezone, refTime);
          resolvedTemporal = {
            rawExpression: rawTimeExpr,
            type: "POINT_IN_TIME",
            parsedAnchor: temp.dateOnly,
            resolvedDate: temp.dateOnly,
            resolvedTime: temp.timeOnly,
            timezone,
            isAmbiguous: false,
          };
          if (actionType === "create_task" || actionType === "reschedule_task") {
            payload.dueDate = temp.dateOnly;
            if (temp.timeOnly) payload.dueTime = temp.timeOnly;
            // CRITICAL: Only assign payload.reminders if temp.timeOnly was explicitly resolved!
            // When temp.timeOnly is undefined, temp.isoTimestamp defaults to 12:00 PM noon, which must NOT be assigned as a reminder!
            if (temp.timeOnly && temp.isoTimestamp && (!payload.reminders || payload.reminders.length === 0)) {
              payload.reminders = [temp.isoTimestamp];
            }
          } else if (actionType === "record_mental_estimate") {
            payload.date = temp.dateOnly;
          } else if (actionType === "schedule_occurrence") {
            if (!payload.dateOnly || payload.dateOnly === "today" || payload.dateOnly === "tomorrow") {
              payload.dateOnly = temp.dateOnly;
            }
            if (!payload.startTime && temp.timeOnly) {
              payload.startTime = temp.timeOnly;
            }
          }
        }
      }

      // 3b. Deterministic Normalization for RoutineAI schedule_occurrence
      if (actionType === "schedule_occurrence") {
        if (!payload.dateOnly || payload.dateOnly === "today") {
          payload.dateOnly = resolvedTemporal?.resolvedDate || getActiveDate(timezone, 4, new Date(refTime));
        } else if (payload.dateOnly === "tomorrow") {
          const d = new Date(refTime);
          d.setUTCDate(d.getUTCDate() + 1);
          payload.dateOnly = d.toISOString().split("T")[0];
        }
        if (!payload.kind) {
          payload.kind = "WORK_SESSION";
        }
        if (!payload.rigidity) {
          payload.rigidity = "ELASTIC";
        }
        if (!payload.timezone) {
          payload.timezone = timezone;
        }
        // Normalize interval if startTime is present
        if (payload.startTime) {
          const { normalizeTemporalInterval } = await import("../../temporal/normalization/temporalNormalizer");
          const norm = normalizeTemporalInterval({
            dateOnly: payload.dateOnly,
            startTime: payload.startTime,
            endTime: payload.endTime,
            durationMinutes: payload.durationMinutes,
            timezone,
          });
          if (norm.valid && norm.interval) {
            payload.durationMinutes = norm.interval.durationMinutes;
            payload.endTime = minutesToTimeString(norm.interval.endMinute % 1440);
          }
        }
      }

      // 3c. Deterministic Normalization for log_execution_interval
      if (actionType === "log_execution_interval") {
        if (!payload.dateOnly || payload.dateOnly === "today") {
          payload.dateOnly = resolvedTemporal?.resolvedDate || getActiveDate(timezone, 4, new Date(refTime));
        } else if (payload.dateOnly === "yesterday") {
          const d = new Date(refTime);
          d.setUTCDate(d.getUTCDate() - 1);
          payload.dateOnly = d.toISOString().split("T")[0];
        }

        const dateStr = payload.dateOnly;
        let startMs = payload.startedAtMs;
        let endMs = payload.endedAtMs;

        if (typeof startMs !== "number" || typeof endMs !== "number") {
          const stStr = payload.startTime || payload.time || "09:00";
          const [sh, sm] = stStr.split(":").map(Number);
          const startMin = (sh || 0) * 60 + (sm || 0);

          let durMin = payload.durationMinutes;
          if (!durMin && payload.endTime) {
            const [eh, em] = payload.endTime.split(":").map(Number);
            const endMinute = (eh || 0) * 60 + (em || 0);
            durMin = Math.max(1, endMinute - startMin);
          }
          if (!durMin) durMin = 60;

          const startIso = `${dateStr}T${String(sh || 0).padStart(2, "0")}:${String(sm || 0).padStart(2, "0")}:00Z`;
          startMs = new Date(startIso).getTime();
          endMs = startMs + durMin * 60 * 1000;

          payload.startedAtMs = startMs;
          payload.endedAtMs = endMs;
          payload.durationMinutes = durMin;
        }
      }

      // 3d. Deterministic Normalization for cancel_occurrence / cancel_schedule_range / delete_temporal_series
      if (actionType === "cancel_occurrence") {
        if (!payload.dateOnly || payload.dateOnly === "today") {
          payload.dateOnly = resolvedTemporal?.resolvedDate || getActiveDate(timezone, 4, new Date(refTime));
        }
        if (!payload.status) {
          payload.status = "CANCELLED";
        }
      } else if (actionType === "cancel_schedule_range") {
        const todayLocal = getActiveDate(timezone, 4, new Date(refTime));
        if (!payload.startDate) payload.startDate = resolvedTemporal?.resolvedDate || todayLocal;
        if (!payload.endDate) payload.endDate = payload.startDate;
      } else if (actionType === "delete_temporal_series") {
        if (!payload.effectiveFromDate) {
          payload.effectiveFromDate = getActiveDate(timezone, 4, new Date(refTime));
        }
        if (payload.preservePastHistory === undefined) {
          payload.preservePastHistory = true;
        }
      }

      // 4. Resolve entity references for actions requiring target entities
      let targetRef = rawOp.targetReference || payload.targetReference;
      const cap = DOMAIN_CAPABILITIES[actionType];
      if (cap?.requiresTargetEntity && (!targetRef || !targetRef.resolvedEntityId)) {
        const rawTargetExpr = targetRef?.rawExpression || targetRef?.semanticDescriptor || payload.title || payload.taskId || payload.goalId || "";
        if (rawTargetExpr) {
          const { AuthoritativeEntityResolver } = await import("../context/AuthoritativeEntityResolver");
          const resolver = AuthoritativeEntityResolver.getInstance();
          const resolution = await resolver.resolveEntity({
            userId: ctx.userId,
            rawExpression: rawTargetExpr,
            semanticDescriptor: targetRef?.semanticDescriptor,
            kind: targetRef?.kind,
            contextualRelation: targetRef?.contextualRelation,
            entityType: cap.targetEntityType || "task",
            statusFilter: "pending",
            activeFocus: ctx.activeFocus,
            recentEntities: ctx.recentEntities,
            pendingCandidates: (ctx.pendingOperation as any)?.candidateEntities,
            knownTasks: ctx.knownTasks,
            matchAll: payload.matchAll === true,
            startTime: typeof payload.startTime === "string" ? payload.startTime : undefined,
            daysOfWeek: Array.isArray(payload.daysOfWeek) ? payload.daysOfWeek : undefined,
          });

          if (resolution.status === "RESOLVED") {
            targetRef = {
              referenceId: generateId("ref"),
              rawExpression: rawTargetExpr,
              semanticDescriptor: targetRef?.semanticDescriptor,
              kind: targetRef?.kind,
              entityType: cap.targetEntityType || "task",
              resolutionStrategy: targetRef?.kind === "CONTEXTUAL_ANAPHORIC" ? "CONTEXTUAL_RECENT" : "EXACT_TITLE",
              resolvedEntityId: resolution.entityId,
              evidence: resolution.evidence,
            };
            if (cap.targetEntityType === "task") {
              payload.taskId = resolution.entityId;
              if (actionType === "update_task") {
                payload.targetEntityTitle = resolution.title;
              } else {
                payload.title = resolution.title;
              }
            } else if (cap.targetEntityType === "goal") {
              payload.goalId = resolution.entityId;
              payload.title = resolution.title;
            } else if (cap.targetEntityType === "workout") {
              payload.sessionId = resolution.entityId;
            } else if (cap.targetEntityType === "schedule_block") {
              const details = (resolution.evidence?.evidenceDetails || {}) as Record<string, any>;
              if (details.seriesId && !payload.seriesId) {
                payload.seriesId = details.seriesId;
              }
              if (Array.isArray(details.seriesIds) && details.seriesIds.length > 0) {
                payload.seriesIds = details.seriesIds;
              }
              if (details.occurrenceId && !payload.occurrenceId && actionType !== "delete_temporal_series") {
                payload.occurrenceId = details.occurrenceId;
              }
              if (!payload.title && resolution.title) {
                payload.title = resolution.title;
              }
            }
          } else if (resolution.status === "AMBIGUOUS") {
            targetRef = {
              referenceId: generateId("ref"),
              rawExpression: rawTargetExpr,
              entityType: cap.targetEntityType || "task",
              resolutionStrategy: "AMBIGUOUS_CANDIDATES",
              candidateIds: resolution.candidateIds,
              evidence: resolution.evidence,
            };
            parsedTurn.clarification = {
              required: true,
              questionToUser: resolution.clarificationQuestion,
            };
            parsedTurn.ambiguityStatus = "ENTITY_AMBIGUOUS";
          } else if (resolution.status === "NOT_FOUND") {
            targetRef = {
              referenceId: generateId("ref"),
              rawExpression: rawTargetExpr,
              entityType: cap.targetEntityType || "task",
              resolutionStrategy: "UNRESOLVED",
              evidence: resolution.evidence,
            };
            parsedTurn.clarification = {
              required: true,
              questionToUser: resolution.clarificationQuestion,
            };
            parsedTurn.ambiguityStatus = "ENTITY_AMBIGUOUS";
          }
        } else if (!targetRef?.resolvedEntityId) {
          const noun = cap.verbalization?.entityNoun || "item";
          parsedTurn.clarification = {
            required: true,
            questionToUser: `Which ${noun} are you referring to ? `,
          };
          parsedTurn.ambiguityStatus = "ENTITY_AMBIGUOUS";
        }
      }

      let opDomain = rawOp.domain;
      if (!opDomain) {
        const cap = rawOp.capabilityURN || payload.capabilityURN || candidateURN;
        if (cap && typeof cap === "string") {
          if (cap.startsWith("health.")) {
            opDomain = "health";
          } else if (cap.startsWith("wellness.")) {
            opDomain = "wellness";
          } else {
            opDomain = "productivity";
          }
        } else {
          opDomain = "productivity";
        }
      }

      const op: SemanticOperation = {
        operationId: opId,
        domain: opDomain,
        actionType,
        riskClass: (rawOp.riskClass as OperationRiskClass) || (rawOp.requiresConfirmation ? "HIGH_IRREVERSIBLE" : "LOW_REVERSIBLE"),
        targetReference: targetRef,
        temporal: resolvedTemporal,
        payload,
        dependencies: Array.isArray(rawOp.dependencies) ? rawOp.dependencies : [],
        executionEligibility: "READY",
        capabilityURN:
          rawOp.capabilityURN ||
          payload.capabilityURN ||
          (descriptor?.source === "INTERNAL_ADAPTER"
            ? candidateURN
            : String(actionType).startsWith("lifeos.")
              ? actionType
              : undefined),
        providerHint: rawOp.providerId || rawOp.providerHint || payload.providerId,
      };

      const eligibility = isOperationExecutable(op);
      if (!eligibility.executable) {
        op.executionEligibility = "REQUIRES_CLARIFICATION";
      }

      operations.push(op);
    }

    const validDomains = new Set<IntentRelevanceDomain>(["SCHEDULE", "HEALTH", "TASKS", "GENERAL"]);
    const parsedDomains = Array.isArray(parsedTurn.relevanceDomains)
      ? parsedTurn.relevanceDomains.filter((d: unknown): d is IntentRelevanceDomain => typeof d === "string" && validDomains.has(d as IntentRelevanceDomain))
      : undefined;
    const derivedDomainsFromOps = operations
      .map((op) => {
        const urn = op.capabilityURN || (op.payload?.capabilityURN as string | undefined) || op.actionType;
        return CapabilityRegistry.getInstance().getCapability(urn)?.contextDomain;
      })
      .filter((d): d is IntentRelevanceDomain => Boolean(d));
    const relevanceDomains = parsedDomains && parsedDomains.length > 0
      ? parsedDomains
      : derivedDomainsFromOps.length > 0
        ? Array.from(new Set(derivedDomainsFromOps))
        : undefined;

    const durationMs = Date.now() - startTime;
    const finalTurn: SemanticTurn = {
      turnId,
      schemaVersion: 2,
      userId: ctx.userId,
      conversationId: ctx.conversationId || generateId("conv"),
      timestamp: refTime,
      rawInput: trimmedInput,
      normalizedTimezone: timezone,
      provenance: {
        interpreterProvider: "groq",
        modelIdentifier: resolveGroqModel(),
        promptVersionHash: PROMPT_HASH,
        contextSnapshotId: "ctx_live",
        contextSnapshotHash: crypto.createHash("sha256").update(JSON.stringify(ctx)).digest("hex"),
        inferenceDurationMs: durationMs,
      },
      primaryClassification: (parsedTurn.primaryClassification as TurnPrimaryClassification) || (operations.length > 0 ? "ACTION_REQUEST" : "CASUAL_DIALOGUE"),
      ambiguityStatus: (parsedTurn.ambiguityStatus as AmbiguityStatus) || "UNAMBIGUOUS",
      operations,
      affectiveEvidence,
      conversationalSummary: parsedTurn.conversationalSummary || trimmedInput,
      clarification: parsedTurn.clarification,
      requiresRetrieval: typeof parsedTurn.requiresRetrieval === "boolean" ? parsedTurn.requiresRetrieval : undefined,
      relevanceDomains,
      objectiveComplexity:
        parsedTurn.objectiveComplexity === "SIMPLE" ||
          parsedTurn.objectiveComplexity === "INVESTIGATIVE" ||
          parsedTurn.objectiveComplexity === "MULTI_STEP"
          ? parsedTurn.objectiveComplexity
          : undefined,
      informationNeed: typeof parsedTurn.informationNeed === "string" ? parsedTurn.informationNeed : undefined,
      memorySignals:
        parsedTurn.memorySignals && typeof parsedTurn.memorySignals === "object"
          ? {
            containsPersonalContext: Boolean(parsedTurn.memorySignals.containsPersonalContext),
            isTransientOnly: Boolean(parsedTurn.memorySignals.isTransientOnly),
            suggestedSensitivity:
              parsedTurn.memorySignals.suggestedSensitivity === "sensitive" ? "sensitive" : "normal",
          }
          : undefined,
    };

    recordTraceStep({
      layer: "langgraph",
      component: "SemanticIntentInterpreter",
      operation: "semantic_interpretation",
      status: "COMPLETED",
      startedAtMs: startTime,
      durationMs,
      inputs: {
        rawInput: trimmedInput,
        activeMode: ctx.activeMode || "standard",
        hasPendingOperation: Boolean(ctx.pendingOperation),
        recentHistoryCount: ctx.recentHistory?.length || 0,
      },
      decision: {
        primaryClassification: finalTurn.primaryClassification,
        ambiguityStatus: finalTurn.ambiguityStatus,
        relevanceDomains: finalTurn.relevanceDomains,
        objectiveComplexity: finalTurn.objectiveComplexity,
        requiresRetrieval: finalTurn.requiresRetrieval,
      },
      outputs: {
        operations: finalTurn.operations.map((op) => ({
          operationId: op.operationId,
          actionType: op.actionType,
          capabilityURN: op.capabilityURN,
          providerHint: op.providerHint,
          domain: op.domain,
          payload: op.payload,
        })),
      },
    });

    return finalTurn;
  }
  /**
   * Fail-Safe Fallback when LLM is unreachable or encounters an outage
   * Pure model-driven architecture: NEVER guesses with regexes or brittle substring checks.
   */
  private heuristicInterpretation(input: string, _ctx: SemanticInterpreterContext): any {
    // Fail-safe: zero NL regex command guessing when LLM is unreachable.
    return {
      primaryClassification: "CASUAL_DIALOGUE",
      ambiguityStatus: "UNAMBIGUOUS",
      conversationalSummary: input,
      operations: [],
    };
  }
}
