import {useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import {CameraView, scanFromURLAsync, useCameraPermissions} from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import {useRouter} from 'expo-router';

import COLORS from '@/AUTH/styles/colors';
import FONTFAMILY from '@/AUTH/styles/fonts';
import CustomHeader from '@/CHAT/components/CustomHeader';
import {configureMediaService} from '@/P2P/outbox';
import {saveKeys} from '@/Security/keyStore';
import {
  parseRecoveryQrValue,
  recoveryErrorMessage,
  verifyRecoveryPayload,
} from '@/Security/recovery';
import {getCurrentUser} from '@/services/authService';
import {clearRecoveryPending} from '@/services/sessionService';
import {getUser} from '@/services/userService';

export default function RestoreKeyScreen() {
  const router = useRouter();
  const [permission, requestPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const processScannedData = async (data: string) => {
    setScanning(false);
    setBusy(true);
    setError(null);

    try {
      const current = getCurrentUser();
      if (!current) throw new Error('restore_not_signed_in');

      const profile = await getUser(current.uid);
      if (!profile?.publicKey) throw new Error('restore_public_key_missing');

      const payload = parseRecoveryQrValue(data);
      await verifyRecoveryPayload(payload, current.uid, profile.publicKey);

      const keys = {public: profile.publicKey, private: payload.key};
      await saveKeys(current.uid, keys);
      await clearRecoveryPending().catch(() => {});
      await configureMediaService({myUid: current.uid, keys});

      Alert.alert(
        'Key restored',
        'Your private key is now available on this device.',
        [{text: 'Continue', onPress: () => router.replace('/contacts')}],
        {cancelable: false},
      );
    } catch (err) {
      const message =
        err instanceof Error && err.message === 'restore_not_signed_in'
          ? 'You need to sign in before restoring a key.'
          : err instanceof Error && err.message === 'restore_public_key_missing'
            ? 'Your account has no public key on the server. Contact support.'
            : recoveryErrorMessage(err);
      setError(message);
      setBusy(false);
    }
  };

  const onBarcodeScanned = ({data}: {data: string}) => {
    if (!scanning || busy) return;
    void processScannedData(data);
  };

  const pickFromLibrary = async () => {
    if (busy) return;
    setError(null);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 1,
      });
      if (result.canceled || !result.assets?.length) return;

      setScanning(false);
      setBusy(true);
      const matches = await scanFromURLAsync(result.assets[0].uri, ['qr']);
      if (!matches.length) {
        setError('No QR code was found in that image.');
        setBusy(false);
        return;
      }
      await processScannedData(matches[0].data);
    } catch {
      setError('That image could not be read. Try a clear, uncropped photo.');
      setBusy(false);
    }
  };

  const header = <CustomHeader title="Restore Key" onClick={() => router.back()} />;

  if (!permission) {
    return (
      <View style={styles.root}>
        {header}
        <View style={styles.center}>
          <ActivityIndicator size="large" color={COLORS.brand.teal} />
        </View>
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={styles.root}>
        {header}
        <View style={styles.center}>
          <View style={styles.icon}>
            <Ionicons name="camera-outline" size={38} color={COLORS.brand.teal} />
          </View>
          <Text style={styles.title}>Camera permission needed</Text>
          <Text style={styles.body}>
            Scan the recovery QR code you saved when you created your account.
          </Text>
          {permission.canAskAgain ? (
            <TouchableOpacity style={styles.primary} onPress={requestPermission}>
              <Text style={styles.primaryText}>Allow camera</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={styles.primary} onPress={() => Linking.openSettings()}>
              <Text style={styles.primaryText}>Open settings</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={styles.gallery} onPress={pickFromLibrary}>
            <Ionicons name="images-outline" size={20} color={COLORS.brand.teal} />
            <Text style={styles.galleryText}>Choose from Photos</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      {header}
      <View style={styles.cameraBox}>
        <CameraView
          style={styles.camera}
          facing="back"
          barcodeScannerSettings={{barcodeTypes: ['qr']}}
          onBarcodeScanned={scanning && !busy ? onBarcodeScanned : undefined}
        />
        <View style={styles.overlay} pointerEvents="box-none">
          <View style={styles.frame} pointerEvents="none" />
          <View style={styles.panel}>
            {busy ? (
              <>
                <ActivityIndicator color={COLORS.secondary.white} />
                <Text style={styles.panelText}>Checking your key…</Text>
              </>
            ) : error ? (
              <>
                <View style={styles.errorRow}>
                  <Ionicons name="warning-outline" size={20} color={COLORS.secondary.white} />
                  <Text style={styles.panelText}>{error}</Text>
                </View>
                <TouchableOpacity
                  style={styles.retry}
                  onPress={() => {
                    setError(null);
                    setScanning(true);
                  }}>
                  <Ionicons name="scan-outline" size={18} color={COLORS.secondary.white} />
                  <Text style={styles.retryText}>Scan again</Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                <Text style={styles.panelTitle}>Scan your recovery QR code</Text>
                <Text style={styles.panelText}>
                  Point the camera at the saved Tkirda recovery image.
                </Text>
                <TouchableOpacity style={styles.panelButton} onPress={pickFromLibrary}>
                  <Ionicons name="images-outline" size={18} color={COLORS.secondary.white} />
                  <Text style={styles.panelButtonText}>Choose from Photos</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.brand.inputBack,
  },
  cameraBox: {
    flex: 1,
  },
  camera: {
    flex: 1,
  },
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 40,
    paddingBottom: 36,
    paddingHorizontal: 24,
  },
  frame: {
    width: 260,
    height: 260,
    borderRadius: 24,
    borderWidth: 3,
    borderColor: COLORS.secondary.white,
    backgroundColor: 'transparent',
  },
  panel: {
    width: '100%',
    backgroundColor: 'rgba(0,0,0,0.72)',
    borderRadius: 18,
    padding: 18,
    gap: 10,
    alignItems: 'center',
  },
  panelTitle: {
    ...FONTFAMILY.MONTSERRAT.sb.pt16,
    color: COLORS.secondary.white,
    textAlign: 'center',
  },
  panelText: {
    ...FONTFAMILY.MONTSERRAT.reg.pt14,
    color: 'rgba(255,255,255,0.9)',
    textAlign: 'center',
    lineHeight: 20,
    flexShrink: 1,
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  retry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  retryText: {
    ...FONTFAMILY.MONTSERRAT.sb.pt14,
    color: COLORS.secondary.white,
  },
  panelButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  panelButtonText: {
    ...FONTFAMILY.MONTSERRAT.sb.pt14,
    color: COLORS.secondary.white,
  },
  gallery: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 14,
    paddingHorizontal: 18,
  },
  galleryText: {
    ...FONTFAMILY.MONTSERRAT.sb.pt14,
    color: COLORS.brand.teal,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    gap: 14,
  },
  icon: {
    width: 70,
    height: 70,
    borderRadius: 35,
    backgroundColor: COLORS.secondary.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    ...FONTFAMILY.MONTSERRAT.sb.pt20,
    color: COLORS.brand.ink,
    textAlign: 'center',
  },
  body: {
    ...FONTFAMILY.MONTSERRAT.reg.pt14,
    color: COLORS.brand.sub,
    textAlign: 'center',
    lineHeight: 20,
  },
  primary: {
    minHeight: 52,
    paddingHorizontal: 28,
    borderRadius: 26,
    backgroundColor: COLORS.brand.teal,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: {
    ...FONTFAMILY.MONTSERRAT.sb.pt16,
    color: COLORS.secondary.white,
  },
});
