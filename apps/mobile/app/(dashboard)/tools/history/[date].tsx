import React from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { DailyCheckinForm } from '../../../../components/vitals/DailyCheckinForm';
import { formatLocalDateOnly } from '../../../../utils/timezone';

export default function HistoryDayScreen() {
  const router = useRouter();
  const { date } = useLocalSearchParams<{ date?: string }>();
  const targetDate = typeof date === 'string' && date.trim() ? date.trim() : formatLocalDateOnly();

  return (
    <DailyCheckinForm
      title={`Check-in · ${targetDate}`}
      logEndpoint={`/daily-log/by-date?date=${encodeURIComponent(targetDate)}`}
      dateParam={targetDate}
      onBack={() => router.back()}
    />
  );
}
