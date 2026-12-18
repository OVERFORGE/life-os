/**
 * Creates a WinterCG-compliant FormData part for Expo SDK 58+ fetch,
 * falling back cleanly in Node/Jest test environments.
 */
export async function createUploadFormDataPart(
  uri: string,
  filename: string,
  mimeType: string
): Promise<Blob | { uri: string; name: string; type: string }> {
  try {
    const fsModule = await import('expo-file-system');
    const ExpoFile = (fsModule as { File?: new (uri: string) => unknown }).File;
    if (typeof ExpoFile === 'function') {
      return new ExpoFile(uri) as unknown as Blob;
    }
  } catch {
    // Fallback for Jest / non-native environments
  }
  if (typeof Blob !== 'undefined') {
    return new Blob([uri], { type: mimeType });
  }
  return { uri, name: filename, type: mimeType };
}
