// CACHE BUST 
import React, { useState, useCallback, useEffect } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { darkTheme, palette } from '@life-os/design-system';
import { Camera, Activity, ChevronRight, BookOpen, Layers, ArrowLeft, CalendarDays } from 'lucide-react-native';
import { useRouter } from 'expo-router';
import { useFocusCallback } from '../../../utils/useFocusQuery';
import { useToast } from '../../../components/ui/Toast';
import { fetchWithAuth } from '../../../utils/api';
import { invalidateHealthAndGym } from '../../../utils/queryClient';
import { formatLocalDateOnly } from '../../../utils/timezone';
import { getFoodId, parseSafeInt, scaledMacros, sumMealTotals } from '../../../utils/nutritionMath';
import { FoodPickerBottomSheet, NutritionSheetMode } from '../../../components/nutrition/FoodPickerBottomSheet';

const C = {
  bg: '#111113',
  card: '#17171A',
  border: '#23242A',
  text: '#F5E6C8',
  subtext: '#A1A1AA',
  muted: '#71717A',
  primary: '#D98B2B',
  primaryBg: 'rgba(217,139,43,0.12)',
};

interface DayIntake { calories: number; protein: number; carbs: number; fats: number; }

export default function NutritionDashboard({ embedded = false }: { embedded?: boolean } = {}) {
  const router = useRouter();
  const toast = useToast();

  const [intake, setIntake] = useState<DayIntake>({ calories: 0, protein: 0, carbs: 0, fats: 0 });
  const [library, setLibrary] = useState<any[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);

  const [sheetMode, setSheetMode] = useState<NutritionSheetMode>(null);
  const [selectedFood, setSelectedFood] = useState<any | null>(null);
  const [logAmount, setLogAmount] = useState('100');
  const [logQuantity, setLogQuantity] = useState(1);
  const [isLogging, setIsLogging] = useState(false);

  // ── Fetch all three resources in parallel ────────────────────────────────
  const fetchAll = useCallback(async () => {
    const today = formatLocalDateOnly();
    const [logRes, libRes, tplRes] = await Promise.allSettled([
      fetchWithAuth(`/nutrition/log?date=${today}`),
      fetchWithAuth('/nutrition/library'),
      fetchWithAuth('/nutrition/templates'),
    ]);

    if (logRes.status === 'fulfilled' && logRes.value.ok) {
      const d = await logRes.value.json();
      const t = d.log?.dailyTotals || { calories: 0, protein: 0, carbs: 0, fats: 0 };
      setIntake(t);
    }
    if (libRes.status === 'fulfilled' && libRes.value.ok) {
      const d = await libRes.value.json();
      setLibrary(d.foods || []);
    }
    if (tplRes.status === 'fulfilled' && tplRes.value.ok) {
      const d = await tplRes.value.json();
      setTemplates(d.templates || []);
    }
  }, []);

  // Pre-fetch on first mount
  useEffect(() => {
    queueMicrotask(() => {
      void fetchAll().finally(() => setInitialLoading(false));
    });
  }, [fetchAll]);

  // Re-fetch every time the screen comes into focus
  useFocusCallback(useCallback(() => {
    fetchAll();
  }, [fetchAll]));

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchAll();
    setRefreshing(false);
  }, [fetchAll]);

  // ── Log food item ────────────────────────────────────────────────────────
  const logFoodItem = async (food: any, amount: number, mealType = 'snack', quantity: number = 1) => {
    const today = formatLocalDateOnly();
    const m = scaledMacros(food.macros, food.baseWeight, amount);
    const getRes = await fetchWithAuth(`/nutrition/log?date=${today}`);
    const existing = getRes.ok ? (await getRes.json()).log : null;
    const existingMeals: any[] = (existing?.meals || []).map((ml: any) => ({
      mealType: ml.mealType || 'snack',
      foodItemId: getFoodId(ml.foodItemId),
      amount: ml.amount || 100,
      macros: ml.macros,
    }));
    const newMeals = Array.from({ length: quantity }, () => ({ mealType, foodItemId: getFoodId(food), amount, macros: m }));
    const meals = [...existingMeals, ...newMeals];
    const dailyTotals = sumMealTotals(meals);
    const res = await fetchWithAuth('/nutrition/log', {
      method: 'POST', body: JSON.stringify({ date: today, meals, dailyTotals }),
    });
    if (!res.ok) { const e = await res.json(); throw new Error(e.error || 'Failed to log food'); }
  };

  const confirmLogFood = async () => {
    if (!selectedFood) return;
    const amt = Math.max(1, parseSafeInt(logAmount, selectedFood.baseWeight || 100));
    setIsLogging(true);
    try {
      await logFoodItem(selectedFood, amt, 'snack', logQuantity);
      void invalidateHealthAndGym();
      toast.success('Food Logged!', `${logQuantity}x ${selectedFood.name} (${amt}g) added to today.`);
      setSheetMode(null); setSelectedFood(null); setLogQuantity(1);
      await fetchAll();
    } catch (e: any) { toast.error('Log Failed', e.message); }
    finally { setIsLogging(false); }
  };

  // ── Apply template ────────────────────────────────────────────────────────
  const logWholeTemplate = async (template: any) => {
    setIsLogging(true);
    try {
      const today = formatLocalDateOnly();
      const getRes = await fetchWithAuth(`/nutrition/log?date=${today}`);
      const existing = getRes.ok ? (await getRes.json()).log : null;
      let meals: any[] = (existing?.meals || []).map((ml: any) => ({
        mealType: ml.mealType || 'snack',
        foodItemId: typeof ml.foodItemId === 'object' ? ml.foodItemId._id || ml.foodItemId : ml.foodItemId,
        amount: ml.amount || 100,
        macros: ml.macros,
      }));

      for (const m of template.meals || []) {
        // foodItemId may be a populated object OR a plain ID string
        const food = typeof m.foodItemId === 'object' ? m.foodItemId : null;
        const id   = food?._id || m.foodItemId;
        if (!id) continue;

        // If not populated, look it up in the pre-fetched library
        const resolved = food && food.macros
          ? food
          : library.find(f => String(f._id) === String(id));
        if (!resolved?.macros) continue;

        const scaled = scaledMacros(resolved.macros, resolved.baseWeight, m.customAmount || resolved.baseWeight);
        meals.push({ mealType: m.mealType || 'snack', foodItemId: id, amount: m.customAmount || resolved.baseWeight, macros: scaled });
      }

      const dailyTotals = meals.reduce((acc: any, ml: any) => ({
        calories: acc.calories + (ml.macros?.calories || 0),
        protein: acc.protein + (ml.macros?.protein || 0),
        carbs: acc.carbs + (ml.macros?.carbs || 0),
        fats: acc.fats + (ml.macros?.fats || 0),
      }), { calories: 0, protein: 0, carbs: 0, fats: 0 });

      const res = await fetchWithAuth('/nutrition/log', {
        method: 'POST', body: JSON.stringify({ date: today, meals, dailyTotals }),
      });
      if (!res.ok) { const e = await res.json(); throw new Error(e.error || 'Failed'); }

      void invalidateHealthAndGym();
      toast.success('Template Applied!', `${template.meals?.length || 0} meals from "${template.name}" added.`);
      setSheetMode(null);
      await fetchAll();
    } catch (e: any) { toast.error('Log Failed', e.message); }
    finally { setIsLogging(false); }
  };

  const closeSheet = () => { setSheetMode(null); setSelectedFood(null); };

  // ── UI ────────────────────────────────────────────────────────────────────
  if (initialLoading) {
    return (
      <View style={{ flex: 1, backgroundColor: C.bg, justifyContent: 'center', alignItems: 'center', paddingVertical: 48 }}>
        <ActivityIndicator color={C.primary} size="large" />
        <Text style={{ color: C.muted, marginTop: 12, fontSize: 13, fontWeight: '600' }}>Loading nutrition…</Text>
      </View>
    );
  }

  const content = (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView
        contentContainerStyle={{ padding: 20, paddingTop: embedded ? 6 : 12, paddingBottom: 140 }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={C.primary}
            colors={[C.primary]}
          />
        }
      >
        {/* Header with back button (standalone only) */}
        {!embedded && (
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 24, marginTop: 4 }}>
            <TouchableOpacity
              onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/explore' as any))}
              style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: C.card, borderWidth: 1, borderColor: '#23242A', alignItems: 'center', justifyContent: 'center', marginRight: 12 }}
              activeOpacity={0.7}
            >
              <ArrowLeft color={C.subtext} size={18} />
            </TouchableOpacity>
            <View>
              <Text style={{ fontSize: 22, fontWeight: '700', color: C.text, letterSpacing: -0.4 }}>Nutrition</Text>
              <Text style={{ fontSize: 11, color: C.muted, marginTop: 1 }}>Daily macros &amp; meal logs</Text>
            </View>
          </View>
        )}

        {/* Today's Intake Widget */}
        <TouchableOpacity
          onPress={() => router.push('/(dashboard)/nutrition/daily-log')}
          activeOpacity={0.85}
          style={{ backgroundColor: C.card, borderRadius: 24, borderWidth: 1, borderColor: C.border, padding: 24, marginBottom: 32, overflow: 'hidden' }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 20 }}>
            <Activity color={C.primary} size={14} />
            <Text style={{ fontSize: 10, fontWeight: '800', color: C.subtext, letterSpacing: 2, marginLeft: 8, textTransform: 'uppercase' }}>Today&apos;s Intake</Text>
            <View style={{ flex: 1 }} />
            <ChevronRight color={C.muted} size={16} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', marginBottom: 20 }}>
            <Text style={{ fontSize: 48, fontWeight: '900', color: C.text, letterSpacing: -2 }}>{Math.round(intake.calories || 0)}</Text>
            <Text style={{ fontSize: 12, fontWeight: '800', color: C.primary, marginLeft: 6 }}>KCAL</Text>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: 20, borderTopWidth: 1, borderTopColor: C.border }}>
            {[
              { label: 'Protein', value: Math.round(intake.protein || 0) },
              { label: 'Carbs', value: Math.round(intake.carbs || 0) },
              { label: 'Fats', value: Math.round(intake.fats || 0) },
            ].map(item => (
              <View key={item.label} style={{ alignItems: 'flex-start' }}>
                <Text style={{ fontSize: 20, fontWeight: '900', color: C.text }}>{item.value}g</Text>
                <Text style={{ fontSize: 10, fontWeight: '800', color: C.muted, marginTop: 4, textTransform: 'uppercase', letterSpacing: 1 }}>{item.label}</Text>
              </View>
            ))}
          </View>
        </TouchableOpacity>

        {/* Log Food Section */}
        <Text style={{ fontSize: 10, fontWeight: '800', color: C.muted, letterSpacing: 2, textTransform: 'uppercase', marginBottom: 14, marginLeft: 4 }}>Log Food</Text>

        <TouchableOpacity
          onPress={() => router.push('/(dashboard)/nutrition/scan')}
          activeOpacity={0.8}
          style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#D98B2B', padding: 16, borderRadius: 20, marginBottom: 10 }}
        >
          <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: '#111113', justifyContent: 'center', alignItems: 'center', marginRight: 16 }}>
            <Camera color="#D98B2B" size={20} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 16, fontWeight: '800', color: '#111113', marginBottom: 2 }}>AI Meal Scan</Text>
            <Text style={{ fontSize: 12, color: 'rgba(17,17,19,0.7)', fontWeight: '600' }}>Analyze food macros via camera</Text>
          </View>
          <ChevronRight color="rgba(17,17,19,0.5)" size={18} />
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => setSheetMode('library')}
          activeOpacity={0.8}
          style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: C.card, padding: 16, borderRadius: 20, marginBottom: 10, borderWidth: 1, borderColor: C.border }}
        >
          <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: C.border, justifyContent: 'center', alignItems: 'center', marginRight: 16 }}>
            <BookOpen color={C.subtext} size={18} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 15, fontWeight: '800', color: C.text, marginBottom: 2 }}>From Library</Text>
            <Text style={{ fontSize: 12, color: C.muted, fontWeight: '600' }}>
              {library.length > 0 ? `${library.length} foods saved` : 'Pick a saved food & log it'}
            </Text>
          </View>
          <ChevronRight color={C.border} size={18} />
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => setSheetMode('template')}
          activeOpacity={0.8}
          style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: C.card, padding: 16, borderRadius: 20, marginBottom: 24, borderWidth: 1, borderColor: C.border }}
        >
          <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: C.primaryBg, justifyContent: 'center', alignItems: 'center', marginRight: 16, borderWidth: 1, borderColor: 'rgba(217,139,43,0.28)' }}>
            <Layers color={C.primary} size={18} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 15, fontWeight: '800', color: C.text, marginBottom: 2 }}>Use Day Template</Text>
            <Text style={{ fontSize: 12, color: C.muted, fontWeight: '600' }}>
              {templates.length > 0 ? `${templates.length} template${templates.length > 1 ? 's' : ''} available` : 'Log an entire day in one tap'}
            </Text>
          </View>
          <ChevronRight color={C.border} size={18} />
        </TouchableOpacity>

        <View style={{ height: 1, backgroundColor: C.border, marginBottom: 24 }} />

        <Text style={{ fontSize: 10, fontWeight: '800', color: C.muted, letterSpacing: 2, textTransform: 'uppercase', marginBottom: 14, marginLeft: 4 }}>Manage</Text>
        <TouchableOpacity
          onPress={() => router.push('/(dashboard)/nutrition/library')}
          activeOpacity={0.8}
          style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: C.card, padding: 16, borderRadius: 20, borderWidth: 1, borderColor: C.border, marginBottom: 10 }}
        >
          <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: C.border, justifyContent: 'center', alignItems: 'center', marginRight: 16 }}>
            <BookOpen color={C.subtext} size={18} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 15, fontWeight: '800', color: C.text, marginBottom: 2 }}>Food Library</Text>
            <Text style={{ fontSize: 12, color: C.muted, fontWeight: '600' }}>Custom foods & day templates</Text>
          </View>
          <ChevronRight color={C.border} size={18} />
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => router.push('/(dashboard)/nutrition/history')}
          activeOpacity={0.8}
          style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: C.card, padding: 16, borderRadius: 20, borderWidth: 1, borderColor: C.border }}
        >
          <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: C.border, justifyContent: 'center', alignItems: 'center', marginRight: 16 }}>
            <CalendarDays color={C.subtext} size={18} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 15, fontWeight: '800', color: C.text, marginBottom: 2 }}>History</Text>
            <Text style={{ fontSize: 12, color: C.muted, fontWeight: '600' }}>View past logs and weekly data</Text>
          </View>
          <ChevronRight color={C.border} size={18} />
        </TouchableOpacity>
      </ScrollView>

      {/* ═══════════════ BOTTOM SHEET ═══════════════ */}
      <FoodPickerBottomSheet
        sheetMode={sheetMode}
        selectedFood={selectedFood}
        library={library}
        templates={templates}
        logAmount={logAmount}
        logQuantity={logQuantity}
        isLogging={isLogging}
        confirmLabel="Log to Today"
        onClose={closeSheet}
        onSelectFood={setSelectedFood}
        onChangeAmount={setLogAmount}
        onChangeQuantity={setLogQuantity}
        onConfirmFood={confirmLogFood}
        onSelectTemplate={logWholeTemplate}
      />
    </View>
  );

  return content;
}
