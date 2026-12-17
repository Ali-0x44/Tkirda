import {Redirect, Stack, usePathname} from 'expo-router';
import {useEffect, useState} from 'react';

import type {AuthUser} from '@/services/authService';
import {watchAuthState} from '@/services/authService';
import {
  getRecoveryPendingSync,
  getSignUpInProgressSync,
  readRecoveryPending,
  subscribeRecoveryPending,
  subscribeSignUpInProgress,
} from '@/services/sessionService';

export default function AuthLayout() {
  const [user, setUser] = useState<AuthUser | null | undefined>(undefined);
  const [recoveryPending, setRecoveryPending] = useState<boolean | null>(() =>
    getRecoveryPendingSync(),
  );
  const [signUpInProgress, setSignUpInProgress] = useState<boolean>(() =>
    getSignUpInProgressSync(),
  );
  const pathname = usePathname();

  useEffect(() => watchAuthState(setUser), []);

  useEffect(() => {
    let mounted = true;
    void readRecoveryPending().then(pending => {
      if (mounted) setRecoveryPending(pending);
    });
    const unsubscribeRecovery = subscribeRecoveryPending(setRecoveryPending);
    const unsubscribeSignUp = subscribeSignUpInProgress(setSignUpInProgress);
    return () => {
      mounted = false;
      unsubscribeRecovery();
      unsubscribeSignUp();
    };
  }, []);

  const authStack = (
    <Stack screenOptions={{headerShown: false}}>
      <Stack.Screen name="splash" />
      <Stack.Screen name="sign-in" />
      <Stack.Screen name="sign-up" />
      <Stack.Screen name="backup-key" />
    </Stack>
  );

  // Render the auth stack (usually the splash screen) instead of a blank view
  // while auth/AsyncStorage are still loading.
  if (user === undefined || recoveryPending === null) {
    return authStack;
  }

  // Keep the sign-up screen (and its loader) mounted until key generation and
  // profile creation finish. Redirecting here too early was causing the
  // backup/contacts navigation loop and repeated auth work.
  if (signUpInProgress) {
    return authStack;
  }

  if (user) {
    if (recoveryPending) {
      // Never redirect to the screen we are already on: that is what produced
      // the flashing loop on the backup screen.
      if (pathname === '/backup-key') {
        return authStack;
      }
      return <Redirect href="/backup-key" />;
    }
    return <Redirect href="/contacts" />;
  }

  return authStack;
}
