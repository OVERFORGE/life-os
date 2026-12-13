import { Redirect } from 'expo-router';

export default function LegacyChatModalRedirect() {
  return <Redirect href={'/(modals)/aven' as any} />;
}
