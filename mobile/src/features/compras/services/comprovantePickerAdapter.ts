import * as DocumentPicker from 'expo-document-picker';
import { Platform } from 'react-native';
import type { SelectedComprovanteFile } from '../validation/comprovanteValidation';

export type PickComprovanteResult =
  | { canceled: true }
  | { canceled: false; file: SelectedComprovanteFile };

export const COMPROVANTE_PICKER_OPTIONS: DocumentPicker.DocumentPickerOptions = {
  type:
    Platform.OS === 'web'
      ? ['.jpg', '.jpeg', '.png', '.webp', '.pdf', 'image/jpeg', 'image/png', 'image/webp', 'application/pdf']
      : ['image/*', 'application/pdf', '*/*'],
  copyToCacheDirectory: Platform.OS !== 'web',
  multiple: false,
  base64: false,
};

export async function pickComprovanteDocument(): Promise<PickComprovanteResult> {
  const result = await DocumentPicker.getDocumentAsync(COMPROVANTE_PICKER_OPTIONS);

  if (result.canceled || !result.assets || result.assets.length === 0) {
    return { canceled: true };
  }

  const asset = result.assets[0];
  return {
    canceled: false,
    file: {
      name: asset.name ?? `comprovante_${Date.now()}.jpg`,
      uri: asset.uri ?? '',
      size: typeof asset.size === 'number' ? asset.size : undefined,
      mimeType: asset.mimeType,
      file: asset.file,
    },
  };
}
