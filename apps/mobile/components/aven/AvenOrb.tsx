import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { darkTheme, palette } from '@life-os/design-system';

export type OrbVisualState =
  | 'IDLE'
  | 'CHECKING_PERMISSION'
  | 'PERMISSION_DENIED'
  | 'LISTENING'
  | 'TRANSCRIBING'
  | 'THINKING'
  | 'SPEAKING'
  | 'PAUSED'
  | 'ERROR';

export interface AvenOrbProps {
  state: OrbVisualState;
  volume?: number;
  size?: number;
}

export function AvenOrb({ state, volume = 0, size = 180 }: AvenOrbProps) {
  const pulse = useSharedValue(1);
  const glow = useSharedValue(0.25);
  const breathe = useSharedValue(0);

  useEffect(() => {
    breathe.value = withRepeat(
      withTiming(1, { duration: 2800, easing: Easing.inOut(Easing.ease) }),
      -1,
      true
    );
  }, [breathe]);

  useEffect(() => {
    if (state === 'SPEAKING') {
      pulse.value = withRepeat(
        withSequence(withTiming(1.09, { duration: 360 }), withTiming(0.98, { duration: 360 })),
        -1,
        true
      );
      glow.value = withTiming(1, { duration: 280 });
    } else if (state === 'LISTENING') {
      const targetScale = 1 + Math.min(0.14, volume * 0.14);
      pulse.value = withSpring(targetScale);
      glow.value = withTiming(volume > 0.12 ? 0.85 : 0.48, { duration: 180 });
    } else if (state === 'THINKING' || state === 'TRANSCRIBING') {
      pulse.value = withRepeat(
        withSequence(withTiming(1.04, { duration: 520 }), withTiming(0.96, { duration: 520 })),
        -1,
        true
      );
      glow.value = withTiming(0.65, { duration: 300 });
    } else {
      pulse.value = withSpring(1);
      glow.value = withTiming(0.22, { duration: 400 });
    }
  }, [state, volume, pulse, glow]);

  const orbAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pulse.value }],
  }));

  const auraAnimStyle = useAnimatedStyle(() => {
    const breathScale = interpolate(breathe.value, [0, 1], [1.0, 1.14]);
    return {
      opacity: interpolate(glow.value, [0, 1], [0.22, 0.72]),
      transform: [{ scale: breathScale }],
    };
  });

  const ringColor =
    state === 'ERROR' || state === 'PERMISSION_DENIED'
      ? darkTheme.colors.status.error
      : state === 'SPEAKING'
        ? darkTheme.colors.brand.lighter
        : state === 'LISTENING' && volume > 0.12
          ? palette.status.success
          : darkTheme.colors.brand.primary;

  return (
    <View style={[styles.container, { width: size + 44, height: size + 44 }]}>
      <Animated.View
        style={[
          styles.outerAura,
          auraAnimStyle,
          {
            width: size + 40,
            height: size + 40,
            borderRadius: (size + 40) / 2,
            borderColor: ringColor,
          },
        ]}
      />
      <Animated.View
        style={[
          styles.torusShell,
          orbAnimStyle,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            borderColor: ringColor,
          },
        ]}
      >
        <View
          style={[
            styles.innerCore,
            {
              width: size * 0.42,
              height: size * 0.42,
              borderRadius: (size * 0.42) / 2,
              backgroundColor:
                state === 'LISTENING' && volume > 0.12
                  ? 'rgba(107, 142, 123, 0.28)'
                  : 'rgba(217, 139, 43, 0.22)',
            },
          ]}
        />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  outerAura: {
    position: 'absolute',
    borderWidth: 1,
    backgroundColor: 'rgba(217, 139, 43, 0.05)',
  },
  torusShell: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: darkTheme.colors.brand.primary,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.35,
    shadowRadius: 24,
    elevation: 16,
  },
  innerCore: {
    borderWidth: 1,
    borderColor: 'rgba(245, 230, 200, 0.28)',
  },
});
