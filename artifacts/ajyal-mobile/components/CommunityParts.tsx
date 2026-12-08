import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';
import { Icon, type IconName } from '@/components/AjyalUI';
import {
  COMMUNITY_REACTIONS,
  avatarToneIndex,
  topReactionTypes,
  totalReactions,
  reactionMeta,
  type CommunityReactionType,
  type ReactionSummary,
} from '@/lib/communityReactions';

export const COMMUNITY_NAVY = '#173E8C';
export const COMMUNITY_NAVY_DARK = '#0F2C69';
const AVATAR_GRADIENTS: Array<[string, string]> = [
  ['#173E8C', '#3C67C4'],
  ['#2E9E79', '#5DC4A0'],
  ['#A77916', '#D3A53F'],
];

/** Row direction that puts the first child on the right in Arabic (the app mirrors by hand, not with I18nManager). */
export function useRowDirection(): 'row' | 'row-reverse' {
  const { direction } = useAppPreferences();
  return direction === 'rtl' ? 'row' : 'row-reverse';
}

// ------------------------------------------------------------------ header

export function CommunityHeader({
  title,
  subtitle,
  onBack,
  action,
}: {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  action?: { label: string; icon?: IconName; onPress: () => void; disabled?: boolean; testID?: string };
}) {
  const insets = useSafeAreaInsets();
  const { direction } = useAppPreferences();
  const isRTL = direction === 'rtl';
  const rowDirection = useRowDirection();
  const goBack = () => {
    if (onBack) { onBack(); return; }
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)' as never);
  };
  return (
    <LinearGradient
      colors={[COMMUNITY_NAVY, COMMUNITY_NAVY_DARK]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[styles.header, { paddingTop: insets.top + 12 }]}
    >
      <View pointerEvents="none" style={[styles.headerCircle, isRTL ? { right: -40 } : { left: -40 }]} />
      <View style={[styles.headerRow, { flexDirection: rowDirection }]}>
        {action ? (
          <Pressable
            testID={action.testID}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            disabled={action.disabled}
            onPress={action.onPress}
            style={({ pressed }) => [styles.headerAction, action.disabled && { opacity: 0.55 }, pressed && { opacity: 0.8 }]}
          >
            {action.icon ? <Icon name={action.icon} size={15} color="#FFFFFF" /> : null}
            <Text style={styles.headerActionText}>{action.label}</Text>
          </Pressable>
        ) : null}
        <View style={[styles.headerCopy, { alignItems: isRTL ? 'flex-end' : 'flex-start' }]}>
          <Text style={[styles.headerTitle, { writingDirection: direction, textAlign: isRTL ? 'right' : 'left' }]} numberOfLines={1}>{title}</Text>
          {subtitle ? <Text style={[styles.headerSubtitle, { writingDirection: direction, textAlign: isRTL ? 'right' : 'left' }]} numberOfLines={1}>{subtitle}</Text> : null}
        </View>
        <Pressable
          testID="back-button"
          accessibilityRole="button"
          accessibilityLabel={isRTL ? 'رجوع' : 'Back'}
          hitSlop={8}
          onPress={goBack}
          style={({ pressed }) => [styles.headerBack, pressed && { opacity: 0.75 }]}
        >
          <Icon name={isRTL ? 'chevron-right' : 'chevron-left'} size={22} color="#FFFFFF" />
        </Pressable>
      </View>
    </LinearGradient>
  );
}

// ------------------------------------------------------------------ avatar

export function CommunityAvatar({
  name,
  anonymous,
  size = 42,
  seed,
}: {
  name?: string | null;
  anonymous?: boolean;
  /** Same author id => same color. */
  seed?: string | null;
  size?: number;
}) {
  const colors = useColors();
  if (anonymous) {
    return (
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.border, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="eye-off" size={size * 0.44} color={colors.mutedForeground} />
      </View>
    );
  }
  const [from, to] = AVATAR_GRADIENTS[avatarToneIndex(seed ?? name)];
  const letter = (name ?? '').trim()[0] ?? '؟';
  return (
    <LinearGradient colors={[from, to]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#FFFFFF', fontSize: size * 0.4, fontFamily: 'Inter_700Bold' }}>{letter}</Text>
    </LinearGradient>
  );
}

// ------------------------------------------------------------------ reactions

/** Overlapping emoji circles of the top reactions. */
export function ReactionStack({ summary, size = 20, max = 3 }: { summary: ReactionSummary | null | undefined; size?: number; max?: number }) {
  const colors = useColors();
  const types = topReactionTypes(summary, max);
  if (!types.length) return null;
  return (
    <View style={{ flexDirection: 'row' }}>
      {types.map((type, index) => (
        <View
          key={type}
          style={{
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: colors.card,
            borderWidth: 1.5,
            borderColor: colors.card,
            alignItems: 'center',
            justifyContent: 'center',
            marginStart: index === 0 ? 0 : -6,
            zIndex: max - index,
            shadowColor: '#000',
            shadowOpacity: 0.12,
            shadowRadius: 1.5,
            shadowOffset: { width: 0, height: 0.5 },
            elevation: 1,
          }}
        >
          <Text style={{ fontSize: size * 0.58, lineHeight: size * 0.8 }}>{reactionMeta(type).emoji}</Text>
        </View>
      ))}
    </View>
  );
}

export function reactionTotalLabel(summary: ReactionSummary | null | undefined, formatNumber: (n: number) => string): string {
  const total = totalReactions(summary);
  return total > 0 ? formatNumber(total) : '';
}

/** The six-reaction bar (long press on the reaction button opens it). */
export function ReactionPicker({
  current,
  onPick,
  style,
  compact = false,
}: {
  current: CommunityReactionType | null;
  onPick: (type: CommunityReactionType) => void;
  style?: StyleProp<ViewStyle>;
  /** Emoji-only pill (used as a floating popover on a card). */
  compact?: boolean;
}) {
  const colors = useColors();
  const { t, direction } = useAppPreferences();
  const rowDirection = useRowDirection();
  return (
    <View style={[styles.picker, compact && styles.pickerCompact, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: rowDirection }, style]}>
      {(direction === 'rtl' ? [...COMMUNITY_REACTIONS].reverse() : COMMUNITY_REACTIONS).map((reaction) => {
        const selected = current === reaction.type;
        return (
          <Pressable
            key={reaction.type}
            testID={`reaction-${reaction.type}`}
            accessibilityRole="button"
            accessibilityLabel={t(reaction.labelAr, reaction.labelEn)}
            accessibilityState={{ selected }}
            onPress={() => onPick(reaction.type)}
            style={({ pressed }) => [styles.pickerItem, selected && { backgroundColor: colors.navySoft }, pressed && { transform: [{ scale: 1.3 }, { translateY: -4 }] }]}
          >
            <Text style={styles.pickerEmoji}>{reaction.emoji}</Text>
            {compact ? null : (
              <Text style={[styles.pickerLabel, { color: selected ? colors.primary : colors.mutedForeground, writingDirection: direction }]} numberOfLines={1}>
                {t(reaction.labelAr, reaction.labelEn)}
              </Text>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

// ------------------------------------------------------------------ skeletons

function usePulse(): Animated.Value {
  const value = useRef(new Animated.Value(0.55)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(value, { toValue: 1, duration: 750, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(value, { toValue: 0.55, duration: 750, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [value]);
  return value;
}

export function SkeletonBlock({ width, height, radius = 8, style }: { width?: number | `${number}%`; height: number; radius?: number; style?: StyleProp<ViewStyle> }) {
  const colors = useColors();
  const opacity = usePulse();
  return <Animated.View style={[{ width: width ?? '100%', height, borderRadius: radius, backgroundColor: colors.border, opacity }, style]} />;
}

export function PostSkeleton({ lines = 3 }: { lines?: number }) {
  const colors = useColors();
  const rowDirection = useRowDirection();
  return (
    <View style={[styles.skCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={{ flexDirection: rowDirection, alignItems: 'center', gap: 10 }}>
        <SkeletonBlock width={42} height={42} radius={21} />
        <View style={{ flex: 1, gap: 7, alignItems: 'flex-end' }}>
          <SkeletonBlock width="40%" height={12} />
          <SkeletonBlock width="22%" height={9} />
        </View>
      </View>
      <View style={{ marginTop: 14, gap: 9 }}>
        {Array.from({ length: lines }, (_, i) => (
          <SkeletonBlock key={i} height={11} width={i === lines - 1 ? '60%' : i === 1 ? '92%' : '100%'} style={{ alignSelf: 'flex-end' }} />
        ))}
      </View>
      <SkeletonBlock height={34} style={{ marginTop: 14 }} />
    </View>
  );
}

export function CommentSkeleton({ height = 64 }: { height?: number }) {
  const rowDirection = useRowDirection();
  return (
    <View style={{ flexDirection: rowDirection, alignItems: 'flex-start', gap: 9, marginBottom: 10 }}>
      <SkeletonBlock width={34} height={34} radius={17} />
      <SkeletonBlock height={height} radius={14} style={{ flex: 1, width: undefined }} />
    </View>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 14, paddingBottom: 16, overflow: 'hidden' },
  headerCircle: { position: 'absolute', top: -50, width: 150, height: 150, borderRadius: 75, backgroundColor: 'rgba(46,158,121,0.22)' },
  headerRow: { alignItems: 'center', gap: 10 },
  headerBack: { width: 36, height: 36, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  headerCopy: { flex: 1 },
  headerTitle: { color: '#FFFFFF', fontSize: 19, lineHeight: 28, fontFamily: 'Inter_700Bold' },
  headerSubtitle: { color: 'rgba(255,255,255,0.82)', fontSize: 12, lineHeight: 18, fontFamily: 'Inter_400Regular' },
  headerAction: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#2E9E79', borderRadius: 12, paddingHorizontal: 13, paddingVertical: 8 },
  headerActionText: { color: '#FFFFFF', fontSize: 13, fontFamily: 'Inter_700Bold' },
  picker: { justifyContent: 'space-between', borderRadius: 16, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 8, gap: 4 },
  pickerCompact: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 6, gap: 2, shadowColor: '#0F2C69', shadowOpacity: 0.2, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 8 },
  pickerItem: { flex: 1, alignItems: 'center', gap: 3, paddingVertical: 6, paddingHorizontal: 2, borderRadius: 12 },
  pickerEmoji: { fontSize: 26, lineHeight: 34 },
  pickerLabel: { fontSize: 10.5, fontFamily: 'Inter_600SemiBold' },
  skCard: { borderRadius: 18, borderWidth: 1, padding: 14, marginBottom: 10 },
});
