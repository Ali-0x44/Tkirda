import {Platform, Vibration} from 'react-native';
import {
  createAudioPlayer,
  setAudioModeAsync,
  type AudioPlayer,
} from 'expo-audio';

/**
 * Incoming-call ringtone.
 *
 * Android can play the phone's current default ringtone through the system
 * settings URI. iOS has no public API for the system ringtone, so both iOS and
 * the Android fallback use the bundled WAV.
 */
const DEFAULT_RINGTONE_URI = 'content://settings/system/ringtone';
const FALLBACK_RINGTONE = require('../../assets/sounds/ringtone.wav');
const VIBRATION_PATTERN = [0, 800, 800];

let player: AudioPlayer | null = null;
let statusSubscription: {remove: () => void} | null = null;
let startId = 0;
let starting = false;

function play(source: number | {uri: string}, id: number): void {
  const next = createAudioPlayer(source, {updateInterval: 500});
  next.loop = true;
  next.volume = 1;
  player = next;

  if (Platform.OS === 'android') {
    statusSubscription = next.addListener('playbackStatusUpdate', status => {
      if (!status.error) return;
      statusSubscription?.remove();
      statusSubscription = null;
      if (player !== next || id !== startId) return;
      player = null;
      try {
        next.remove();
      } catch {
        // Player already released.
      }
      // The device may not expose the system ringtone through Media3. Use the
      // bundled sound instead of leaving the call silent.
      play(FALLBACK_RINGTONE, id);
    });
  }

  next.play();
  Vibration.vibrate(VIBRATION_PATTERN, true);
}

export async function startRingtone(): Promise<void> {
  if (player || starting) return;
  starting = true;
  const id = ++startId;

  try {
    await setAudioModeAsync({
      playsInSilentMode: true,
      allowsRecording: false,
      shouldRouteThroughEarpiece: false,
      interruptionMode: 'doNotMix',
    });

    // The call may have been answered/rejected while audio mode was updating.
    if (id !== startId) return;

    if (Platform.OS === 'android') {
      play({uri: DEFAULT_RINGTONE_URI}, id);
    } else {
      play(FALLBACK_RINGTONE, id);
    }
  } catch (err) {
    console.warn('Could not start the ringtone:', err);
    if (id === startId && !player) {
      try {
        play(FALLBACK_RINGTONE, id);
      } catch (fallbackError) {
        console.warn('Could not start the fallback ringtone:', fallbackError);
      }
    }
  } finally {
    starting = false;
  }
}

/**
 * Switch the audio session from ring mode to call mode. The receiver creates
 * its WebRTC connection before the call screen mounts, so this must happen
 * before `performAnswer`.
 */
export async function prepareCallAudio(): Promise<void> {
  try {
    await setAudioModeAsync({
      allowsRecording: true,
      playsInSilentMode: true,
      shouldRouteThroughEarpiece: false,
      interruptionMode: 'doNotMix',
    });
  } catch {
    // Best-effort; WebRTC manages its own session as a fallback.
  }
}

export function stopRingtone(): void {
  startId += 1;
  starting = false;

  statusSubscription?.remove();
  statusSubscription = null;

  const current = player;
  player = null;
  try {
    current?.pause();
    current?.remove();
  } catch {
    // Player already released.
  }

  Vibration.cancel();
}
