// Custom entry so the FCM background handler is registered before Expo Router
// starts. Without this, a data-only call push may wake the app but find no
// handler when the app was killed.
const {attachBackgroundMessageHandler} = require('./src/services/pushService');

attachBackgroundMessageHandler();

require('expo-router/entry');
