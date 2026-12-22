/** Stands in for the `electron` module when tests run outside the app. */
export const app = {
  isPackaged: true,
  getPath: () => process.env.OPENBOOK_TEST_DATA!,
  getAppPath: () => process.cwd(),
};
export const safeStorage = { isEncryptionAvailable: () => false };
