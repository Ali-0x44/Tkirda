# Tkirda notify server

Free Vercel serverless functions that send push notifications over Firebase
Cloud Messaging:

- `api/notify.js` — new chat message notifications.
- `api/call.js` — data-only incoming-call pushes for native ringing.

This is the free alternative to Cloud Functions when Blaze billing is not
available. Use **either** these functions **or** the Firebase Cloud Functions,
not both.

## Setup

1. Create a Firebase service account:

   Firebase Console → Project settings → Service accounts → Generate new private key.

2. Install and deploy from this folder:

   ```sh
   npm install
   npx vercel
   npx vercel --prod
   ```

3. Add the service account JSON as a Vercel environment variable named
   `FIREBASE_SERVICE_ACCOUNT`. The value is the full JSON from step 1.

   ```sh
   npx vercel env add FIREBASE_SERVICE_ACCOUNT production
   ```

   If your dashboard mangles the private key newlines, base64-encode the whole
   file instead and set `FIREBASE_SERVICE_ACCOUNT_BASE64`:

   ```sh
   # PowerShell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("service-account.json"))
   ```

4. Copy the deployed endpoints, for example:

   ```text
   https://tkirda-notify.vercel.app/api/notify
   https://tkirda-notify.vercel.app/api/call
   ```

5. Set both in the Expo app environment and restart Metro / rebuild:

   ```sh
   EXPO_PUBLIC_MESSAGE_NOTIFY_URL=https://tkirda-notify.vercel.app/api/notify
   EXPO_PUBLIC_CALL_NOTIFY_URL=https://tkirda-notify.vercel.app/api/call
   ```

## Security

- Both endpoints require a Firebase ID token (`Authorization: Bearer ...`).
- The message endpoint verifies that the authenticated user owns the message.
- The call endpoint verifies that the authenticated user created the call offer.
- Stale messages/calls are ignored.
- `pushLogs/{id}` makes delivery idempotent; Firestore rules deny client access
  to that collection.
- Never commit the service account JSON.
