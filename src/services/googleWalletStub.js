// Stub for iOS native target (Google Wallet is not used on iOS)
export async function generateGoogleWalletPassUrl() {
  return null;
}

export async function sendGoogleWalletPushNotification() {
  return { success: false, skipped: true };
}
