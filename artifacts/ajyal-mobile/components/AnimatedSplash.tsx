import React, { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { BRAND_ICON } from "@/components/AjyalUI";

// Sabbar-style animated splash (skeleton, pending the final design pick):
// a blue dot drops with ease-in stretch, squashes on impact with an expanding
// teal ring, bounces and settles, then morphs into the rounded brand tile
// while the real star logo rotates in and the name slides up over a teal
// underline. The drop cycle repeats while the app is still loading.
const BG = "#FAFBFD";
const BLUE = "#143C8C";
const TEAL = "#2A8684";
const TILE = 132;
const BOUNCE = 170;

type Props = {
  /** App finished loading (fonts etc.); the morph may start. */
  ready: boolean;
  /** Splash fully faded out; the app may render. */
  onDone: () => void;
};

export function AnimatedSplash({ ready, onDone }: Props) {
  const [morphing, setMorphing] = useState(false);
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const cycles = useRef(0);
  const playDropRef = useRef<() => void>(() => undefined);

  const dropY = useSharedValue(-420);
  const squash = useSharedValue(1);
  const ringP = useSharedValue(0);
  const radius = useSharedValue(TILE / 2);
  const starP = useSharedValue(0);
  const nameP = useSharedValue(0);
  const exit = useSharedValue(1);

  const handleCycleEnd = useCallback(() => {
    if (readyRef.current && cycles.current >= 1) {
      setMorphing(true);
      return;
    }
    playDropRef.current();
  }, []);

  const playDrop = useCallback(() => {
    cycles.current += 1;
    dropY.value = -420;
    squash.value = 1;
    ringP.value = 0;
    dropY.value = withSequence(
      withTiming(0, { duration: 430, easing: Easing.in(Easing.quad) }),
      withTiming(-BOUNCE, { duration: 330, easing: Easing.out(Easing.quad) }),
      withTiming(0, { duration: 330, easing: Easing.inOut(Easing.quad) }),
      withTiming(0, { duration: 60 }, (finished) => {
        if (finished) runOnJS(handleCycleEnd)();
      }),
    );
    squash.value = withSequence(
      withTiming(1.22, { duration: 380, easing: Easing.in(Easing.quad) }),
      withTiming(0.72, { duration: 90 }),
      withTiming(1.06, { duration: 160 }),
      withTiming(1, { duration: 220 }),
      withTiming(1, { duration: 560 }),
    );
    ringP.value = withSequence(
      withDelay(430, withTiming(1, { duration: 420, easing: Easing.out(Easing.quad) })),
      withTiming(0, { duration: 0 }),
      withTiming(0, { duration: 600 }),
    );
  }, [dropY, squash, ringP, handleCycleEnd]);

  useEffect(() => {
    playDropRef.current = playDrop;
  }, [playDrop]);

  useEffect(() => {
    playDrop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!morphing) return;
    cancelAnimation(dropY);
    cancelAnimation(squash);
    cancelAnimation(ringP);
    dropY.value = withTiming(0, { duration: 120 });
    squash.value = withTiming(1, { duration: 120 });
    ringP.value = 0;
    // Circle -> rounded tile (30% radius) with a slight overshoot.
    radius.value = withTiming(TILE * 0.3, { duration: 420, easing: Easing.out(Easing.back(1.6)) });
    starP.value = withDelay(240, withTiming(1, { duration: 480, easing: Easing.out(Easing.cubic) }));
    nameP.value = withDelay(560, withTiming(1, { duration: 460, easing: Easing.out(Easing.cubic) }));
    exit.value = withDelay(1150, withTiming(0, { duration: 260 }, (finished) => {
      if (finished) runOnJS(onDone)();
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [morphing]);

  const containerStyle = useAnimatedStyle(() => ({ opacity: exit.value }));
  const dotStyle = useAnimatedStyle(() => ({
    borderRadius: radius.value,
    transform: [
      { translateY: dropY.value },
      { scaleX: interpolate(squash.value, [0.7, 1, 1.25], [1.3, 1, 0.92]) },
      { scaleY: squash.value },
    ],
  }));
  const ringStyle = useAnimatedStyle(() => ({
    opacity: interpolate(ringP.value, [0, 0.6, 1], [0, 0.45, 0]),
    transform: [{ scale: interpolate(ringP.value, [0, 1], [0.35, 2.4]) }],
  }));
  const shadowStyle = useAnimatedStyle(() => ({
    opacity: interpolate(dropY.value, [-BOUNCE, 0], [0.06, 0.2]),
    transform: [{ scaleX: interpolate(dropY.value, [-BOUNCE, 0], [0.45, 1]) }],
  }));
  const starStyle = useAnimatedStyle(() => ({
    opacity: starP.value,
    transform: [
      { rotate: `${interpolate(starP.value, [0, 1], [-50, 0])}deg` },
      { scale: interpolate(starP.value, [0, 1], [0.5, 1]) },
    ],
  }));
  const nameStyle = useAnimatedStyle(() => ({
    opacity: nameP.value,
    transform: [{ translateY: interpolate(nameP.value, [0, 1], [14, 0]) }],
  }));
  const underlineStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: nameP.value }],
  }));

  return (
    <Animated.View style={[styles.container, containerStyle]}>
      <View style={styles.stage}>
        <Animated.View style={[styles.ring, ringStyle]} />
        <Animated.View style={[styles.dot, dotStyle]}>
          <Animated.Image source={BRAND_ICON} style={[styles.star, starStyle]} resizeMode="contain" />
        </Animated.View>
        <Animated.View style={[styles.shadow, shadowStyle]} />
      </View>
      <Animated.View style={[styles.nameWrap, nameStyle]}>
        <Text style={styles.name}>أجيال المعرفة</Text>
        <Animated.View style={[styles.underline, underlineStyle]} />
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: BG,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 10,
  },
  stage: {
    width: TILE * 2.2,
    height: TILE * 2.2,
    alignItems: "center",
    justifyContent: "center",
  },
  ring: {
    position: "absolute",
    width: TILE,
    height: TILE,
    borderRadius: TILE / 2,
    borderWidth: 3,
    borderColor: TEAL,
    opacity: 0,
  },
  dot: {
    width: TILE,
    height: TILE,
    backgroundColor: BLUE,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  star: {
    width: TILE * 0.62,
    height: TILE * 0.62,
    opacity: 0,
  },
  shadow: {
    position: "absolute",
    bottom: TILE * 0.28,
    width: TILE * 0.55,
    height: 12,
    borderRadius: 6,
    backgroundColor: BLUE,
  },
  nameWrap: {
    alignItems: "center",
    marginTop: 26,
  },
  name: {
    fontSize: 26,
    fontFamily: "Cairo_700Bold",
    color: BLUE,
    writingDirection: "rtl",
  },
  underline: {
    marginTop: 10,
    width: 72,
    height: 4,
    borderRadius: 2,
    backgroundColor: TEAL,
  },
});
