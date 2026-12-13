import React from 'react';
import { useRouter } from 'expo-router';
import { DailyCheckinForm } from '../../../components/vitals/DailyCheckinForm';
import { formatLocalDateOnly } from '../../../utils/timezone';

export default function DailyLogScreen() {
  const router = useRouter();
  const todayDate = formatLocalDateOnly();

  return (
    <DailyCheckinForm
      title="Daily Check-in"
      logEndpoint="/daily-log/today"
      dateParam={todayDate}
      onBack={() => router.back()}
    />
  );
}
