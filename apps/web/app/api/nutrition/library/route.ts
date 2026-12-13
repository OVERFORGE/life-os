import { connectDB } from "@/server/db/connect";
import { getAuthSession } from "@/lib/auth";
import { FoodItem } from "@/server/db/models/FoodItem";
import { createCatalogDocWithOutbox } from "@/features/catalog/services/catalogMutationEngine";
import { FoodItemCreateSchema } from "@/features/catalog/schemas/catalogSchemas";

export async function GET(req: Request) {
  try {
    const session = await getAuthSession();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });

    await connectDB();
    const foods = await FoodItem.find({ userId: session.user.id }).sort({ createdAt: -1 });

    return Response.json({ success: true, foods });
  } catch (error: any) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await getAuthSession();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json().catch(() => null);
    const parsed = FoodItemCreateSchema.safeParse(body);
    if (!parsed.success) {
      return Response.json(
        { error: "Validation failed", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    await connectDB();

    const res = await createCatalogDocWithOutbox({
      userId: session.user.id,
      model: FoodItem,
      aggregateType: "food_item",
      eventType: "domain.catalog.updated",
      domain: "nutrition",
      docFields: { ...parsed.data, userId: session.user.id },
      options: { source: "web.nutrition.library.create" },
    });

    return Response.json({ success: true, food: res.doc });
  } catch (error: any) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}
