/// <reference types="jest" />
import React from 'react';
import { Text } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { SplitLuminousDock } from '../components/navigation/SplitLuminousDock';
import { GlobalHeader, computeUserInitials } from '../components/navigation/GlobalHeader';
import { FormModal } from '../components/ui/FormModal';
import { resolveBootDeepLink } from '../app/index';
import ExploreScreen from '../app/(tabs)/explore';
import SettingsStudioScreen from '../app/(stack)/settings/index';
import { apiClient } from '../utils/apiClient';
import * as expoRouter from 'expo-router';

const TEST_INITIAL_METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
};

function TestWrapper({ children }: { children: React.ReactNode }) {
  const client = React.useMemo(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false, gcTime: 0 } },
      }),
    []
  );
  return (
    <SafeAreaProvider initialMetrics={TEST_INITIAL_METRICS}>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </SafeAreaProvider>
  );
}

describe('Phase 3 Navigation Shell & Settings Studio', () => {
  test('MOB-NAV-001: SplitLuminousDock renders exactly 3 spatial tabs + detached Aven medallion with tap/longPress', async () => {
    const router = expoRouter.useRouter();
    (router.push as jest.Mock).mockClear();
    const emitSpy = jest.fn(() => ({ defaultPrevented: false }));
    const navigateSpy = jest.fn();

    const mockProps: any = {
      state: {
        index: 0,
        routes: [
          { key: 'cockpit-1', name: 'cockpit' },
          { key: 'day-1', name: 'day' },
          { key: 'explore-1', name: 'explore' },
        ],
      },
      descriptors: {
        'cockpit-1': { options: { title: 'Cockpit' } },
        'day-1': { options: { title: 'Day' } },
        'explore-1': { options: { title: 'Explore' } },
      },
      navigation: {
        emit: emitSpy,
        navigate: navigateSpy,
      },
    };

    const dock = await render(
      <TestWrapper>
        <SplitLuminousDock {...mockProps} />
      </TestWrapper>
    );
    expect(dock.getByText('Cockpit')).toBeTruthy();
    expect(dock.queryByText('Hub')).toBeNull();
    expect(dock.queryByText('Spaces')).toBeNull();

    await fireEvent.press(dock.getByLabelText('Day'));
    expect(navigateSpy).toHaveBeenCalledWith('day');

    const avenBtn = dock.getByLabelText('Aven');
    await fireEvent.press(avenBtn);
    expect(router.push).toHaveBeenCalledWith('/(modals)/aven');

    await fireEvent(avenBtn, 'longPress');
    expect(router.push).toHaveBeenCalledWith('/(modals)/aven-voice');
  });

  test('MOB-UI-005 & GlobalHeader: Dynamic initials and FormModal Android back handler', async () => {
    expect(computeUserInitials('Ankur Joshi', 'ankur@example.com')).toBe('AJ');
    expect(computeUserInitials('', 'priya@example.com')).toBe('PR');
    expect(computeUserInitials('', '')).toBe('ME');

    const header = await render(
      <TestWrapper>
        <GlobalHeader hasUnreadActivity userName="Ankur Joshi" userEmail="ankur@example.com" />
      </TestWrapper>
    );
    expect(header.getByText('AJ')).toBeTruthy();
    expect(header.getByLabelText('Activity inbox')).toBeTruthy();
    expect(header.getByLabelText('Open settings')).toBeTruthy();

    const onClose = jest.fn();
    const modal = await render(
      <FormModal visible title="New Zone" onClose={onClose}>
        <Text>Modal Body</Text>
      </FormModal>
    );
    await fireEvent.press(modal.getByLabelText('Close New Zone'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('MOB-NAV-001: resolveBootDeepLink preserves mode=text vs mode=voice and defaults to /(tabs)/cockpit', () => {
    expect(resolveBootDeepLink(null)).toBe('/(tabs)/cockpit');
    expect(resolveBootDeepLink('mobile://aven-transient?mode=text')).toBe('/aven-transient?mode=text');
    expect(resolveBootDeepLink('mobile://aven-transient?mode=voice')).toBe('/aven-transient?mode=voice');
    expect(resolveBootDeepLink('mobile://chat-modal')).toBe('/(modals)/aven');
    expect(resolveBootDeepLink('mobile://checkin')).toBe('/(stack)/checkin');
  });

  test('Explore & Settings Studio render conceptual groupings with dynamic user identity', async () => {
    const getSpy = jest.spyOn(apiClient, 'get').mockResolvedValue({
      name: 'Rohan Sharma',
      email: 'rohan@lifeos.app',
      preferences: {
        windingDownTime: '23:30',
        checkinCadenceHours: 2,
        savedLocations: [{ name: 'Home' }],
      },
    } as any);

    const explore = await render(
      <TestWrapper>
        <ExploreScreen />
      </TestWrapper>
    );
    expect(explore.getByText('Health & Wellbeing')).toBeTruthy();
    expect(explore.getByText('Gym Protocol')).toBeTruthy();
    expect(explore.getByText('Nutrition Hub')).toBeTruthy();
    expect(explore.getByText('Long-Term Direction')).toBeTruthy();

    const studio = await render(
      <TestWrapper>
        <SettingsStudioScreen />
      </TestWrapper>
    );
    await waitFor(() => {
      expect(studio.getByText('Rohan Sharma')).toBeTruthy();
      expect(studio.getByText('Wind-down 23:30 · Check-ins every 2h')).toBeTruthy();
      expect(studio.getByText('1 saved zones')).toBeTruthy();
      expect(studio.getByText('Notifications & Ambient')).toBeTruthy();
    });

    getSpy.mockRestore();
  });
});
