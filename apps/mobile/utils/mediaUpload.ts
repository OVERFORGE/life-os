import { fetchWithAuth } from './api';
import { createUploadFormDataPart } from './formDataFile';

export interface UploadImageUriParams {
  uri: string;
  folder: string;
  fileName?: string;
  mimeType?: string;
}

/**
 * Streams a local image file URI directly using multipart/form-data
 * instead of inflating base64 JSON strings in JavaScript memory (MOB-PRF-002).
 */
export async function uploadImageUri({
  uri,
  folder,
  fileName = 'upload.jpg',
  mimeType = 'image/jpeg',
}: UploadImageUriParams): Promise<string> {
  const formData = new FormData();
  formData.append('folder', folder);
  const filePart = await createUploadFormDataPart(uri, fileName, mimeType);
  formData.append('file', filePart as any);

  const res = await fetchWithAuth('/upload', {
    method: 'POST',
    body: formData as any,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error || `Upload failed (${res.status})`);
  }

  const data = await res.json();
  if (typeof data?.url !== 'string' || !data.url.startsWith('https://')) {
    throw new Error('Server did not return a valid HTTPS media URL.');
  }

  return data.url;
}
