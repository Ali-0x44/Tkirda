# Tkirda

End-to-end encrypted chat, voice/video calls and peer-to-peer file transfer built with
Expo SDK 57 and React Native.

## Features

- Email/password authentication via Firebase Auth.
- RSA-2048 key pair generated on the device at sign-up.
- Public key published to Firestore; private key kept in `expo-secure-store`.
- AES-256 encrypted text messages with per-recipient RSA-wrapped keys.
- P2P media transfer over WebRTC DataChannels (files never touch Firebase).
- Voice/video calls using WebRTC with Firestore signaling.
- Private-key recovery QR code that can be saved to Photos and scanned on a new device.
- FCM message notifications with tap-to-open chat.

## Tech stack

| Area | Library |
| --- | --- |
| App / routing | Expo SDK 57, Expo Router |
| Auth / database | React Native Firebase (Auth, Firestore, Messaging) |
| Crypto | `crypto-js`, `react-native-rsa-native`, `react-native-quick-crypto`, `expo-crypto` |
| Calls / files | `react-native-webrtc` |
| Local storage | `expo-sqlite`, `expo-secure-store`, `@react-native-async-storage/async-storage` |
| Recovery QR | `react-native-qrcode-svg`, `react-native-view-shot`, `expo-camera`, `expo-media-library` |

## Project structure

```text
src/
  app/                 Expo Router routes
    (auth)/            splash, sign-in, sign-up, backup-key
    (chat)/            contacts, chat, calls, profile, security keys, recovery
  AUTH/                auth UI components, colors, fonts, dimensions
  CHAT/                chat UI components (bubbles, composer, recorder...)
  Security/            AES, RSA, hashing, key store, recovery payload
  P2P/                 WebRTC calls, signaling, data-channel transfers, outbox
  services/            Firebase, auth, chat, media, audio, files, session
  components/          shared components (recovery QR card)
  models/              Firestore data models
  types/               asset type declarations
functions/             Cloud Functions (FCM call relay)
```

## Setup

1. Install dependencies:

   ```sh
   npm install
   ```

2. Create a Firebase project and enable Email/Password auth + Firestore.

3. Download your Firebase Android config and save it as `google-services.json` at
   the repo root. This file is gitignored. Use `google-services.example.json` as a
   template if needed. Never commit real Firebase credentials.

4. Configure TURN for calls (STUN-only works on some local networks):

   ```sh
   EXPO_PUBLIC_STUN_SERVER=stun:stun.l.google.com:19302
   EXPO_PUBLIC_TURN_URL=turn:your-turn-host:3478
   EXPO_PUBLIC_TURN_USERNAME=...
   EXPO_PUBLIC_TURN_CREDENTIAL=...
   ```

5. Build the development client (required — the app uses native modules):

   ```sh
   npx expo run:android
   # or
   npx expo run:ios
   ```

   Rebuild after changing `app.config.ts` plugins (camera, media library, QR capture).

## Calls on mobile data / 4G

Receiving the call screen but never connecting usually means the WebRTC media
path cannot traverse carrier-grade NAT. STUN only discovers the public address;
it cannot relay media. A TURN server is required for calls between different
mobile networks.

1. Get TURN credentials from a provider (Metered, Cloudflare Calls, Twilio
   Network Traversal) or run your own coturn server.
2. Set the values **before building**:

   ```sh
   EXPO_PUBLIC_TURN_URL=turn:your-host:3478?transport=udp
   EXPO_PUBLIC_TURN_USERNAME=...
   EXPO_PUBLIC_TURN_CREDENTIAL=...
   ```

   If the carrier blocks UDP, use TCP:

   ```sh
   EXPO_PUBLIC_TURN_URL=turn:your-host:3478?transport=tcp
   # or TLS
   EXPO_PUBLIC_TURN_URL=turns:your-host:5349
   ```

3. Rebuild. `EXPO_PUBLIC_*` values are baked into the app; a release APK must be
   rebuilt after changing them.
4. In the device logs, check for:
   - `[call] ICE servers:` — confirm the TURN URL is present.
   - `[call] local ICE candidate: relay` — confirms a TURN relay candidate was
     gathered. If you only ever see `host`/`srflx`, TURN is not working.

The app now waits up to 15 seconds for ICE gathering and shows a TURN hint if the
call fails to connect.

## Key and recovery flow

1. At sign-up the device generates an RSA-2048 pair.
2. The public key is written to `users/{uid}.publicKey` in Firestore.
3. The private key is stored only in SecureStore and must never be sent to the server.
4. The app shows a recovery QR code and lets the user save it to Photos or share it.
5. If the key is missing on a new device, the app opens the restore screen after sign-in.
   The user can scan the saved QR with the camera or pick it from Photos.
6. Before storing a restored key, the app verifies:
   - the QR belongs to the signed-in `uid`;
   - the QR fingerprint matches the Firestore public key;
   - the private key actually matches the public key (RSA probe).
7. The QR payload is versioned JSON:

   ```json
   { "v": 1, "uid": "...", "fp": "sha256(publicKey)", "key": "-----BEGIN RSA PRIVATE KEY-----..." }
   ```

> **Security warning:** the recovery image contains the raw private key. Anyone who
> obtains it can decrypt the user's messages. Keep it offline and never store it in a
> shared album.

## Push notifications (messages and calls)

The client side is already implemented:

- On login the app registers its FCM token under `users/{uid}.pushTokens`.
- `index.js` registers the FCM background handler before Expo Router starts, so
  a killed app can be woken by a call push.
- Message taps open the sender's chat.
- Incoming call pushes start native CallKit/Telecom ringing even when the app is
  backgrounded or closed (`react-native-callkeep`, patched for New Architecture).

Choose **one** sending backend.

### A. Firebase only — Cloud Functions (recommended)

This is the Firebase-hosted backend: no external server is needed. Firebase
requires the **Blaze** plan to deploy Cloud Functions, but the free usage tier
normally covers a small app.

1. Upgrade the Firebase project to Blaze (a billing account is required).
2. Deploy the functions and rules:

   ```sh
   firebase deploy --only functions,firestore:rules
   ```

3. Leave the optional serverless URLs **unset**:

   ```sh
   # Do not set these if you want Firebase-only sending
   # EXPO_PUBLIC_MESSAGE_NOTIFY_URL=...
   # EXPO_PUBLIC_CALL_NOTIFY_URL=...
   ```

   The app then relies only on `functions/index.js`:
   - `notifyNewChatMessage` sends message notifications.
   - `relayCallOffer` sends the data-only FCM call push.

4. Rebuild the Android app once after the native ringing changes:

   ```sh
   npx expo prebuild --clean --platform android
   npx expo run:android
   ```

5. On first login, grant the phone-account and notification permissions so
   native ringing works while the app is closed.

> **Important:** there is no secure Firebase-only way to send pushes on the free
> Spark plan. The FCM device side is free, but Firestore-triggered sending
> requires Cloud Functions on Blaze. If Blaze is not possible, use the optional
> fallback below.

### B. Optional free serverless fallback (no Blaze)

The `server/` folder contains free Vercel functions that verify the caller's
Firebase ID token before sending FCM.

1. Follow `server/README.md` to deploy it and set `FIREBASE_SERVICE_ACCOUNT`.
2. Configure the Expo app with the deployed URLs:

   ```sh
   EXPO_PUBLIC_MESSAGE_NOTIFY_URL=https://your-project.vercel.app/api/notify
   EXPO_PUBLIC_CALL_NOTIFY_URL=https://your-project.vercel.app/api/call
   ```

3. Restart Metro or rebuild so the public env vars are inlined.

Do not use both backends at once or the receiver may get duplicate pushes.

## Scripts

```sh
npm start          # Expo dev server
npm run android    # build + run Android dev client
npm run ios        # build + run iOS dev client
npm run lint       # ESLint
npm run typecheck  # TypeScript
npm test           # Jest
```

## Firestore collections

- `users/{uid}` — profile + public key
- `phones/{phone}` — phone uniqueness claim
- `chats/{thread}/messages/{id}` — encrypted text messages
- `encryption/{thread}/messages/{id}` — manual encrypt/decrypt messages
- `receipts/{messageId}` — read receipts
- `callOffers/{callId}` / `callAnswers/{callId}` — call signaling
- `callEnds/{callId}` — explicit hang-up/reject marker
- `sessions/{id}` — sealed WebRTC data-channel signaling
- `presence/{uid}` — online heartbeat
- `pushLogs/{id}` — server-only idempotency records (denied to clients)

## Notes

- Native CallKit/Telecom ringing is enabled through the patched
  `react-native-callkeep` and its config plugin.
- **For testing ringing with the app closed, use a release/preview build, not the
  debug dev client.** A debug client may not have the JS bundle available when FCM
  wakes the headless handler. Build with `eas build --profile preview --platform android`
  or `npx expo run:android --variant release`.
- The in-app Firestore call signaling remains the source of truth while the app is
  running.
