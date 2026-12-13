import React from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { darkTheme, palette } from '@life-os/design-system';
import { BookOpen, Check, ChevronRight, Layers, Minus, Plus, X } from 'lucide-react-native';
import {
  getFoodId,
  parseSafeInt,
  sanitizeGramInput,
  scaledMacros,
  stepGrams,
} from '../../utils/nutritionMath';

export type NutritionSheetMode = null | 'library' | 'template';

interface FoodPickerBottomSheetProps {
  sheetMode: NutritionSheetMode;
  selectedFood: any | null;
  library: any[];
  templates: any[];
  logAmount: string;
  logQuantity: number;
  isLogging: boolean;
  confirmLabel: string;
  onClose: () => void;
  onSelectFood: (food: any | null) => void;
  onChangeAmount: (next: string) => void;
  onChangeQuantity: React.Dispatch<React.SetStateAction<number>>;
  onConfirmFood: () => void;
  onSelectTemplate: (template: any) => void;
}

export function FoodPickerBottomSheet({
  sheetMode,
  selectedFood,
  library,
  templates,
  logAmount,
  logQuantity,
  isLogging,
  confirmLabel,
  onClose,
  onSelectFood,
  onChangeAmount,
  onChangeQuantity,
  onConfirmFood,
  onSelectTemplate,
}: FoodPickerBottomSheetProps) {
  const safeAmount = Math.max(1, parseSafeInt(logAmount, selectedFood?.baseWeight || 100));
  const scaled = selectedFood
    ? scaledMacros(selectedFood.macros, selectedFood.baseWeight, safeAmount)
    : { calories: 0, protein: 0, carbs: 0, fats: 0 };
  const totalMacros = {
    calories: scaled.calories * logQuantity,
    protein: Math.round(scaled.protein * logQuantity * 10) / 10,
    carbs: Math.round(scaled.carbs * logQuantity * 10) / 10,
    fats: Math.round(scaled.fats * logQuantity * 10) / 10,
  };

  return (
    <Modal visible={sheetMode !== null} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.headerTitle}>
              {sheetMode === 'library' ? 'Log from Library' : 'Use Day Template'}
            </Text>
            <TouchableOpacity
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close picker"
              style={styles.closeBtn}
            >
              <X color={darkTheme.colors.text.secondary} size={16} />
            </TouchableOpacity>
          </View>

          {sheetMode === 'library' && !selectedFood && (
            <ScrollView contentContainerStyle={styles.listScroll}>
              {library.length === 0 ? (
                <View style={styles.emptyBox}>
                  <BookOpen color={darkTheme.colors.text.muted} size={36} />
                  <Text style={styles.emptyText}>
                    Your library is empty. Scan a meal first to add foods.
                  </Text>
                </View>
              ) : (
                library.map((food) => {
                  const id = getFoodId(food);
                  return (
                    <TouchableOpacity
                      key={id}
                      onPress={() => {
                        onSelectFood(food);
                        onChangeAmount(String(food.baseWeight || 100));
                        onChangeQuantity(1);
                      }}
                      style={styles.foodRow}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.foodTitle}>{food.name}</Text>
                        <Text style={styles.foodMeta}>
                          {food.macros?.calories} kcal · {food.macros?.protein}g P · base {food.baseWeight}g
                        </Text>
                      </View>
                      <ChevronRight color={darkTheme.colors.text.muted} size={16} />
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>
          )}

          {sheetMode === 'library' && selectedFood && (
            <View style={styles.detailWrap}>
              <TouchableOpacity onPress={() => onSelectFood(null)} style={styles.backLink}>
                <Text style={styles.backLinkText}>Back to list</Text>
              </TouchableOpacity>
              <Text style={styles.foodDetailTitle}>{selectedFood.name}</Text>
              <Text style={styles.foodDetailSub}>Adjust portion & servings</Text>

              <View style={styles.macroBox}>
                {[
                  { v: totalMacros.calories, l: 'KCAL', unit: '' },
                  { v: totalMacros.protein, l: 'PROTEIN', unit: 'g' },
                  { v: totalMacros.carbs, l: 'CARBS', unit: 'g' },
                  { v: totalMacros.fats, l: 'FATS', unit: 'g' },
                ].map((item) => (
                  <View key={item.l} style={styles.macroCell}>
                    <Text style={styles.macroVal}>
                      {Math.round(item.v || 0)}
                      {item.unit}
                    </Text>
                    <Text style={styles.macroLbl}>{item.l}</Text>
                  </View>
                ))}
              </View>

              <View style={styles.controlsRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.ctrlLbl}>Grams</Text>
                  <View style={styles.stepperRow}>
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel="Decrease grams"
                      onPress={() => onChangeAmount(stepGrams(logAmount, -10))}
                      style={styles.stepBtn}
                    >
                      <Minus color={darkTheme.colors.text.secondary} size={16} />
                    </TouchableOpacity>
                    <View style={styles.inputWrap}>
                      <TextInput
                        accessibilityLabel="Grams amount"
                        style={styles.stepInput}
                        keyboardType="numeric"
                        value={logAmount}
                        onChangeText={(txt) => onChangeAmount(sanitizeGramInput(txt))}
                      />
                    </View>
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel="Increase grams"
                      onPress={() => onChangeAmount(stepGrams(logAmount, 10))}
                      style={styles.stepBtn}
                    >
                      <Plus color={darkTheme.colors.text.secondary} size={16} />
                    </TouchableOpacity>
                  </View>
                </View>

                <View style={{ flex: 1 }}>
                  <Text style={styles.ctrlLbl}>Servings</Text>
                  <View style={styles.stepperRow}>
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel="Decrease servings"
                      onPress={() => onChangeQuantity((q) => Math.max(1, q - 1))}
                      style={styles.stepBtn}
                    >
                      <Minus color={darkTheme.colors.text.secondary} size={16} />
                    </TouchableOpacity>
                    <View style={styles.inputWrap}>
                      <Text style={styles.stepInput}>{logQuantity}</Text>
                    </View>
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel="Increase servings"
                      onPress={() => onChangeQuantity((q) => q + 1)}
                      style={styles.stepBtn}
                    >
                      <Plus color={darkTheme.colors.text.secondary} size={16} />
                    </TouchableOpacity>
                  </View>
                </View>
              </View>

              <TouchableOpacity
                onPress={onConfirmFood}
                disabled={isLogging}
                accessibilityRole="button"
                style={[styles.confirmBtn, isLogging && { opacity: 0.6 }]}
              >
                {isLogging ? (
                  <ActivityIndicator color={palette.neutral[950]} />
                ) : (
                  <Text style={styles.confirmBtnText}>{confirmLabel}</Text>
                )}
              </TouchableOpacity>
            </View>
          )}

          {sheetMode === 'template' && (
            <ScrollView contentContainerStyle={styles.listScroll}>
              {templates.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Layers color={darkTheme.colors.text.muted} size={36} />
                  <Text style={styles.emptyText}>No templates saved yet.</Text>
                </View>
              ) : (
                templates.map((t) => {
                  const tplCals = (t.meals || []).reduce((sum: number, m: any) => {
                    const foodId = getFoodId(m.foodItemId);
                    const food =
                      typeof m.foodItemId === 'object'
                        ? m.foodItemId
                        : library.find((f) => getFoodId(f) === foodId);
                    if (!food?.macros || !food?.baseWeight) return sum;
                    const ratio = (m.customAmount || food.baseWeight) / food.baseWeight;
                    return sum + Math.round((food.macros.calories || 0) * ratio);
                  }, 0);

                  return (
                    <TouchableOpacity
                      key={getFoodId(t) || t.name}
                      onPress={() => onSelectTemplate(t)}
                      disabled={isLogging}
                      style={styles.foodRow}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.foodTitle}>{t.name}</Text>
                        <Text style={styles.foodMeta}>
                          {t.meals?.length || 0} meals{tplCals > 0 ? ` · ${tplCals} kcal` : ''}
                        </Text>
                      </View>
                      {isLogging ? (
                        <ActivityIndicator color={darkTheme.colors.brand.primary} size="small" />
                      ) : (
                        <Check color={darkTheme.colors.brand.primary} size={18} />
                      )}
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.78)',
  },
  sheet: {
    backgroundColor: darkTheme.colors.background.card,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingBottom: 34,
    maxHeight: '85%',
    borderTopWidth: 1,
    borderTopColor: palette.neutral[700],
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    paddingVertical: 18,
    borderBottomWidth: 1,
    borderBottomColor: palette.neutral[700],
  },
  headerTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 17,
    fontWeight: '800',
  },
  closeBtn: {
    padding: 8,
    backgroundColor: palette.neutral[800],
    borderRadius: 16,
  },
  listScroll: { padding: 18 },
  emptyBox: { alignItems: 'center', paddingVertical: 40, gap: 12 },
  emptyText: {
    color: darkTheme.colors.text.secondary,
    textAlign: 'center',
    fontSize: 13,
  },
  foodRow: {
    backgroundColor: palette.neutral[800],
    borderRadius: 14,
    padding: 15,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    flexDirection: 'row',
    alignItems: 'center',
  },
  foodTitle: {
    color: darkTheme.colors.text.primary,
    fontWeight: '700',
    fontSize: 15,
    marginBottom: 4,
  },
  foodMeta: {
    color: darkTheme.colors.text.muted,
    fontSize: 12,
  },
  detailWrap: { padding: 20 },
  backLink: { marginBottom: 14 },
  backLinkText: { color: darkTheme.colors.brand.primary, fontSize: 13, fontWeight: '700' },
  foodDetailTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 4,
  },
  foodDetailSub: { color: darkTheme.colors.text.muted, fontSize: 12, marginBottom: 16 },
  macroBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: palette.neutral[800],
    borderRadius: 14,
    padding: 16,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: palette.neutral[700],
  },
  macroCell: { alignItems: 'center' },
  macroVal: { color: darkTheme.colors.text.primary, fontSize: 18, fontWeight: '800' },
  macroLbl: { color: darkTheme.colors.text.muted, fontSize: 9, fontWeight: '700', marginTop: 4 },
  controlsRow: { flexDirection: 'row', gap: 12, marginBottom: 22 },
  ctrlLbl: {
    color: darkTheme.colors.text.muted,
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 8,
    textAlign: 'center',
  },
  stepperRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: palette.neutral[800],
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: palette.neutral[700],
  },
  inputWrap: {
    flex: 1,
    backgroundColor: palette.neutral[800],
    borderRadius: 12,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    paddingVertical: 8,
    alignItems: 'center',
  },
  stepInput: {
    color: darkTheme.colors.text.primary,
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
    padding: 0,
    minWidth: 36,
  },
  confirmBtn: {
    paddingVertical: 15,
    borderRadius: 14,
    alignItems: 'center',
    backgroundColor: darkTheme.colors.brand.primary,
  },
  confirmBtnText: {
    color: palette.neutral[950],
    fontWeight: '800',
    fontSize: 15,
  },
});
