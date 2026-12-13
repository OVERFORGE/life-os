import React from 'react';
import { View } from 'react-native';
import { GlobalHeader } from '../../components/navigation/GlobalHeader';
import { ScreenContainer } from '../../components/ui/ScreenContainer';
import CalendarScreen from '../(dashboard)/calendar';

export default function DayTabScreen() {
  return (
    <ScreenContainer hasBottomDock>
      <GlobalHeader title="Day" />
      <View style={{ flex: 1 }}>
        <CalendarScreen embedded />
      </View>
    </ScreenContainer>
  );
}
