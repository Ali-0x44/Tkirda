import {useEffect, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import {File} from 'expo-file-system';
import {Asset, requestPermissionsAsync} from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import QRCode from 'react-native-qrcode-svg';
import ViewShot, {type ViewShotRef} from 'react-native-view-shot';

import COLORS from '@/AUTH/styles/colors';
import FONTFAMILY from '@/AUTH/styles/fonts';
import {buildRecoveryQrValue} from '@/Security/recovery';

type RecoveryKeyCardProps = {
  uid: string;
  publicKey: string;
  privateKey: string;
  title?: string;
  description?: string;
  onDone?: () => void;
  doneLabel?: string;
  requireSaved?: boolean;
};

async function removeTempCapture(uri: string): Promise<void> {
  try {
    const file = new File(uri);
    if (file.exists) await file.delete();
  } catch {
    // temporary file — safe to ignore
  }
}

const RecoveryKeyCard = ({
  uid,
  publicKey,
  privateKey,
  title = 'Save your recovery key',
  description =
    'This QR code is the only way to recover your private key on a new device. Save it somewhere safe and keep it private.',
  onDone,
  doneLabel = 'Continue',
  requireSaved = false,
}: RecoveryKeyCardProps) => {
  const shotRef = useRef<ViewShotRef>(null);
  const [value, setValue] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | 'share' | null>(null);
  const [savedOnce, setSavedOnce] = useState(false);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const qrValue = await buildRecoveryQrValue({uid, publicKey, privateKey});
        if (mounted) setValue(qrValue);
      } catch (err) {
        if (mounted) {
          setError(
            err instanceof Error && err.message === 'recovery_invalid_private_key'
              ? 'No usable private key was found on this device.'
              : 'Could not build the recovery QR code.',
          );
        }
      }
    })();
    return () => {
      mounted = false;
    };
  }, [uid, publicKey, privateKey]);

  const capture = async (): Promise<string> => {
    if (!shotRef.current) throw new Error('qr_not_ready');
    return shotRef.current.capture();
  };

  const saveToPhotos = async () => {
    if (busy) return;
    setBusy('save');
    try {
      const permission = await requestPermissionsAsync(true, ['photo']);
      if (!permission.granted) {
        Alert.alert(
          'Photos permission needed',
          'Allow Tkirda to add images to your Photos app so it can save the recovery QR code.',
        );
        return;
      }
      const uri = await capture();
      try {
        await Asset.create(uri);
      } finally {
        await removeTempCapture(uri);
      }
      setSavedOnce(true);
      Alert.alert(
        'Saved to Photos',
        'Keep this image private. Anyone who scans it can read your messages.',
      );
    } catch (err) {
      console.warn('Saving recovery QR failed:', err);
      Alert.alert('Could not save', 'The recovery image could not be saved to your Photos.');
    } finally {
      setBusy(null);
    }
  };

  const share = async () => {
    if (busy) return;
    setBusy('share');
    try {
      const available = await Sharing.isAvailableAsync();
      if (!available) {
        Alert.alert('Sharing unavailable', 'This device cannot open the share sheet.');
        return;
      }
      const uri = await capture();
      try {
        await Sharing.shareAsync(uri, {
          mimeType: 'image/png',
          dialogTitle: 'Save your Tkirda recovery key',
          UTI: 'public.png',
        });
      } finally {
        await removeTempCapture(uri);
      }
      setSavedOnce(true);
    } catch (err) {
      console.warn('Sharing recovery QR failed:', err);
      Alert.alert('Could not share', 'The recovery image could not be shared.');
    } finally {
      setBusy(null);
    }
  };

  const finish = () => {
    if (requireSaved && !savedOnce) {
      Alert.alert(
        'Leave without saving?',
        'Without this QR code you will not be able to decrypt your messages on a new device.',
        [
          {text: 'Go back', style: 'cancel'},
          {text: 'Leave anyway', style: 'destructive', onPress: onDone},
        ],
      );
      return;
    }
    onDone?.();
  };

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}>
      <View style={styles.headingRow}>
        <View style={styles.headingIcon}>
          <Ionicons name="qr-code-outline" size={26} color={COLORS.brand.teal} />
        </View>
        <View style={styles.headingText}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.description}>{description}</Text>
        </View>
      </View>

      {error ? (
        <View style={styles.errorBox}>
          <Ionicons name="warning-outline" size={22} color={COLORS.brand.danger} />
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : value ? (
        <ViewShot
          ref={shotRef}
          options={{format: 'png', quality: 1, result: 'tmpfile'}}
          style={styles.captureBox}>
          <View style={styles.qrCard}>
            <QRCode
              value={value}
              size={280}
              ecl="L"
              color={COLORS.brand.ink}
              backgroundColor={COLORS.secondary.white}
              quietZone={12}
              onError={() => setError('The private key is too large to fit in one QR code.')}
              testID="recovery-qr"
            />
            <Text style={styles.captureTitle}>Tkirda recovery key</Text>
            <Text style={styles.captureHint}>Keep this image private</Text>
          </View>
        </ViewShot>
      ) : (
        <View style={styles.loadingBox}>
          <ActivityIndicator size="large" color={COLORS.brand.teal} />
          <Text style={styles.loadingText}>Building your recovery code…</Text>
        </View>
      )}

      <View style={styles.warning}>
        <Ionicons name="shield-half-outline" size={18} color={COLORS.brand.danger} />
        <Text style={styles.warningText}>
          Anyone with this image can read your messages. Store it offline and never share it
          in chats or cloud albums you do not trust.
        </Text>
      </View>

      <View style={styles.actions}>
        <TouchableOpacity
          style={[styles.action, styles.primary, (!value || busy) && styles.disabled]}
          onPress={saveToPhotos}
          disabled={!value || busy !== null}
          accessibilityLabel="Save recovery QR code to photos">
          {busy === 'save' ? (
            <ActivityIndicator color={COLORS.secondary.white} />
          ) : (
            <>
              <Ionicons name="download-outline" size={20} color={COLORS.secondary.white} />
              <Text style={styles.primaryText}>Save to Photos</Text>
            </>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.action, styles.secondary, (!value || busy) && styles.disabled]}
          onPress={share}
          disabled={!value || busy !== null}
          accessibilityLabel="Share recovery QR code">
          {busy === 'share' ? (
            <ActivityIndicator color={COLORS.brand.teal} />
          ) : (
            <>
              <Ionicons name="share-outline" size={20} color={COLORS.brand.teal} />
              <Text style={styles.secondaryText}>Share</Text>
            </>
          )}
        </TouchableOpacity>
      </View>

      {onDone ? (
        <TouchableOpacity
          style={styles.done}
          onPress={finish}
          accessibilityLabel={doneLabel}>
          <Text style={styles.doneText}>{doneLabel}</Text>
          <Ionicons name="arrow-forward" size={18} color={COLORS.brand.sub} />
        </TouchableOpacity>
      ) : null}
    </ScrollView>
  );
};

export default RecoveryKeyCard;

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
  },
  content: {
    padding: 20,
    paddingBottom: 40,
    gap: 18,
  },
  headingRow: {
    flexDirection: 'row',
    gap: 14,
    alignItems: 'flex-start',
  },
  headingIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: COLORS.brand.inputBack,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headingText: {
    flex: 1,
    gap: 6,
  },
  title: {
    ...FONTFAMILY.MONTSERRAT.sb.pt20,
    color: COLORS.brand.ink,
  },
  description: {
    ...FONTFAMILY.MONTSERRAT.reg.pt14,
    color: COLORS.brand.sub,
    lineHeight: 20,
  },
  captureBox: {
    alignSelf: 'center',
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: COLORS.secondary.white,
  },
  qrCard: {
    alignItems: 'center',
    backgroundColor: COLORS.secondary.white,
    padding: 14,
    paddingBottom: 18,
    gap: 8,
  },
  captureTitle: {
    ...FONTFAMILY.MONTSERRAT.sb.pt16,
    color: COLORS.brand.ink,
  },
  captureHint: {
    ...FONTFAMILY.POPPINS.reg.pt12,
    color: COLORS.brand.sub,
  },
  loadingBox: {
    height: 320,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    backgroundColor: COLORS.secondary.white,
    borderRadius: 20,
  },
  loadingText: {
    ...FONTFAMILY.MONTSERRAT.reg.pt14,
    color: COLORS.brand.sub,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: COLORS.secondary.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.brand.danger,
    padding: 16,
  },
  errorText: {
    flex: 1,
    ...FONTFAMILY.MONTSERRAT.reg.pt14,
    color: COLORS.brand.danger,
  },
  warning: {
    flexDirection: 'row',
    gap: 10,
    padding: 14,
    borderRadius: 14,
    backgroundColor: 'rgba(234, 0, 56, 0.08)',
  },
  warningText: {
    flex: 1,
    ...FONTFAMILY.MONTSERRAT.reg.pt12,
    color: COLORS.brand.danger,
    lineHeight: 18,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
  },
  action: {
    flex: 1,
    minHeight: 52,
    borderRadius: 26,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
  },
  primary: {
    backgroundColor: COLORS.brand.teal,
  },
  secondary: {
    backgroundColor: COLORS.secondary.white,
    borderWidth: 1,
    borderColor: COLORS.brand.inputBack,
  },
  primaryText: {
    ...FONTFAMILY.MONTSERRAT.sb.pt14,
    color: COLORS.secondary.white,
  },
  secondaryText: {
    ...FONTFAMILY.MONTSERRAT.sb.pt14,
    color: COLORS.brand.teal,
  },
  disabled: {
    opacity: 0.5,
  },
  done: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 14,
  },
  doneText: {
    ...FONTFAMILY.MONTSERRAT.sb.pt14,
    color: COLORS.brand.sub,
  },
});
