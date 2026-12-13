import { Redirect } from 'expo-router';

export default function CheckinRoute() {
  return <Redirect href={'/(dashboard)/tools/daily-log' as any} />;
}
