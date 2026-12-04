import { requireAdminSession } from "@/lib/adminAuth";
import { NextRequest, NextResponse } from "next/server";
import { bindSimModels, connectSimDB } from "@/simulation/db/simConnection";
import { buildSimulationProfileFromPersona, generatePersonaUid } from "@/simulation/personas";
import mongoose from "mongoose";

type RouteParams = { params: Promise<{ id: string }> };

// POST /api/admin/personas/[id]/clone
export async function POST(req: NextRequest, props: RouteParams) {
  const adminAuth = await requireAdminSession();
  if (!adminAuth.ok) return adminAuth.response;

  try {
    const { id } = await props.params;
    const simConn = await connectSimDB();
    const { SimulationPersona } = bindSimModels(simConn);

    const query = mongoose.Types.ObjectId.isValid(id)
      ? { _id: new mongoose.Types.ObjectId(id) }
      : { personaUid: id };
    const source = await SimulationPersona.findOne(query).lean() as any;
    if (!source) {
      return NextResponse.json({ error: "Persona not found" }, { status: 404 });
    }

    const body = await req.json().catch(() => ({}));
    const existingCopies = await SimulationPersona.countDocuments({
      code: { $regex: `^${source.code}_COPY` },
    });
    const newCode = (body.code ? String(body.code) : `${source.code}_COPY_${existingCopies + 1}`)
      .trim()
      .toUpperCase();
    const newName = body.name ? String(body.name).trim() : `${source.name} (Copy ${existingCopies + 1})`;

    const clash = await SimulationPersona.findOne({ code: newCode, isDeleted: { $ne: true } }).lean();
    if (clash) {
      return NextResponse.json({ error: `Code "${newCode}" is already in use.` }, { status: 409 });
    }

    const archetype = source.metadata?.archetype ?? "CUSTOM";
    const personaUid = generatePersonaUid(archetype, newCode);

    const cloned = await SimulationPersona.create({
      personaUid,
      code: newCode,
      name: newName,
      description: source.description ?? "",
      templateId: source.templateId ?? null,
      templateVersion: source.templateVersion ?? "1.0.0",
      isTemplate: false,
      identity: source.identity ?? {},
      traits: source.traits ?? {},
      initialState: source.initialState ?? {},
      lifestyle: source.lifestyle ?? {},
      motivation: source.motivation ?? {},
      simulationProfile: source.simulationProfile ?? buildSimulationProfileFromPersona(source),
      capabilities: source.capabilities ?? {},
      memoryProfile: source.memoryProfile ?? {},
      supportedScenarioTypes: source.supportedScenarioTypes ?? [],
      metadata: { ...(source.metadata ?? {}), clonedFromPersonaUid: source.personaUid },
      behaviorPolicy: source.behaviorPolicy ?? {},
      promptVersion: source.promptVersion ?? "v1.0.0",
      personaVersion: source.personaVersion ?? "1.0.0",
      schemaVersion: source.schemaVersion ?? "1.0.0",
      previousVersionId: source._id,
      tags: source.tags ?? [],
      isActive: true,
      isDeleted: false,
    });

    return NextResponse.json({ persona: { ...cloned.toObject(), id: cloned._id.toString() } }, { status: 201 });
  } catch (err: unknown) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Error" }, { status: 500 });
  }
}
