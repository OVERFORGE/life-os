import React from 'react';
import { View, Text, Dimensions } from 'react-native';
import { LineChart } from 'react-native-chart-kit';
import { darkTheme, palette } from '@life-os/design-system';
import { Log } from './StatCards';

const screenWidth = Dimensions.get('window').width;

export function MoodEnergyChart({ logs }: { logs: Log[] }) {
  const last14 = logs.slice(-14);

  const labels = last14.length > 0 ? last14.map((l) => l.date.slice(5)) : ['--'];
  const moodData = last14.length > 0 ? last14.map((l) => l.mental?.mood ?? 0) : [0];
  const energyData = last14.length > 0 ? last14.map((l) => l.mental?.energy ?? 0) : [0];

  return (
    <View
      style={{
        backgroundColor: darkTheme.colors.background.card,
        borderWidth: 1,
        borderColor: palette.neutral[700],
        borderRadius: 16,
        padding: 16,
        marginBottom: 18,
      }}
    >
      <Text
        style={{
          color: darkTheme.colors.text.primary,
          fontWeight: '700',
          marginBottom: 12,
          marginLeft: 4,
          fontSize: 15,
        }}
      >
        Mood & Energy (14d)
      </Text>

      <LineChart
        data={{
          labels,
          datasets: [
            {
              data: moodData,
              color: (opacity = 1) => `rgba(245, 230, 200, ${opacity})`,
              strokeWidth: 2,
            },
            {
              data: energyData,
              color: (opacity = 1) => `rgba(217, 139, 43, ${opacity})`,
              strokeWidth: 2,
            },
          ],
          legend: ['Mood', 'Energy'],
        }}
        width={Math.max(240, screenWidth - 68)}
        height={210}
        chartConfig={{
          backgroundColor: darkTheme.colors.background.card,
          backgroundGradientFrom: darkTheme.colors.background.card,
          backgroundGradientTo: darkTheme.colors.background.card,
          decimalPlaces: 1,
          color: (opacity = 1) => `rgba(245, 230, 200, ${opacity})`,
          labelColor: (opacity = 1) => `rgba(245, 230, 200, ${opacity * 0.65})`,
          style: { borderRadius: 16 },
          propsForDots: { r: '3.5', strokeWidth: '2' },
        }}
        bezier
        style={{
          marginVertical: 6,
          borderRadius: 16,
          marginLeft: -10,
        }}
      />
    </View>
  );
}
