import { FoodItem } from "../../../server/db/models/FoodItem";
import { DayTemplate } from "../../../server/db/models/DayTemplate";
import { NutritionLog } from "../../../server/db/models/NutritionLog";
import { User } from "../../../server/db/models/User";
import { getActiveDate } from "../../../automation/timeUtils";
import { requireKernelBinding } from "../../../persistence/KernelAppBindings";
const saveNutritionLogWithOutbox = (...args: any[]) => requireKernelBinding("nutritionLogEngine").saveNutritionLogWithOutbox(...args);
const createCatalogDocWithOutbox = (...args: any[]) => requireKernelBinding("catalogMutationEngine").createCatalogDocWithOutbox(...args);

// Parses free-text like "4 bananas and 2 eggs" into [{name, quantity}]
function parseIngredients(description: string): { name: string; quantity: number }[] {
    const pattern = /(\d+(?:\.\d+)?)\s+([a-zA-Z\s]+)/g;
    const results: { name: string; quantity: number }[] = [];
    let match;
    const text = description.toLowerCase();
    while ((match = pattern.exec(text)) !== null) {
        const quantity = parseFloat(match[1]);
        const name = match[2].trim().replace(/\s+and\s*$/, "").replace(/s$/, ""); // basic singular
        results.push({ name, quantity });
    }
    return results;
}

export async function handleLogMeal(payload: { description: string; date?: string; items?: any[]; totalCalories?: number; mealType?: any }, userId: string) {
    const user = await User.findById(userId).select("settings").lean();
    const today = payload.date || getActiveDate(user?.settings?.timezone);
    const isHistoricalLog = !!payload.date;
    if (isHistoricalLog) {
        console.log(`📅 [handleLogMeal] Logging to historical date: ${today}`);
    }

    const desc = payload.description?.toLowerCase() || "";

    // ─── Path 0: Pre-structured items (e.g. from domain intelligence) ────────
    if (payload.items && Array.isArray(payload.items) && payload.items.length > 0) {
        const structuredMeals: any[] = [];
        let addedCals = 0, addedProtein = 0, addedCarbs = 0, addedFats = 0;

        for (const it of payload.items) {
            const itemName = it.name || "Food Item";
            let foodDoc = await FoodItem.findOne({ userId, name: new RegExp(`^${itemName}$`, "i") });
            if (!foodDoc) {
                const foodRes = await createCatalogDocWithOutbox({
                    userId,
                    model: FoodItem,
                    aggregateType: "food_item",
                    eventType: "domain.catalog.updated",
                    domain: "nutrition",
                    docFields: {
                        userId,
                        name: itemName,
                        baseWeight: it.amount || 100,
                        macros: {
                            calories: it.calories || 100,
                            protein: it.protein || 5,
                            carbs: it.carbs || 10,
                            fats: it.fats || 3,
                        },
                    },
                    options: { source: "kernel.log_meal.food_item" },
                });
                foodDoc = foodRes.doc;
            }

            const itemCals = Math.round(it.calories ?? foodDoc.macros.calories);
            const itemProtein = parseFloat((it.protein ?? foodDoc.macros.protein).toFixed(1));
            const itemCarbs = parseFloat((it.carbs ?? foodDoc.macros.carbs).toFixed(1));
            const itemFats = parseFloat((it.fats ?? foodDoc.macros.fats).toFixed(1));

            structuredMeals.push({
                mealType: payload.mealType || "snack",
                foodItemId: foodDoc._id,
                amount: it.amount || foodDoc.baseWeight || 100,
                macros: {
                    calories: itemCals,
                    protein: itemProtein,
                    carbs: itemCarbs,
                    fats: itemFats,
                }
            });

            addedCals += itemCals;
            addedProtein += itemProtein;
            addedCarbs += itemCarbs;
            addedFats += itemFats;
        }

        const existing = await NutritionLog.findOne({ userId, date: today });
        const existingMeals = existing?.meals || [];
        const existingTotals = existing?.dailyTotals || { calories: 0, protein: 0, carbs: 0, fats: 0 };
        const updatedTotals = {
            calories: Math.round((existingTotals.calories || 0) + addedCals),
            protein: parseFloat(((existingTotals.protein || 0) + addedProtein).toFixed(1)),
            carbs: parseFloat(((existingTotals.carbs || 0) + addedCarbs).toFixed(1)),
            fats: parseFloat(((existingTotals.fats || 0) + addedFats).toFixed(1)),
        };

        const saved = await saveNutritionLogWithOutbox({
            userId,
            date: today,
            meals: [...existingMeals, ...structuredMeals],
            dailyTotals: updatedTotals,
            options: { source: "kernel.log_meal.structured" },
        });
        if (!saved.success) {
            throw new Error(saved.error || "Failed to save meal via outbox");
        }

        return {
            type: "log_meal",
            success: true,
            data: {
                itemsLogged: structuredMeals.length,
                totalCaloriesAdded: addedCals,
                newDayTotal: updatedTotals.calories,
                message: `Logged ${structuredMeals.length} item(s) (${addedCals} kcal). Day total: ${updatedTotals.calories} kcal.`
            }
        };
    }

    // ─── Path 1: Template matching ───────────────────────────────────────
    // If description sounds like a template (no numbers) → try fuzzy template name match
    const templates = await DayTemplate.find({ userId }).populate("meals.foodItemId").lean();
    const matchedTemplate = templates.find(t =>
        desc.includes(t.name.toLowerCase()) ||
        t.name.toLowerCase().split(" ").every((word: string) => desc.includes(word))
    );

    if (matchedTemplate) {
        return await applyTemplate(matchedTemplate, userId, today);
    }

    // ─── Path 2: Ingredient parsing ──────────────────────────────────────
    const ingredients = parseIngredients(desc);

    // ─── Path 2.5: Fallback — whole-description food name match ─────────
    // Fires when description has no numbers (e.g. "log my ghee grilled chicken")
    // Strips filler words, fuzzy-matches the remainder against the food library.
    if (ingredients.length === 0) {
        const library = await FoodItem.find({ userId }).lean();

        // Remove common log-command filler words (including possessives like "today's")
        const fillerPattern = /\b(log|add|record|track|ate|had|eat|my|the|some|a|an|please|to|today|today's?|for|food|meal|snack|dinner|lunch|breakfast|into)\b|'s/gi;
        const cleaned = desc.replace(fillerPattern, " ").replace(/\s+/g, " ").trim();
        const cleanedWords = cleaned.split(" ").filter(w => w.length > 2);

        // Best-match: score each food item; highest overlap wins (avoids short names beating specific ones)
        let directMatch: any;
        let bestScore = 0;
        for (const f of library) {
            const fname = f.name.toLowerCase();
            if (fname.includes(cleaned) || cleaned.includes(fname)) {
                const score = 1000 + fname.length;
                if (score > bestScore) { bestScore = score; directMatch = f; }
                continue;
            }
            const fwords = fname.split(" ").filter((w: string) => w.length > 2);
            const matchCount = fwords.filter((w: string) => cleanedWords.includes(w)).length;
            const threshold = Math.min(2, fwords.length);
            if (matchCount >= threshold && matchCount > bestScore) {
                bestScore = matchCount;
                directMatch = f;
            }
        }

        if (!directMatch) {
            // Auto-create on-demand FoodItem for uncataloged item via outbox
            const foodRes = await createCatalogDocWithOutbox({
                userId,
                model: FoodItem,
                aggregateType: "food_item",
                eventType: "domain.catalog.updated",
                domain: "nutrition",
                docFields: {
                    userId,
                    name: cleaned || "Custom Meal",
                    baseWeight: 150,
                    macros: {
                        calories: payload.totalCalories || 250,
                        protein: 12,
                        carbs: 30,
                        fats: 8,
                    },
                },
                options: { source: "kernel.log_meal.food_item" },
            });
            directMatch = foodRes.doc;
        }

        // Default: 1 serving = 1 baseWeight
        const macros = directMatch.macros;
        const mealEntry = {
            mealType: "snack" as const,
            foodItemId: directMatch._id,
            amount: directMatch.baseWeight,
            macros: {
                calories: Math.round(macros.calories),
                protein: parseFloat(macros.protein.toFixed(1)),
                carbs: parseFloat(macros.carbs.toFixed(1)),
                fats: parseFloat(macros.fats.toFixed(1)),
            }
        };

        const existing = await NutritionLog.findOne({ userId, date: today });
        const existingMeals = existing?.meals || [];
        const existingTotals = existing?.dailyTotals || { calories: 0, protein: 0, carbs: 0, fats: 0 };
        const updatedTotals = {
            calories: Math.round((existingTotals.calories || 0) + macros.calories),
            protein: parseFloat(((existingTotals.protein || 0) + macros.protein).toFixed(1)),
            carbs: parseFloat(((existingTotals.carbs || 0) + macros.carbs).toFixed(1)),
            fats: parseFloat(((existingTotals.fats || 0) + macros.fats).toFixed(1)),
        };

        const saved = await saveNutritionLogWithOutbox({
            userId,
            date: today,
            meals: [...existingMeals, mealEntry],
            dailyTotals: updatedTotals,
            options: { source: "kernel.log_meal.direct" },
        });
        if (!saved.success) {
            throw new Error(saved.error || "Failed to save meal via outbox");
        }

        return {
            type: "log_meal",
            success: true,
            data: {
                itemsLogged: 1,
                notFound: [],
                totalCaloriesAdded: Math.round(macros.calories),
                newDayTotal: updatedTotals.calories,
                message: `Logged 1 serving of "${directMatch.name}" (${Math.round(macros.calories)} kcal, ${directMatch.baseWeight}g). New day total: ${updatedTotals.calories} kcal.`
            }
        };
    }

    const library = await FoodItem.find({ userId }).lean();
    const mealsToAdd: any[] = [];
    let totalCals = 0, totalProtein = 0, totalCarbs = 0, totalFats = 0;
    const missed: string[] = [];

    for (const ing of ingredients) {
        // Fuzzy search: find best matching food in library
        const match = library.find(f =>
            f.name.toLowerCase().includes(ing.name) || ing.name.includes(f.name.toLowerCase())
        );

        if (!match) {
            missed.push(ing.name);
            continue;
        }

        // Push N individual entries of baseWeight each (e.g. "3 bananas" → 3 × 120g entries)
        const multiplier = ing.quantity;
        for (let i = 0; i < multiplier; i++) {
            mealsToAdd.push({
                mealType: "snack",
                foodItemId: match._id,
                amount: match.baseWeight, // one unit
                macros: {
                    calories: Math.round(match.macros.calories),
                    protein: parseFloat(match.macros.protein.toFixed(1)),
                    carbs: parseFloat(match.macros.carbs.toFixed(1)),
                    fats: parseFloat(match.macros.fats.toFixed(1)),
                }
            });
        }

        const cals = match.macros.calories * multiplier;
        const protein = match.macros.protein * multiplier;
        const carbs = match.macros.carbs * multiplier;
        const fats = match.macros.fats * multiplier;

        totalCals += cals;
        totalProtein += protein;
        totalCarbs += carbs;
        totalFats += fats;
    }

    if (mealsToAdd.length === 0) {
        return {
            type: "log_meal",
            success: false,
            error: `None of the foods (${missed.join(", ")}) were found in your library. Please add them first.`
        };
    }

    // Upsert into NutritionLog — append to existing meals array
    const existing = await NutritionLog.findOne({ userId, date: today });
    const existingMeals = existing?.meals || [];
    const existingTotals = existing?.dailyTotals || { calories: 0, protein: 0, carbs: 0, fats: 0 };

    const updatedTotals = {
        calories: Math.round((existingTotals.calories || 0) + totalCals),
        protein: parseFloat(((existingTotals.protein || 0) + totalProtein).toFixed(1)),
        carbs: parseFloat(((existingTotals.carbs || 0) + totalCarbs).toFixed(1)),
        fats: parseFloat(((existingTotals.fats || 0) + totalFats).toFixed(1)),
    };

    const saved = await saveNutritionLogWithOutbox({
        userId,
        date: today,
        meals: [...existingMeals, ...mealsToAdd],
        dailyTotals: updatedTotals,
        options: { source: "kernel.log_meal.ingredients" },
    });
    if (!saved.success) {
        throw new Error(saved.error || "Failed to save meal via outbox");
    }

    return {
        type: "log_meal",
        success: true,
        data: {
            itemsLogged: mealsToAdd.length,
            notFound: missed,
            totalCaloriesAdded: Math.round(totalCals),
            newDayTotal: updatedTotals.calories,
            message: `Logged ${mealsToAdd.length} item(s) (${Math.round(totalCals)} kcal).${missed.length > 0 ? ` Could not find: ${missed.join(", ")}.` : ""}`
        }
    };
}

async function applyTemplate(template: any, userId: string, today: string) {
    const meals: any[] = [];
    let totalCals = 0, totalProtein = 0, totalCarbs = 0, totalFats = 0;

    for (const meal of template.meals) {
        const food = meal.foodItemId;
        if (!food) continue;

        const ratio = meal.customAmount / food.baseWeight;
        const cals = Math.round(food.macros.calories * ratio);
        const protein = parseFloat((food.macros.protein * ratio).toFixed(1));
        const carbs = parseFloat((food.macros.carbs * ratio).toFixed(1));
        const fats = parseFloat((food.macros.fats * ratio).toFixed(1));

        meals.push({
            mealType: meal.mealType,
            foodItemId: food._id,
            amount: meal.customAmount,
            macros: { calories: cals, protein, carbs, fats },
        });

        totalCals += cals;
        totalProtein += protein;
        totalCarbs += carbs;
        totalFats += fats;
    }

    // Append template meals on top of whatever is already logged today
    const existing = await NutritionLog.findOne({ userId, date: today });
    const existingMeals = existing?.meals || [];
    const existingTotals = existing?.dailyTotals || { calories: 0, protein: 0, carbs: 0, fats: 0 };

    const updatedTotals = {
        calories: Math.round((existingTotals.calories || 0) + totalCals),
        protein: parseFloat(((existingTotals.protein || 0) + totalProtein).toFixed(1)),
        carbs: parseFloat(((existingTotals.carbs || 0) + totalCarbs).toFixed(1)),
        fats: parseFloat(((existingTotals.fats || 0) + totalFats).toFixed(1)),
    };

    const saved = await saveNutritionLogWithOutbox({
        userId,
        date: today,
        meals: [...existingMeals, ...meals],
        dailyTotals: updatedTotals,
        options: { source: "kernel.log_meal.template" },
    });
    if (!saved.success) {
        throw new Error(saved.error || "Failed to save meal template via outbox");
    }

    return {
        type: "log_meal",
        success: true,
        data: {
            templateApplied: template.name,
            itemsLogged: meals.length,
            templateCalories: Math.round(totalCals),
            newDayTotal: updatedTotals.calories,
            message: `Applied "${template.name}" template — added ${meals.length} meal(s) (${Math.round(totalCals)} kcal from template, ${updatedTotals.calories} kcal total for today).`
        }
    };
}
