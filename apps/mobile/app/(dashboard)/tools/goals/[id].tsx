import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, ActivityIndicator, TextInput, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { fetchWithAuth } from '../../../../utils/api';
import { invalidateGoals } from '../../../../utils/queryClient';
import { ArrowLeft, Trash2, Plus, Zap, AlertTriangle } from 'lucide-react-native';

export default function GoalDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams();

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const [isEditing, setIsEditing] = useState(false);
  const [draftSignals, setDraftSignals] = useState<{ key: string; weight: number }[]>([]);
  const [saving, setSaving] = useState(false);

  const [availableSignals, setAvailableSignals] = useState<any[]>([]);
  const [selectedSignalKey, setSelectedSignalKey] = useState('');

  useEffect(() => { loadAll(); }, [id]);

  async function loadAll() {
    setLoading(true);
    try {
      const [goalRes, sigRes] = await Promise.all([
        fetchWithAuth(`/goals/${id}`),
        fetchWithAuth('/signals'),
      ]);

      if (goalRes.ok) {
        const d = await goalRes.json();
        setData(d);
        if (d?.goal?.signals) setDraftSignals(d.goal.signals);
      }

      if (sigRes.ok) {
        const sigData = await sigRes.json();
        const sigs = sigData.signals || [];
        setAvailableSignals(sigs);
        if (sigs.length > 0) setSelectedSignalKey(sigs[0].key);
      }
    } catch (e) { console.error(e); }
    setLoading(false);
  }

  const addSignal = () => {
    if (!selectedSignalKey) return;
    if (draftSignals.find(s => s.key === selectedSignalKey)) return;
    setDraftSignals([...draftSignals, { key: selectedSignalKey, weight: 5 }]);
  };

  const saveChanges = async () => {
    setSaving(true);
    try {
      const res = await fetchWithAuth(`/goals/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ signals: draftSignals, rules: data.goal.rules })
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        Alert.alert('Update Failed', json?.error || 'Could not update goal settings.');
        return;
      }
      setIsEditing(false);
      void invalidateGoals();
      await loadAll();
    } catch (e) {
      console.error(e);
      Alert.alert('Network Error', 'Failed to save goal changes.');
    } finally {
      setSaving(false);
    }
  };

  const deleteGoal = async () => {
    Alert.alert(
      "Delete Goal",
      "Are you sure you want to delete this goal?",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: async () => {
            try {
              const res = await fetchWithAuth(`/goals/${id}`, { method: 'DELETE' });
              const json = await res.json().catch(() => null);
              if (!res.ok) {
                Alert.alert('Delete Failed', json?.error || 'Could not delete goal.');
                return;
              }
              void invalidateGoals();
              router.back();
            } catch (e) {
              console.error(e);
              Alert.alert('Network Error', 'Failed to delete goal.');
            }
          }
        }
      ]
    );
  };

  if (loading) return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#111113', justifyContent: 'center', alignItems: 'center' }} edges={['top']}>
      <ActivityIndicator size="large" color="#D98B2B" />
    </SafeAreaView>
  );

  if (!data || data.error) return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#111113', justifyContent: 'center', alignItems: 'center' }} edges={['top']}>
      <Text style={{ color: '#E05A5A' }}>Goal not found.</Text>
      <TouchableOpacity onPress={() => router.back()} style={{ marginTop: 16, backgroundColor: '#17171A', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8, borderWidth: 1, borderColor: '#23242A' }}>
        <Text style={{ color: '#F5E6C8' }}>Go Back</Text>
      </TouchableOpacity>
    </SafeAreaView>
  );

  const { goal, stats, explanation, pressure } = data;

  const getLabel = (key: string) => {
    const sig = availableSignals.find(s => s.key === key);
    return sig?.label || key;
  };

  const unaddedSignals = availableSignals.filter(s => !draftSignals.find(d => d.key === s.key));

  const sectionLabel = (text: string) => (
    <Text style={{ color: '#71717A', fontWeight: '700', fontSize: 10, letterSpacing: 1.5, textTransform: 'uppercase', marginBottom: 12 }}>{text}</Text>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#111113' }} edges={['top']}>
      {/* Header */}
      <View style={{ paddingTop: 12, paddingBottom: 16, paddingHorizontal: 20, borderBottomWidth: 1, borderBottomColor: '#23242A', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: '#17171A', borderWidth: 1, borderColor: '#23242A', alignItems: 'center', justifyContent: 'center' }}
        >
          <ArrowLeft color="#A1A1AA" size={17} />
        </TouchableOpacity>
        <Text style={{ color: '#F5E6C8', fontWeight: '800', fontSize: 16, flex: 1, marginLeft: 16 }} numberOfLines={1}>{goal.title}</Text>

        {!isEditing ? (
          <TouchableOpacity onPress={() => setIsEditing(true)} style={{ backgroundColor: '#17171A', borderWidth: 1, borderColor: '#23242A', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10 }}>
            <Text style={{ color: '#F5E6C8', fontWeight: '700', fontSize: 12 }}>Edit</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity onPress={() => { setIsEditing(false); setDraftSignals(goal.signals || []); }} style={{ backgroundColor: '#17171A', borderWidth: 1, borderColor: '#23242A', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10 }}>
            <Text style={{ color: '#A1A1AA', fontWeight: '700', fontSize: 12 }}>Cancel</Text>
          </TouchableOpacity>
        )}
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingBottom: 120 }}>

        {/* Stats */}
        <View style={{ backgroundColor: '#17171A', borderWidth: 1, borderColor: '#23242A', borderRadius: 16, padding: 20, marginBottom: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <View>
            <Text style={{ color: '#71717A', fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 4 }}>Current Score</Text>
            <Text style={{ color: '#F5E6C8', fontWeight: '800', fontSize: 32 }}>{stats?.currentScore ?? 0}%</Text>
          </View>
          <StateBadge state={stats?.state || 'unknown'} />
          {isEditing && (
            <TouchableOpacity onPress={deleteGoal} style={{ marginLeft: 16, padding: 12, backgroundColor: 'rgba(224,90,90,0.1)', borderRadius: 10, borderWidth: 1, borderColor: 'rgba(224,90,90,0.3)' }}>
              <Trash2 size={20} color="#E05A5A" />
            </TouchableOpacity>
          )}
        </View>

        {/* Pressure Info */}
        {pressure && pressure.status !== 'aligned' && (
          <View style={{ backgroundColor: 'rgba(224,90,90,0.08)', borderWidth: 1, borderColor: 'rgba(224,90,90,0.25)', borderRadius: 16, padding: 20, marginBottom: 16 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <AlertTriangle size={16} color="#E05A5A" />
              <Text style={{ color: '#E05A5A', fontWeight: '800', textTransform: 'uppercase', letterSpacing: 1, fontSize: 11 }}>{pressure.status} Load</Text>
            </View>
            {pressure.reasons?.map((r: string, i: number) => (
              <View key={i} style={{ flexDirection: 'row', alignItems: 'flex-start', marginBottom: 4 }}>
                <Text style={{ color: '#E05A5A', marginRight: 8 }}>•</Text>
                <Text style={{ color: '#A1A1AA', fontSize: 13, lineHeight: 20, flex: 1 }}>{r}</Text>
              </View>
            ))}
          </View>
        )}

        {/* Explanation Summary */}
        {!isEditing && explanation?.summary && (
          <View style={{ backgroundColor: '#17171A', borderWidth: 1, borderColor: '#23242A', borderRadius: 16, padding: 20, marginBottom: 16 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <Zap size={14} color="#D98B2B" />
              {sectionLabel('Aven Analysis')}
            </View>
            <Text style={{ color: '#A1A1AA', fontSize: 14, lineHeight: 22 }}>{explanation.summary}</Text>
          </View>
        )}

        {/* Signals Section */}
        <View style={{ marginBottom: 16 }}>
          <Text style={{ color: '#F5E6C8', fontWeight: '800', fontSize: 17, marginBottom: 16 }}>Tracked Signals</Text>

          {draftSignals.length === 0 && (
            <Text style={{ color: '#71717A', fontSize: 13, marginBottom: 16 }}>
              No signals tracked yet. {isEditing ? 'Add some below.' : 'Tap Edit to add signals.'}
            </Text>
          )}

          {draftSignals.map((s, idx) => (
            <View key={s.key} style={{ backgroundColor: '#17171A', borderWidth: 1, borderColor: '#23242A', borderRadius: 14, padding: 16, marginBottom: 12 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: !isEditing && explanation?.signals ? 12 : 0 }}>
                <View>
                  <Text style={{ color: '#F5E6C8', fontWeight: '700', fontSize: 14, marginBottom: 2 }}>{getLabel(s.key)}</Text>
                  <Text style={{ color: '#71717A', fontSize: 11 }}>{s.key}</Text>
                </View>
                {isEditing ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Text style={{ color: '#71717A', fontSize: 11, fontWeight: '700', textTransform: 'uppercase' }}>Wt</Text>
                      <TextInput
                        style={{ backgroundColor: '#1E1F24', borderWidth: 1, borderColor: '#23242A', color: '#F5E6C8', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6, textAlign: 'center', minWidth: 36 }}
                        keyboardType="numeric"
                        value={String(s.weight)}
                        onChangeText={(v) => {
                          const next = [...draftSignals];
                          next[idx].weight = Number(v) || 0;
                          setDraftSignals(next);
                        }}
                      />
                    </View>
                    <TouchableOpacity onPress={() => setDraftSignals(draftSignals.filter((_, i) => i !== idx))}>
                      <Text style={{ color: '#E05A5A', fontSize: 12, fontWeight: '700' }}>Remove</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <Text style={{ color: '#A1A1AA', fontSize: 12, fontWeight: '600' }}>Weight: {s.weight}</Text>
                )}
              </View>

              {/* Sparkline for historical signal hits */}
              {!isEditing && explanation?.signals && (() => {
                const vals = explanation.signals.find((x: any) => x.key === s.key)?.values;
                if (!vals?.length) return null;
                return (
                  <View style={{ flexDirection: 'row', gap: 4 }}>
                    {vals.map((v: number, i: number) => (
                      <View key={i} style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: v ? '#D98B2B' : '#1E1F24', opacity: v ? 0.9 : 0.4 }} />
                    ))}
                  </View>
                );
              })()}
            </View>
          ))}

          {/* Signal Picker (edit mode only) */}
          {isEditing && (
            <View style={{ backgroundColor: '#17171A', borderWidth: 1, borderColor: '#23242A', borderRadius: 14, padding: 16, marginTop: 8 }}>
              {sectionLabel('Add Signal')}
              {unaddedSignals.length === 0 ? (
                <Text style={{ color: '#71717A', fontSize: 12 }}>All available signals are already added.</Text>
              ) : (
                <>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 16 }}>
                    {unaddedSignals.map(s => {
                      const isSelected = selectedSignalKey === s.key;
                      return (
                        <TouchableOpacity
                          key={s.key}
                          onPress={() => setSelectedSignalKey(s.key)}
                          style={{
                            marginRight: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, borderWidth: 1,
                            borderColor: isSelected ? 'rgba(217,139,43,0.45)' : '#23242A',
                            backgroundColor: isSelected ? 'rgba(217,139,43,0.12)' : '#1E1F24'
                          }}
                        >
                          <Text style={{ color: isSelected ? '#D98B2B' : '#A1A1AA', fontSize: 13, fontWeight: isSelected ? '700' : '500' }}>{s.label || s.key}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                  <TouchableOpacity
                    onPress={addSignal}
                    style={{ backgroundColor: '#1E1F24', borderWidth: 1, borderColor: '#23242A', padding: 14, borderRadius: 10, alignItems: 'center', flexDirection: 'row', justifyContent: 'center', gap: 6 }}
                  >
                    <Plus size={16} color="#F5E6C8" />
                    <Text style={{ color: '#F5E6C8', fontWeight: '700' }}>Add Signal</Text>
                  </TouchableOpacity>
                </>
              )}
            </View>
          )}
        </View>

        {isEditing && (
          <TouchableOpacity onPress={saveChanges} disabled={saving} style={{ backgroundColor: '#D98B2B', paddingVertical: 18, borderRadius: 16, alignItems: 'center', marginTop: 10, marginBottom: 20 }}>
            <Text style={{ color: '#111113', fontWeight: '800', fontSize: 16 }}>{saving ? 'Saving...' : 'Save Changes'}</Text>
          </TouchableOpacity>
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
