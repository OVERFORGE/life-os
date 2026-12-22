import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { connectIsolatedTestDB, disconnectIsolatedTestDB } from "./helpers/testDbIsolation";
import { User } from "../../../../apps/web/server/db/models/User";
import { ConversationService } from "../services/ConversationService";
import { setMockGroqChat } from "../shared/groq";
import { ActionAdapterRegistry } from "../orchestration/kernel/ActionAdapters";
import { registerDefaultActionAdapters } from "../orchestration/kernel/DefaultActionAdapters";
import { STATUS_PHASE_LABELS } from "../../../../apps/web/features/chat/sseStreamParser";

describe("Observability V1 Phase 3: Admin Auth, Observability API & Frontend UX", () => {
  const prevAdminEmails = process.env.ADMIN_EMAILS;

  before(async () => {
    await connectIsolatedTestDB({ dbName: "life-os-obs-v1-phase3-test" });
    registerDefaultActionAdapters(ActionAdapterRegistry.getInstance());
  });

  after(async () => {
    setMockGroqChat(undefined);
    if (prevAdminEmails === undefined) {
      delete process.env.ADMIN_EMAILS;
    } else {
      process.env.ADMIN_EMAILS = prevAdminEmails;
    }
    await ConversationService.getInstance().flushPendingPostCommitTasks(2000);
    await disconnectIsolatedTestDB({ dropDatabase: true });
  });

  it("Admin API routes fail closed (401) when unauthenticated", async () => {
    const { GET: getTraces } = await import(
      "../../../../apps/web/app/api/admin/observability/traces/route"
    );
    const { GET: getSimulation } = await import(
      "../../../../apps/web/app/api/admin/simulation/route"
    );

    const tracesRes = await getTraces(
      new NextRequest("http://localhost:3000/api/admin/observability/traces")
    );
    assert.equal(tracesRes.status, 401);

    const simRes = await getSimulation();
    assert.equal(simRes.status, 401);
  });

  it("isAdminEmailAllowed enforces ADMIN_EMAILS allowlist and fails closed when unset", async () => {
    const { isAdminEmailAllowed } = await import("../../../../apps/web/lib/adminAuth");

    delete process.env.ADMIN_EMAILS;
    assert.equal(isAdminEmailAllowed("admin@lifeos.local"), false);

    process.env.ADMIN_EMAILS = "owner@lifeos.local, ops@lifeos.local";
    assert.equal(isAdminEmailAllowed("owner@lifeos.local"), true);
    assert.equal(isAdminEmailAllowed("intruder@lifeos.local"), false);
  });

  it("Frontend STATUS_PHASE_LABELS use natural human-readable copy without internal jargon", () => {
    const values = Object.values(STATUS_PHASE_LABELS).join(" ");
    assert.doesNotMatch(values, /execution context|capability step|workflow steps|Synthesizing/i);
  });

  it("Persisted trace records include full step & payload data for admin inspection", async () => {
    const user = await User.create({ name: "Phase 3 User", email: "obs_phase3@test.local" });
    const userId = String(user._id);

    setMockGroqChat(async () => "Here is your friendly summary.");

    const res = await ConversationService.getInstance().executeUserRequest({
      userId,
      conversationId: "conv_obs_phase3",
      message: "How is my day looking?",
      streamFormat: "events",
    });
    const executionId = res.headers.get("x-lifeos-execution-id");
    assert.ok(executionId);
    await res.text();
    await new Promise((r) => setTimeout(r, 100));

    const { ExecutionTraceRecordModel } = await import(
      "../../../../apps/web/server/db/models/ExecutionTraceRecordModel"
    );
    const trace = (await ExecutionTraceRecordModel.findOne({ executionId }).lean()) as any;
    assert.ok(trace);
    assert.ok(Array.isArray(trace.steps) && trace.steps.length >= 3);
    assert.ok(trace.finalFrontendPayload);
    setMockGroqChat(undefined);
  });

  it("Fails closed without CASUAL_DIALOGUE hallucination when LLM providers fail", async () => {
    const user = await User.create({ name: "Outage User", email: "obs_phase3_outage@test.local" });
    const userId = String(user._id);

    setMockGroqChat(async () => {
      const err: any = new Error("All LLM models failed due to provider rate limits across Groq and Gemini tiers");
      err.code = "ALL_PROVIDERS_RATE_LIMITED";
      throw err;
    });

    const res = await ConversationService.getInstance().executeUserRequest({
      userId,
      conversationId: "conv_obs_phase3_outage",
      message: "Fetch my last 10 documents from Google Drive",
      streamFormat: "events",
    });
    const sseText = await res.text();
    assert.match(sseText, /rate-limited|Nothing was executed/i);
    assert.doesNotMatch(sseText, /Live Verified|wariCrew/i);
    setMockGroqChat(undefined);
  });

  it("Asks for missing recipient email before HITL confirmation and preserves capability on reply", async () => {
    const user = await User.create({ name: "Email Clarify User", email: "obs_phase3_email@test.local" });
    const userId = String(user._id);

    setMockGroqChat(async (req: any) => {
      const lastUser = [...(req?.messages || [])].reverse().find((m: any) => m.role === "user")?.content || "";
      if (lastUser.includes("Mail Ankur")) {
        return JSON.stringify({
          primaryClassification: "ACTION_REQUEST",
          ambiguityStatus: "UNAMBIGUOUS",
          conversationalSummary: "Send email to Ankur",
          operations: [
            {
              operationId: "op_email_1",
              actionType: "external_capability_action",
              requiresConfirmation: true,
              payload: {
                capabilityURN: "productivity.email.send_message",
                providerId: "gmail",
                parameters: {
                  to: ["Ankur"],
                  subject: "Great work",
                  bodyText: "You are a good co-founder.",
                },
              },
            },
          ],
        });
      }
      return JSON.stringify({
        primaryClassification: "CLARIFICATION_RESPONSE",
        ambiguityStatus: "UNAMBIGUOUS",
        conversationalSummary: "Provided email address",
        operations: [],
      });
    });

    // Turn 1: Missing email -> must ask for recipient email, NOT show HITL confirmation yet
    const res1 = await ConversationService.getInstance().executeUserRequest({
      userId,
      conversationId: "conv_obs_phase3_email",
      message: "Mail Ankur that he is a good co-founder",
      streamFormat: "events",
    });
    const sse1 = await res1.text();
    assert.match(sse1, /What email address/i);
    assert.doesNotMatch(sse1, /"type":"confirmation_required"/);

    // Turn 2: User supplies valid email -> must preserve capability and present HITL confirmation with To: ankur@example.com
    const res2 = await ConversationService.getInstance().executeUserRequest({
      userId,
      conversationId: "conv_obs_phase3_email",
      message: "ankur@example.com",
      streamFormat: "events",
    });
    const sse2 = await res2.text();
    assert.match(sse2, /"type":"confirmation_required"/);
    assert.match(sse2, /ankur@example\.com/);
    setMockGroqChat(undefined);
  });
});
