// CACHE BUST 
import { useEffect, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { ArrowLeft, CheckCircle2, Calendar, Clock } from 'lucide-react-native';
import { fetchWithAuth } from '../../../../utils/api';

export default function TaskHistoryScreen() {
  const router = useRouter();
  const [tasks, setTasks] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const loadHistory = async () => {
      try {
        const res = await fetchWithAuth('/tasks/list');
        if (res.ok) {
          const data = await res.json();
          // Merge completed + all lists, deduplicate by _id, sort by most recent
          const raw = [
            ...(data.completed || []),
            ...(data.all || []),
            ...(data.today || []),
            ...(data.overdue || []),
            ...(data.upcoming || []),
          ].filter((t: any) => t.status === 'completed');
          const seen = new Set<string>();
          const all = raw.filter((t: any) => {
            const key = String(t._id || t.id || '');
            if (key) {
              if (seen.has(key)) return false;
              seen.add(key);
            }
            return true;
          });
          all.sort((a: any, b: any) => {
            const da = a.completedAt || a.updatedAt || a.dueDate || '';
            const db = b.completedAt || b.updatedAt || b.dueDate || '';
            return db.localeCompare(da);
          });
          setTasks(all);
        }
      } catch (e) {
        console.error(e);
      } finally {
        setLoading(false);
      }
    };
    loadHistory();
  }, []);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#111113' }} edges={['top']}>
      {/* Header */}
      <View style={{ paddingTop: 12, paddingBottom: 16, paddingHorizontal: 20, borderBottomWidth: 1, borderBottomColor: '#23242A', flexDirection: 'row', alignItems: 'center' }}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: '#17171A', borderWidth: 1, borderColor: '#23242A', alignItems: 'center', justifyContent: 'center', marginRight: 14 }}
        >
          <ArrowLeft color="#A1A1AA" size={17} />
        </TouchableOpacity>
        <View>
          <Text style={{ color: '#F5E6C8', fontWeight: '700', fontSize: 16 }}>Task History</Text>
          <Text style={{ color: '#71717A', fontSize: 11, marginTop: 2 }}>{tasks.length} completed tasks</Text>
        </View>
      </View>

      {loading ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color="#D98B2B" size="large" />
        </View>
      ) : tasks.length === 0 ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 40 }}>
          <CheckCircle2 size={40} color="#23242A" />
          <Text style={{ color: '#71717A', fontSize: 14, marginTop: 14, textAlign: 'center' }}>
            No completed tasks yet.{'\n'}Start completing tasks to build history.
          </Text>
        </View>
      ) : (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingBottom: 60 }}>
          {tasks.map((task: any, idx: number) => (
            <View
              key={task._id || idx}
              style={{
                backgroundColor: '#17171A',
                borderRadius: 12,
                marginBottom: 8,
                borderWidth: 1,
                borderColor: '#23242A',
                flexDirection: 'row',
                alignItems: 'center',
                padding: 14,
              }}
            >
              <CheckCircle2 size={20} color="#6B8E7B" style={{ marginRight: 12 }} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: '#A1A1AA', fontSize: 14, fontWeight: '500', textDecorationLine: 'line-through' }} numberOfLines={1}>
                  {task.title}
                </Text>
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
                  {task.dueDate && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                      <Calendar size={10} color="#71717A" />
                      <Text style={{ color: '#71717A', fontSize: 11 }}>{task.dueDate}</Text>
                    </View>
                  )}
                  {task.dueTime && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                      <Clock size={10} color="#71717A" />
                      <Text style={{ color: '#71717A', fontSize: 11 }}>{task.dueTime}</Text>
                    </View>
                  )}
                  <View style={{ paddingHorizontal: 6, paddingVertical: 1, borderRadius: 99, backgroundColor: 'rgba(217,139,43,0.12)', borderWidth: 1, borderColor: 'rgba(217,139,43,0.25)' }}>
                    <Text style={{ color: '#D98B2B', fontSize: 10, fontWeight: '700', textTransform: 'capitalize' }}>{task.priority || 'medium'}</Text>
                  </View>
                </View>
              </View>
            </View>
          ))}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
