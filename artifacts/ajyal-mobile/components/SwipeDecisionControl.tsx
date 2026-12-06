import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation,
  interpolate,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import * as Haptics from 'expo-haptics';
import { Icon } from '@/components/AjyalUI';
import { useColors } from '@/hooks/useColors';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';
import { type BookingSwipeDecision } from '@/lib/bookingSwipeDecision';

type Props = {
  disabled?: boolean;
  onDecision: (decision: BookingSwipeDecision) => void;
};

const HANDLE_SIZE = 48;
const ACCEPT_THRESHOLD_RATIO = 0.7;

export default function SwipeDecisionControl({ disabled = false, onDecision }: Props) {
  const colors = useColors();
  const { t, direction } = useAppPreferences();
  const isRTL = direction === 'rtl';
  const reducedMotion = useReducedMotion();
  const progress = useSharedValue(0); // 0 = resting, 1 = fully slid
  const width = useSharedValue(0);
  const accepted = useSharedValue(0);

  const pan = useMemo(() => Gesture.Pan()
    .enabled(!disabled)
    .activeOffsetX(isRTL ? -8 : 8)
    .onUpdate((event) => {
      const maxDrag = Math.max(1, width.get() - HANDLE_SIZE - 8);
      const raw = isRTL ? -event.translationX : event.translationX;
      progress.set(Math.max(0, Math.min(1, raw / maxDrag)));
    })
    .onEnd(() => {
      if (progress.get() >= ACCEPT_THRESHOLD_RATIO) {
        progress.set(withTiming(1, { duration: reducedMotion ? 120 : 220, reduceMotion: ReduceMotion.System }));
        accepted.set(withTiming(1, { duration: reducedMotion ? 120 : 220, reduceMotion: ReduceMotion.System }));
        scheduleOnRN(Haptics.impactAsync, Haptics.ImpactFeedbackStyle.Medium);
        scheduleOnRN(onDecision, 'accepted');
      } else {
        progress.set(withSpring(0, {
          duration: reducedMotion ? 180 : 400,
          dampingRatio: 0.8,
          reduceMotion: ReduceMotion.System,
        }));
      }
    })
    .onFinalize((_event, success) => {
      if (!success && accepted.get() < 1) {
        progress.set(withSpring(0, {
          duration: reducedMotion ? 180 : 400,
          dampingRatio: 0.8,
          reduceMotion: ReduceMotion.System,
        }));
      }
    }), [disabled, isRTL, onDecision, reducedMotion]);

  const handleStyle = useAnimatedStyle(() => {
    const maxDrag = Math.max(0, width.get() - HANDLE_SIZE - 8);
    const translate = progress.get() * maxDrag;
    return { transform: [{ translateX: isRTL ? -translate : translate }] };
  });
  const fillStyle = useAnimatedStyle(() => ({
    width: `${interpolate(progress.get(), [0, 1], [0, 100], Extrapolation.CLAMP)}%`,
  }));
  const labelStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.get(), [0, 0.7], [1, 0], Extrapolation.CLAMP),
  }));
  const doneLabelStyle = useAnimatedStyle(() => ({
    opacity: accepted.get(),
  }));
  const arrowStyle = useAnimatedStyle(() => ({ opacity: 1 - accepted.get() }));
  const checkStyle = useAnimatedStyle(() => ({ opacity: accepted.get() }));

  const updateWidth = (event: { nativeEvent: { layout: { width: number } } }) => {
    width.set(event.nativeEvent.layout.width);
  };
  const handleAccessibilityAction = (event: { nativeEvent: { actionName: string } }) => {
    if (disabled) return;
    if (event.nativeEvent.actionName === 'activate' || event.nativeEvent.actionName === 'increment') onDecision('accepted');
  };

  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        accessible
        accessibilityRole="button"
        accessibilityLabel={t('قبول الطلب', 'Accept request')}
        accessibilityHint={t('اسحب للقبول', 'Swipe to accept')}
        accessibilityActions={[{ name: 'activate', label: t('قبول الطلب', 'Accept request') }]}
        onAccessibilityAction={handleAccessibilityAction}
        onLayout={updateWidth}
        testID="booking-swipe-decision-control"
        style={[styles.track, { opacity: disabled ? 0.62 : 1, backgroundColor: colors.primary }]}
      >
        <Animated.View
          pointerEvents="none"
          style={[styles.fill, { backgroundColor: colors.teal }, isRTL ? { right: 0 } : { left: 0 }, fillStyle]}
        />
        <Animated.View pointerEvents="none" style={[styles.labelWrap, labelStyle]}>
          <Animated.Text style={[styles.label, { color: colors.primaryForeground, writingDirection: direction }]}>
            {t('اسحب للقبول', 'Swipe to accept')}
          </Animated.Text>
          <Icon name={isRTL ? 'arrow-left' : 'arrow-right'} size={14} color={colors.primaryForeground} />
        </Animated.View>
        <Animated.View pointerEvents="none" style={[styles.labelWrap, doneLabelStyle]}>
          <Icon name="check-circle" size={16} color={colors.primaryForeground} />
          <Animated.Text style={[styles.label, { color: colors.primaryForeground, writingDirection: direction }]}>
            {t('تم القبول', 'Accepted')}
          </Animated.Text>
        </Animated.View>
        <Animated.View
          testID="booking-swipe-handle"
          style={[styles.handle, { backgroundColor: colors.card }, isRTL ? { right: 4 } : { left: 4 }, handleStyle]}
        >
          <Animated.View style={[styles.handleIcon, arrowStyle]}>
            <Icon name={isRTL ? 'arrow-left' : 'arrow-right'} size={20} color={colors.primary} />
          </Animated.View>
          <Animated.View style={[styles.handleIcon, styles.handleIconOverlay, checkStyle]}>
            <Icon name="check" size={20} color={colors.teal} />
          </Animated.View>
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  track: {
    height: 56,
    borderRadius: 28,
    justifyContent: 'center',
    overflow: 'hidden',
    marginTop: 4,
  },
  fill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderRadius: 28,
  },
  labelWrap: {
    ...StyleSheet.absoluteFill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  label: { fontSize: 13, fontFamily: 'Inter_700Bold', fontWeight: '700' },
  handle: {
    position: 'absolute',
    top: 4,
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
    shadowColor: '#10243E',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 5,
  },
  handleIcon: { alignItems: 'center', justifyContent: 'center' },
  handleIconOverlay: { position: 'absolute' },
});
