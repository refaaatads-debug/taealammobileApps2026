import React from 'react';
import { Alert, Animated, Easing, Image, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, BRAND_ICON } from '@/components/AjyalUI';
import { useAuth } from '@/lib/auth';
import { useInternalCall } from '@/contexts/InternalCallContext';

function formatCallDuration(totalSeconds: number): string {
  const mm = Math.floor(totalSeconds / 60);
  const ss = totalSeconds % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

const RED = '#FF0A3C';
const GREEN = '#16C260';
const GLASS = 'rgba(255,255,255,0.16)';
const GLASS_ON = 'rgba(255,255,255,0.92)';
const BLUE_ON = '#025A9C';
// How long a terminal call card (declined / busy / ended / time_limit) stays
// on screen before it dismisses itself. The إغلاق button remains for sooner.
const TERMINAL_CARD_MS = 4500;

type RoundButtonProps = {
  testID: string;
  label: string;
  icon: React.ComponentProps<typeof Icon>['name'];
  onPress?: () => void;
  background: string;
  iconColor?: string;
};

function RoundButton({ testID, label, icon, onPress, background, iconColor = '#FFFFFF' }: RoundButtonProps) {
  return (
    <View style={styles.buttonSlot}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        style={({ pressed }) => [styles.round, { backgroundColor: background }, pressed && styles.pressed]}
      >
        <Icon name={icon} size={32} color={iconColor} />
      </Pressable>
      <Text style={styles.buttonLabel}>{label}</Text>
    </View>
  );
}

const Spacer = () => <View style={styles.buttonSlot} />;

/** Slow crossfade between the blue base and a green-teal wash. Native driver, one opacity value. */
function ShiftingBackground() {
  const shift = React.useRef(new Animated.Value(0)).current;
  React.useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(shift, { toValue: 1, duration: 6000, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(shift, { toValue: 0, duration: 6000, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [shift]);
  return (
    <>
      <LinearGradient
        pointerEvents="none"
        colors={['#0B78AD', '#025A9C', '#01418A']}
        locations={[0, 0.5, 1]}
        start={{ x: 0.2, y: 0 }}
        end={{ x: 0.8, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: shift }]}>
        <LinearGradient
          colors={['#2E9E79', '#117E9C', '#0A4C8F']}
          locations={[0, 0.45, 1]}
          start={{ x: 0.9, y: 0 }}
          end={{ x: 0.2, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
    </>
  );
}

/** Soft ring expanding from the logo while the call rings or connects. */
function PulseRing({ delay, active }: { delay: number; active: boolean }) {
  const t = React.useRef(new Animated.Value(0)).current;
  React.useEffect(() => {
    if (!active) { t.setValue(0); return undefined; }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(delay),
        Animated.timing(t, { toValue: 1, duration: 2400, easing: Easing.out(Easing.quad), useNativeDriver: true }),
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
          opacity: t.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0] }),
          transform: [{ scale: t.interpolate({ inputRange: [0, 1], outputRange: [1, 1.45] }) }],
        },
      ]}
    />
  );
}

export function IncomingCallOverlay() {
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const { call, acceptCall, declineCall, endCall, clearCall, muted, toggleMute, speakerEnabled, toggleSpeaker, callConnectionState, callError, callSecondsRemaining, retryCallAudio } = useInternalCall();
  const pathname = usePathname();

  // Terminal cards (remote decline, busy, ended, time_limit) must never sit
  // on top of the home screen: they dismiss themselves after a few seconds.
  const terminalCallId = call && call.status !== 'ringing' && call.status !== 'active' ? call.id : null;
  React.useEffect(() => {
    if (!terminalCallId) return;
    const timer = setTimeout(() => clearCall(), TERMINAL_CARD_MS);
    return () => clearTimeout(timer);
  }, [terminalCallId, clearCall]);

  if (!call || (call.status === 'active' && pathname.endsWith('/live-session'))) return null;

  // The caller's device also holds a 'ringing' call; only the callee gets accept/reject.
  const isCaller = Boolean(user?.id && call.callerId === user.id);
  const isRinging = call.status === 'ringing';
  const isActive = call.status === 'active';
  const showSpeaker = Platform.OS !== 'web';
  const ringing = isRinging || (isActive && callConnectionState !== 'connected');

  const displayName = isCaller ? (call.calleeName || 'الطالب') : call.callerName;
  const statusText = isRinging
    ? isCaller
      ? (call.calleeName ? `جارٍ الاتصال بـ ${call.calleeName}` : 'جارٍ الاتصال…')
      : 'يتصل بك'
    : isActive
      ? callConnectionState === 'connected' ? 'المكالمة جارية' : 'جارٍ إنشاء الاتصال الصوتي…'
      : call.status === 'busy'
        ? 'الطرف الآخر مشغول الآن بمكالمة'
        : call.status === 'declined'
          ? 'تم رفض المكالمة'
          : call.endReason === 'time_limit'
            ? 'انتهت مدة الدقيقتين'
            : 'انتهت المكالمة';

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
      <View style={[styles.screen, { paddingTop: insets.top + 56, paddingBottom: Math.max(insets.bottom, 16) + 32 }]}>
        <ShiftingBackground />
        <View style={styles.header}>
          <View style={styles.logoWrap}>
            <PulseRing active={ringing} delay={0} />
            <PulseRing active={ringing} delay={1200} />
            <Image source={BRAND_ICON} style={styles.logo} resizeMode="contain" accessibilityLabel="أجيال المعرفة" />
          </View>
          <Text style={styles.name} numberOfLines={1} testID="call-name">{displayName}</Text>
          {(isRinging || isActive) ? (
            <Text style={styles.timer} testID="call-duration-timer">
              {isRinging ? `مهلة الرد ${formatCallDuration(callSecondsRemaining)}` : formatCallDuration(callSecondsRemaining)}
            </Text>
          ) : null}
        </View>

        <View style={styles.middle}>
          <Text style={styles.status} testID="call-status">{statusText}</Text>
          {callError ? <Text style={styles.error}>{callError}</Text> : null}
          {isActive && callConnectionState === 'failed' ? (
            <Pressable
              testID="retry-call-audio"
              onPress={() => retryCallAudio()}
              style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
            >
              <Text style={styles.retryText}>إعادة المحاولة</Text>
            </Pressable>
          ) : null}
        </View>

        {isRinging && !isCaller ? (
          <View style={styles.row}>
            <RoundButton testID="decline-incoming-call" label="رفض" icon="phone-off" background={RED} onPress={declineCall} />
            <RoundButton testID="accept-incoming-call" label="قبول" icon="phone" background={GREEN} onPress={() => void acceptAndOpenRoom()} />
          </View>
        ) : isRinging && isCaller ? (
          <View style={styles.row}>
            <Spacer />
            <RoundButton testID="end-call" label="إنهاء" icon="phone-off" background={RED} onPress={hangUp} />
            <Spacer />
          </View>
        ) : isActive ? (
          <View style={styles.row}>
            <RoundButton
              testID="toggle-internal-call-mute"
              label={muted ? 'إلغاء الكتم' : 'كتم الصوت'}
              icon={muted ? 'mic-off' : 'mic'}
              background={muted ? GLASS_ON : GLASS}
              iconColor={muted ? BLUE_ON : '#FFFFFF'}
              onPress={toggleMute}
            />
            <RoundButton testID="end-call" label="إنهاء" icon="phone-off" background={RED} onPress={hangUp} />
            {showSpeaker ? (
              <RoundButton
                testID="toggle-internal-call-speaker"
                label="الصوت"
                icon={speakerEnabled ? 'volume-2' : 'volume-1'}
                background={speakerEnabled ? GLASS_ON : GLASS}
                iconColor={speakerEnabled ? BLUE_ON : '#FFFFFF'}
                onPress={toggleSpeaker}
              />
            ) : <Spacer />}
          </View>
        ) : (
          <View style={styles.row}>
            <RoundButton testID="close-call" label="إغلاق" icon="check" background={GLASS} onPress={clearCall} />
          </View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'space-between' },
  header: { alignItems: 'center', paddingHorizontal: 24 },
  logoWrap: { width: 104, height: 104, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', width: 104, height: 104, borderRadius: 52, borderWidth: 2, borderColor: '#FFFFFF', backgroundColor: 'rgba(255,255,255,0.08)' },
  logo: { width: 104, height: 104, borderRadius: 26 },
  name: { marginTop: 44, color: '#FFFFFF', fontSize: 32, lineHeight: 40, fontFamily: 'Inter_700Bold', textAlign: 'center', writingDirection: 'rtl', maxWidth: 320 },
  timer: { marginTop: 8, color: 'rgba(255,255,255,0.88)', fontSize: 20, lineHeight: 26, fontFamily: 'Inter_500Medium', textAlign: 'center', writingDirection: 'ltr' },
  middle: { flex: 1, alignItems: 'center', paddingTop: 28, paddingHorizontal: 28 },
  status: { color: 'rgba(255,255,255,0.88)', fontSize: 19, fontFamily: 'Inter_400Regular', textAlign: 'center', writingDirection: 'rtl' },
  error: { marginTop: 16, color: '#FFD3DB', fontSize: 13, fontFamily: 'Inter_500Medium', textAlign: 'center', writingDirection: 'rtl' },
  retry: { marginTop: 14, height: 40, paddingHorizontal: 24, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },
  retryText: { color: '#FFFFFF', fontSize: 15, fontFamily: 'Inter_600SemiBold', writingDirection: 'rtl' },
  row: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-around', alignSelf: 'stretch', paddingHorizontal: 24 },
  buttonSlot: { width: 96, alignItems: 'center' },
  round: { width: 80, height: 80, borderRadius: 40, alignItems: 'center', justifyContent: 'center' },
  buttonLabel: { marginTop: 8, color: 'rgba(255,255,255,0.92)', fontSize: 14, fontFamily: 'Inter_500Medium', writingDirection: 'rtl' },
  pressed: { opacity: 0.75, transform: [{ scale: 0.96 }] },
});
