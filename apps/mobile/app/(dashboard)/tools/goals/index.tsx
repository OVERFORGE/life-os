// CACHE BUST 
import React, { useState, useCallback } from 'react';
import { View, Text, ScrollView, TouchableOpacity, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useFocusCallback } from '../../../../utils/useFocusQuery';
import { fetchWithAuth } from '../../../../utils/api';
import { invalidateGoals } from '../../../../utils/queryClient';
import { ArrowLeft, Plus } from 'lucide-react-native';

export default function GoalsListScreen() {
  const router = useRouter();
  const [goals, setGoals] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [bootstrapping, setBootstrapping] = useState(false);

  const loadGoals = useCallback(async () => {
    setLoading(true);
    try {
      const [goalsRes, pressureRes] = await Promise.all([
        fetchWithAuth('/goals/list'),
        fetchWithAuth('/insights/goal-adaptations')
      ]);

      let goalsData = [];
      let pressureData = { suggestions: [] };

      if (goalsRes.ok) goalsData = await goalsRes.json();
      if (pressureRes.ok) pressureData = await pressureRes.json();

      const pressureMap = new Map((pressureData?.suggestions || []).map((s: any) => [s.goalId, s]));

      const merged = goalsData.map((g: any) => {
        const suggestion: any = pressureMap.get(g._id);
        const rawScore =
          suggestion?.pressureScore ??
          suggestion?.pressure?.score ??
          g.stats?.pressureScore ??
          g.pressure?.score ??
          null;
        const derivedStatus =
          suggestion?.pressure?.status ||
          (typeof rawScore === 'number' && rawScore >= 0.75
            ? 'overloaded'
            : typeof rawScore === 'number' && rawScore >= 0.55
              ? 'elevated'
              : g.pressure?.status || 'aligned');
        return {
          ...g,
          pressure:
            suggestion || rawScore !== null
              ? {
                  ...(suggestion?.pressure || g.pressure || {}),
                  score: rawScore,
                  pressureScore: rawScore,
                  status: derivedStatus,
                  recommendedAction: suggestion?.recommendedAction,
                  reason: suggestion?.reason,
                }
              : g.pressure || null,
        };
      });

      setGoals(merged);
    } catch (e) {
      console.error("Error loading goals:", e);
    }
    setLoading(false);
  }, []);

  useFocusCallback(useCallback(() => { loadGoals(); }, [loadGoals]));

  async function bootstrap() {
    setBootstrapping(true);
    await fetchWithAuth('/goals/bootstrap', { method: 'POST' });
    void invalidateGoals();
    await loadGoals();
    setBootstrapping(false);
  }

  if (loading) return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#111113', justifyContent: 'center', alignItems: 'center' }} edges={['top']}>
      <ActivityIndicator size="large" color="#D98B2B" />
    </SafeAreaView>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#111113' }} edges={['top']}>
      {/* Header */}
      <View style={{ paddingTop: 12, paddingBottom: 16, paddingHorizontal: 20, borderBottomWidth: 1, borderBottomColor: '#23242A', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <TouchableOpacity
            onPress={() => router.back()}
            style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: '#17171A', borderWidth: 1, borderColor: '#23242A', alignItems: 'center', justifyContent: 'center', marginRight: 14 }}
          >
            <ArrowLeft color="#A1A1AA" size={17} />
          </TouchableOpacity>
          <Text style={{ color: '#F5E6C8', fontWeight: '800', fontSize: 17 }}>Global Goals</Text>
        </View>
        <TouchableOpacity 
          onPress={() => router.push('/(dashboard)/tools/goals/new')}
          style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(217,139,43,0.12)', borderWidth: 1, borderColor: 'rgba(217,139,43,0.3)', alignItems: 'center', justifyContent: 'center' }}
        >
          <Plus size={18} color="#D98B2B" />
        </TouchableOpacity>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingBottom: 100 }}>
        {goals.length === 0 ? (
          <View style={{ backgroundColor: '#17171A', borderWidth: 1, borderColor: '#23242A', borderRadius: 16, padding: 30, alignItems: 'center', marginTop: 40 }}>
            <Text style={{ color: '#A1A1AA', textAlign: 'center', marginBottom: 24, fontSize: 14 }}>
              You don&apos;t have any goals yet.
            </Text>
            <TouchableOpacity 
              onPress={bootstrap} 
              disabled={bootstrapping}
              style={{ backgroundColor: '#D98B2B', paddingHorizontal: 24, paddingVertical: 14, borderRadius: 12 }}
            >
              <Text style={{ color: '#111113', fontWeight: '800' }}>{bootstrapping ? 'Creating...' : 'Create Starter Goals'}</Text>
            </TouchableOpacity>
          </View>
        ) : (
          goals.map(g => {
            const score = g.stats?.currentScore ?? 0;
            const state = g.stats?.state ?? 'unknown';

            return (
              <TouchableOpacity
                key={g._id}
                activeOpacity={0.8}
                onPress={() => router.push(`/(dashboard)/tools/goals/${g._id}`)}
                style={{ backgroundColor: '#17171A', borderWidth: 1, borderColor: '#23242A', borderRadius: 16, padding: 20, marginBottom: 12 }}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
                  <View style={{ flex: 1, marginRight: 16 }}>
                    <Text style={{ color: '#F5E6C8', fontWeight: '700', fontSize: 16, marginBottom: 4 }}>{g.title}</Text>
                    {g.pressure?.status && g.pressure.status !== 'aligned' && (
                      <Text style={{ color: '#D98B2B', fontSize: 11, fontWeight: '600', textTransform: 'capitalize' }}>{g.pressure.status} Load</Text>
                    )}
                  </View>
                  <StateBadge state={state} />
                </View>

                <View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 }}>
                    <Text style={{ color: '#71717A', fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 1 }}>Progress</Text>
                    <Text style={{ color: '#F5E6C8', fontSize: 12, fontWeight: '800' }}>{score}%</Text>
                  </View>
                  <View style={{ height: 6, backgroundColor: '#1E1F24', borderRadius: 3, overflow: 'hidden' }}>
                    <View style={{ height: '100%', backgroundColor: score > 70 ? '#6B8E7B' : '#D98B2B', width: `${score}%`, borderRadius: 3 }} />
                  </View>
                </View>
              </TouchableOpacity>
            );
          })
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function StateBadge({ state }: { state: string }) {
  const map: any = {
    on_track: { bg: 'rgba(107,142,123,0.12)', text: '#6B8E7B', border: 'rgba(107,142,123,0.3)' },
    slow: { bg: 'rgba(217,139,43,0.12)', text: '#D98B2B', border: 'rgba(217,139,43,0.3)' },
    drifting: { bg: 'rgba(224,90,90,0.12)', text: '#E05A5A', border: 'rgba(224,90,90,0.3)' },
    stalled: { bg: 'rgba(161,161,170,0.08)', text: '#A1A1AA', border: 'rgba(161,161,170,0.2)' },
    recovering: { bg: 'rgba(245,230,200,0.08)', text: '#F5E6C8', border: 'rgba(245,230,200,0.2)' },
    unknown: { bg: 'rgba(161,161,170,0.06)', text: '#71717A', border: '#23242A' },
  };

  const style = map[state] || map.unknown;

  return (
    <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 99, borderWidth: 1, backgroundColor: style.bg, borderColor: style.border }}>
      <Text style={{ fontSize: 10, fontWeight: '800', textTransform: 'uppercase', color: style.text }}>{state.replace('_', ' ')}</Text>
    </View>
  );
}
