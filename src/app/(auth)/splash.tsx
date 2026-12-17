import {useEffect} from 'react';
import {Image, StatusBar, StyleSheet, View} from 'react-native';
import {useRouter} from 'expo-router';

import {watchAuthState} from '@/services/authService';
import {getSignUpInProgressSync, readRecoveryPending} from '@/services/sessionService';

const SPLASH_IMAGE = require('../../../splash.png');

export default function SplashScreen() {
  const router = useRouter();

  useEffect(() => {
    let mounted = true;
    const unsubscribe = watchAuthState(user => {
      if (!user) {
        router.replace('/sign-in');
        return;
      }
      // Sign-up is still creating the keys/profile; the auth layout owns the
      // navigation once that finishes.
      if (getSignUpInProgressSync()) {
        return;
      }
      void readRecoveryPending().then(pending => {
        if (!mounted) return;
        router.replace(pending ? '/backup-key' : '/contacts');
      });
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [router]);

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />
      <Image source={SPLASH_IMAGE} style={styles.image} resizeMode="cover" />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0F4AEB',
  },
  image: {
    width: '100%',
    height: '100%',
  },
});
