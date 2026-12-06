import React from 'react';
import { Alert, Animated, Easing, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/AjyalUI';
import { useAuth } from '@/lib/auth';
import { useInternalCall } from '@/contexts/InternalCallContext';

// Matches the approved native incoming-call design (plugins/templates/IncomingCallActivity.kt).
const GREEN = '#2E9E79';
const RED = '#C0392B';
const RED_BORDER = '#D45B52';
const INK = '#151C28';
const MUTED = '#657587';
const PILL_BG = '#F1F5FB';
const ROLE_TEXT = '#173E8C';
const CARD_BG = '#ECF8F3';

function formatCallDuration(totalSeconds: number): string {
  const mm = Math.floor(totalSeconds / 60);
  const ss = totalSeconds % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

type PillButtonProps = {
  testID: string;
  label: string;
  icon: React.ComponentProps<typeof Icon>['name'];
  onPress?: () => void;
  variant: 'accept' | 'decline' | 'end' | 'neutral';
};

function PillButton({ testID, label, icon, onPress, variant }: PillButtonProps) {
  const background = variant === 'accept' ? GREEN : variant === 'end' ? RED : '#FFFFFF';
  const foreground = variant === 'accept' || variant === 'end' ? '#FFFFFF' : variant === 'decline' ? RED : INK;
  const border = variant === 'decline'
    ? { borderWidth: 2, borderColor: RED_BORDER }
    : variant === 'neutral'
      ? { borderWidth: 1, borderColor: '#E2E8F0' }
      : null;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.pill, { backgroundColor: background }, border, pressed && styles.pressed]}
    >
      <Icon name={icon} size={20} color={foreground} />
      <Text style={[styles.pillLabel, { color: foreground }]}>{label}</Text>
    </Pressable>
  );
}

/** Soft green ring expanding from the icon while the call rings or connects. */
function PulseRing({ delay, active }: { delay: number; active: boolean }) {
  const t = React.useRef(new Animated.Value(0)).current;
  React.useEffect(() => {
    if (!active) { t.setValue(0); return undefined; }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(delay),
        Animated.timing(t, { toValue: 1, duration: 2000, easing: Easing.linear, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [active, delay, t]);
  if (!active) return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.ring,
        {
          opacity: t.interpolate({ inputRange: [0, 1], outputRange: [0.2, 0] }),
          transform: [{ scale: t.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1.35] }) }],
        },
      ]}
    />
  );
}

export function IncomingCallOverlay() {
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const { call, acceptCall, declineCall, endCall, clearCall, muted, toggleMute, speakerEnabled, toggleSpeaker, callConnectionState, callError } = useInternalCall();
  const pathname = usePathname();

  // Call-duration timer: starts when the media connects and keeps ticking while
  // the call stays active (surviving brief connection flaps on either device).
  const startAtRef = React.useRef<number | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = React.useState(0);
  const isActiveCall = call?.status === 'active';
  const connectedNow = Boolean(isActiveCall && callConnectionState === 'connected');
  React.useEffect(() => {
    if (!isActiveCall) { startAtRef.current = null; setElapsedSeconds(0); return undefined; }
    if (startAtRef.current == null) {
      if (!connectedNow) return undefined;
      startAtRef.current = Date.now();
    }
    const startedAt = startAtRef.current;
    const tick = () => setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [isActiveCall, connectedNow, call?.id]);

  if (!call || (call.status === 'active' && pathname.endsWith('/live-session'))) return null;

  // The caller's device also holds a 'ringing' call; only the callee gets accept/reject.
  const isCaller = Boolean(user?.id && call.callerId === user.id);
  const isRinging = call.status === 'ringing';
  const isActive = call.status === 'active';
  const showSpeaker = Platform.OS !== 'web';
  const ringing = isRinging || (isActive && callConnectionState !== 'connected');

  const displayName = isCaller ? (call.calleeName || 'الطالب') : call.callerName;
  const titleText = isRinging
    ? isCaller ? 'جارٍ الاتصال…' : 'مكالمة واردة'
    : isActive
      ? callConnectionState === 'connected' ? 'المكالمة جارية' : 'جارٍ إنشاء الاتصال الصوتي…'
      : call.status === 'busy'
        ? 'الطرف الآخر مشغول الآن بمكالمة'
        : call.status === 'declined'
          ? 'تم رفض المكالمة'
          : 'انتهت المكالمة';
  const subtitleText = isRinging && !isCaller ? 'لديك مكالمة واردة الآن' : null;
  const roleText = !isCaller && call.callerRole ? call.callerRole : null;

  const acceptAndOpenRoom = async () => {
    try {
      await acceptCall();
      // Internal calls are independent of bookings/sessions: the call lives
      // entirely in this overlay, which shows the active-call controls.
    } catch (error) {
      Alert.alert('تعذر قبول المكالمة', error instanceof Error ? error.message : 'حاول مرة أخرى.');
    }
  };
  const hangUp = () => void endCall().catch((error: unknown) => Alert.alert('تعذر إنهاء المكالمة', error instanceof Error ? error.message : 'حاول مرة أخرى.'));

  return (
    <Modal
      visible
      transparent={false}
      animationType="fade"
      statusBarTranslucent
      onRequestClose={isRinging && !isCaller ? declineCall : isRinging || isActive ? hangUp : clearCall}
      testID="incoming-call-modal"
    >
      <View style={styles.screen}>
        <LinearGradient
          pointerEvents="none"
          colors={['#E3F5EC', '#FFFFFF', '#FFFFFF']}
          locations={[0, 0.5, 1]}
          style={StyleSheet.absoluteFill}
        />
        <View style={[styles.content, { paddingTop: insets.top + 52, paddingBottom: Math.max(insets.bottom, 16) + 40 }]}>
          <Text style={styles.brand}>أجيال المعرفة</Text>
          <View style={styles.center}>
            <View style={styles.iconBox}>
              <PulseRing active={ringing} delay={0} />
              <PulseRing active={ringing} delay={1000} />
              <View style={styles.iconCard}>
                <Icon name="phone" size={50} color={GREEN} />
              </View>
            </View>
            <Text style={styles.title} testID="call-status">{titleText}</Text>
            {subtitleText ? <Text style={styles.subtitle}>{subtitleText}</Text> : null}
            <Text style={styles.name} numberOfLines={2} testID="call-name">{displayName}</Text>
            {isActive && callConnectionState === 'connected' ? (
              <Text style={styles.timer} testID="call-duration-timer">{formatCallDuration(elapsedSeconds)}</Text>
            ) : null}
            {roleText ? (
              <View style={styles.rolePill}>
                <Text style={styles.rolePillText}>{roleText}</Text>
              </View>
            ) : null}
            {callError ? <Text style={styles.error}>{callError}</Text> : null}
          </View>

          {isRinging && !isCaller ? (
            <View style={styles.actions}>
              <PillButton testID="accept-incoming-call" label="قبول المكالمة" icon="phone" variant="accept" onPress={() => void acceptAndOpenRoom()} />
              <PillButton testID="decline-incoming-call" label="رفض المكالمة" icon="phone-off" variant="decline" onPress={declineCall} />
            </View>
          ) : isRinging && isCaller ? (
            <View style={styles.actions}>
              <PillButton testID="end-call" label="إنهاء" icon="phone-off" variant="end" onPress={hangUp} />
            </View>
          ) : isActive ? (
            <View style={styles.actions}>
              <PillButton
                testID="toggle-internal-call-mute"
                label={muted ? 'إلغاء الكتم' : 'كتم الصوت'}
                icon={muted ? 'mic-off' : 'mic'}
                variant="neutral"
                onPress={toggleMute}
              />
              <PillButton testID="end-call" label="إنهاء" icon="phone-off" variant="end" onPress={hangUp} />
              {showSpeaker ? (
                <PillButton
                  testID="toggle-internal-call-speaker"
                  label="الصوت"
                  icon={speakerEnabled ? 'volume-2' : 'volume-1'}
                  variant="neutral"
                  onPress={toggleSpeaker}
                />
              ) : null}
            </View>
          ) : (
            <View style={styles.actions}>
              <PillButton testID="close-call" label="إغلاق" icon="check" variant="neutral" onPress={clearCall} />
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { flex: 1, alignItems: 'center', justifyContent: 'space-between' },
  brand: { color: GREEN, fontSize: 15, fontFamily: 'Inter_700Bold', textAlign: 'center', writingDirection: 'rtl' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  iconBox: { width: 210, height: 210, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', width: 150, height: 150, borderRadius: 75, backgroundColor: 'rgba(46,158,121,0.16)' },
  iconCard: {
    width: 108,
    height: 108,
    borderRadius: 36,
    backgroundColor: CARD_BG,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    shadowColor: '#000000',
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  title: { marginTop: 24, color: INK, fontSize: 30, lineHeight: 38, fontFamily: 'Inter_700Bold', textAlign: 'center', writingDirection: 'rtl' },
  subtitle: { marginTop: 6, color: MUTED, fontSize: 14, fontFamily: 'Inter_400Regular', textAlign: 'center', writingDirection: 'rtl' },
  name: { marginTop: 34, color: INK, fontSize: 26, lineHeight: 34, fontFamily: 'Inter_700Bold', textAlign: 'center', writingDirection: 'rtl', maxWidth: 320 },
  timer: { marginTop: 6, color: MUTED, fontSize: 18, lineHeight: 24, fontFamily: 'Inter_500Medium', textAlign: 'center', writingDirection: 'ltr' },
  rolePill: { marginTop: 10, backgroundColor: PILL_BG, borderRadius: 20, paddingHorizontal: 16, paddingVertical: 4 },
  rolePillText: { color: ROLE_TEXT, fontSize: 14, fontFamily: 'Inter_700Bold', writingDirection: 'rtl' },
  error: { marginTop: 16, color: RED, fontSize: 13, fontFamily: 'Inter_500Medium', textAlign: 'center', writingDirection: 'rtl' },
  actions: { flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'center', alignSelf: 'stretch', paddingHorizontal: 17, gap: 14 },
  pill: { flex: 1, height: 60, borderRadius: 20, flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'center', gap: 8 },
  pillLabel: { fontSize: 15, fontFamily: 'Inter_700Bold', writingDirection: 'rtl' },
  pressed: { opacity: 0.8, transform: [{ scale: 0.98 }] },
});
