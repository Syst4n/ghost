/**
 * How things move on the iPhone (Owner, 24 Dec 2026: "smooth ... and not sharp like it is now"). One soft curve for
 * everything: it starts at once and takes its time to settle, with no bounce. Things fade in while they move a short
 * way, and leave a little faster than they came. All of it stands still with Reduce Motion on.
 */
import { Easing, FadeIn, FadeOut, Keyframe, LinearTransition, ReduceMotion } from 'react-native-reanimated'

const motion = ReduceMotion.System
/** The curve of iOS's own sheets. The one before it (0.22, 1, 0.36, 1) was a third of the way there after two frames,
 *  which looked like a jump on Owner's phone (24 Dec 2026). */
export const softCurve = Easing.bezier(0.32, 0.72, 0, 1)

/** For withTiming. Marked as a worklet: a swipe that ends calls it on the screen's own thread, and a plain function there closes the app
 *  (the model menu, Owner, 1 Jan 2027). */
export function softTiming(duration = 380) {
  'worklet'
  return { duration, easing: softCurve, reduceMotion: motion }
}
/** For withSpring: no bounce; `velocity` carries a swipe on. */
export function softSpring(velocity = 0, duration = 480) {
  'worklet'
  return { duration, dampingRatio: 1, velocity, reduceMotion: ReduceMotion.System }
}

/** A whole page moving: like iOS it starts from standing still, or goes on at the speed of your finger, and settles. */
export function pageSpring(velocity = 0) {
  'worklet'
  return softSpring(velocity, 390)
}

/** Something appears where it is. */
export const softIn = FadeIn.duration(320).easing(Easing.out(Easing.quad)).reduceMotion(motion)
/** Something goes away. */
export const softOut = FadeOut.duration(200).easing(Easing.out(Easing.quad)).reduceMotion(motion)
/** A message or a card: fades in while it comes up a little. */
export const softRise = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: 14 }] },
  100: { opacity: 1, transform: [{ translateY: 0 }], easing: softCurve },
}).duration(420).reduceMotion(motion)
/** A menu or a button: fades in while it grows the last bit. */
export const softPop = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.92 }] },
  100: { opacity: 1, transform: [{ scale: 1 }], easing: softCurve },
}).duration(360).reduceMotion(motion)
/** And its way out. */
export const softShrink = new Keyframe({
  0: { opacity: 1, transform: [{ scale: 1 }] },
  100: { opacity: 0, transform: [{ scale: 0.92 }], easing: Easing.out(Easing.quad) },
}).duration(180).reduceMotion(motion)
/** What is around it makes room. */
export const softMove = LinearTransition.duration(380).easing(softCurve).reduceMotion(motion)
