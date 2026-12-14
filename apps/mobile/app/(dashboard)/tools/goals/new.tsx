// CACHE BUST 
import React, { useState, useEffect } from 'react';
import { View, Text, ScrollView, TextInput, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { fetchWithAuth } from '../../../../utils/api';
import { invalidateGoals } from '../../../../utils/queryClient';
import { ArrowLeft, Plus } from 'lucide-react-native';

export default function NewGoalScreen() {
  const router = useRouter();

  const [title, setTitle] = useState('');
  const [type, setType] = useState('identity');
  const [signals, setSignals] = useState<{ key: string; weight: number }[]>([]);
  
  const [availableSignals, setAvailableSignals] = useState<any[]>([]);
  const [selectedSignalKey, setSelectedSignalKey] = useState('');
  
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    fetchWithAuth('/signals')
      .then(r => r.json())
      .then(d => {
        if (d.signals) {
          setAvailableSignals(d.signals);
          if (d.signals.length > 0) setSelectedSignalKey(d.signals[0].key);
        }
      })
      .catch(e => console.error("Error loading signals:", e));
  }, []);

  const addSignal = () => {
    if (!selectedSignalKey) return;
    if (signals.find(s => s.key === selectedSignalKey)) return;
    
    setSignals([...signals, { key: selectedSignalKey, weight: 5 }]);
  };

  const removeSignal = (key: string) => {
    setSignals(signals.filter(s => s.key !== key));
  };

  const createGoal = async () => {
    if (!title) return;
    setCreating(true);
    try {
      const res = await fetchWithAuth('/goals/create', {
        method: 'POST',
        body: JSON.stringify({ title, type, signals })
      });
      const data = await res.json();
      void invalidateGoals();
      if (data.id) {
        router.replace(`/(dashboard)/tools/goals/${data.id}`);
      } else {
        router.back();
      }
    } catch (e) {
      console.error(e);
      setCreating(false);
    }
  };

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
        <Text style={{ color: '#F5E6C8', fontWeight: '800', fontSize: 16 }}>New Goal</Text>
        <View style={{ width: 38, height: 38 }} />
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, paddingBottom: 100 }}>
        {/* Title */}
        <View style={{ marginBottom: 24 }}>
          {sectionLabel('Goal Title')}
          <TextInput
            style={{ backgroundColor: '#17171A', borderWidth: 1, borderColor: '#23242A', color: '#F5E6C8', padding: 16, borderRadius: 14, fontSize: 15 }}
            placeholder="e.g. Master React Native"
            placeholderTextColor="#71717A"
            value={title}
            onChangeText={setTitle}
          />
        </View>

        {/* Type */}
        <View style={{ marginBottom: 30 }}>
          {sectionLabel('Goal Type')}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {['identity', 'performance', 'maintenance', 'recovery'].map(t => {
              const isSelected = type === t;
              return (
                <TouchableOpacity
                  key={t}
                  onPress={() => setType(t)}
                  style={{
                    paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10,
                    borderWidth: 1,
                    borderColor: isSelected ? 'rgba(217,139,43,0.45)' : '#23242A',
                    backgroundColor: isSelected ? 'rgba(217,139,43,0.12)' : '#17171A',
                  }}
                >
                  <Text style={{ textTransform: 'capitalize', fontWeight: isSelected ? '800' : '600', color: isSelected ? '#D98B2B' : '#A1A1AA' }}>{t}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* Signals */}
        <View style={{ marginBottom: 30 }}>
          <Text style={{ color: '#F5E6C8', fontWeight: '800', fontSize: 17, marginBottom: 16 }}>Tracked Signals</Text>
          
          {/* Add Signal Form */}
          <View style={{ backgroundColor: '#17171A', borderWidth: 1, borderColor: '#23242A', borderRadius: 14, padding: 16, marginBottom: 16 }}>
            {sectionLabel('Select Signal')}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 16 }}>
              {availableSignals.map(s => {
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
            <TouchableOpacity onPress={addSignal} style={{ backgroundColor: '#1E1F24', borderWidth: 1, borderColor: '#23242A', padding: 14, borderRadius: 10, alignItems: 'center', flexDirection: 'row', justifyContent: 'center', gap: 6 }}>
              <Plus size={16} color="#F5E6C8" />
              <Text style={{ color: '#F5E6C8', fontWeight: '700' }}>Add Signal</Text>
            </TouchableOpacity>
          </View>

          {/* List of Added Signals */}
          {signals.map((s, idx) => (
            <View key={s.key} style={{ backgroundColor: '#17171A', borderWidth: 1, borderColor: '#23242A', borderRadius: 14, padding: 16, marginBottom: 12, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View>
                <Text style={{ color: '#F5E6C8', fontWeight: '700', fontSize: 14, marginBottom: 2 }}>{availableSignals.find(a => a.key === s.key)?.label || s.key}</Text>
                <Text style={{ color: '#71717A', fontSize: 11 }}>{s.key}</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={{ color: '#71717A', fontSize: 11, fontWeight: '700', textTransform: 'uppercase' }}>Weight</Text>
                  <TextInput
                    style={{ backgroundColor: '#1E1F24', borderWidth: 1, borderColor: '#23242A', color: '#F5E6C8', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 6, textAlign: 'center', minWidth: 40 }}
                    keyboardType="numeric"
                    value={String(s.weight)}
                    onChangeText={(v) => {
                      const next = [...signals];
                      next[idx].weight = Number(v);
                      setSignals(next);
                    }}
                  />
                </View>
                <TouchableOpacity onPress={() => removeSignal(s.key)}>
                  <Text style={{ color: '#E05A5A', fontSize: 12, fontWeight: '700' }}>Remove</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))}
        </View>

        <TouchableOpacity 
          onPress={createGoal} 
          disabled={creating || !title} 
          style={{ paddingVertical: 18, borderRadius: 16, alignItems: 'center', marginBottom: 20, backgroundColor: creating || !title ? '#23242A' : '#D98B2B' }}
        >
          <Text style={{ color: creating || !title ? '#71717A' : '#111113', fontWeight: '800', fontSize: 16 }}>{creating ? 'Creating...' : 'Create Goal'}</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}
