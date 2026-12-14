import React from 'react';
import { ScreenContainer } from '../../components/ui/ScreenContainer';
import CalendarScreen from '../(dashboard)/calendar';

export default function DayTabScreen() {
  return (
    <ScreenContainer hasBottomDock>
      <CalendarScreen embedded />
    </ScreenContainer>
  );
}
