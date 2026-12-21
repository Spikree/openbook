import { safeStorage } from "electron";

/**
 * API keys are encrypted with the OS credential store (Keychain on macOS,
 * DPAPI on Windows, libsecret on Linux) and only ever decrypted in the main
 * process, right before a request. They are never sent to the renderer.
 */
export function encryptSecret(plain: string): string {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error(
      "Secure key storage is not available on this system, so the key was not saved",
    );
  }
  return safeStorage.encryptString(plain).toString("base64");
}

export function decryptSecret(encrypted: string | null): string | null {
  if (!encrypted) return null;
  try {
    return safeStorage.decryptString(Buffer.from(encrypted, "base64"));
  } catch {
    return null; // keychain entry changed or unavailable — treat as missing
  }
}
