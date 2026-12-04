import * as DocumentPicker from 'expo-document-picker';
import { Platform } from 'react-native';
import type { SelectedXmlFile } from './xmlValidation';

export type PickXmlResult =
  | { canceled: true }
  | { canceled: false; file: SelectedXmlFile };

// Decisão explícita de cache e tipo MIME para o seletor nativo/Web:
// - `copyToCacheDirectory: false`: evita criação de cópia adicional gerenciada pelo app em
//   `cacheDir/DocumentPicker` (Android) e `cachesDirectory/DocumentPicker` (iOS).
//   Ressalva: no iOS, o `UIDocumentPickerViewController` ainda cria cópia temporária de sistema
//   (`asCopy: true`); no Android, o envio multipart usa a URI `content://` retornada pelo provedor.
// - `base64: false`: evita carregar o conteúdo completo do XML em string base64 em memória na Web.
// - `type`: na Web restringe a `.xml`/MIME XML; no Android/iOS aceita curinga `*/*` em conjunto com
//   MIME XML porque provedores móveis frequentemente rotulam `.xml` como `application/octet-stream`
//   ou `text/plain`. A validação rigorosa da extensão `.xml` ocorre localmente em seguida.
export const NFE_PICKER_OPTIONS: DocumentPicker.DocumentPickerOptions = {
  type:
    Platform.OS === 'web'
      ? ['.xml', 'application/xml', 'text/xml']
      : ['application/xml', 'text/xml', '*/*'],
  copyToCacheDirectory: Platform.OS !== 'web',
  multiple: false,
  base64: false,
};

export async function pickXmlDocument(): Promise<PickXmlResult> {
  const result = await DocumentPicker.getDocumentAsync(NFE_PICKER_OPTIONS);

  if (result.canceled || !result.assets || result.assets.length === 0) {
    return { canceled: true };
  }

  const asset = result.assets[0];
  return {
    canceled: false,
    file: {
      name: asset.name ?? '',
      uri: asset.uri ?? '',
      size: typeof asset.size === 'number' ? asset.size : undefined,
      mimeType: asset.mimeType,
      file: asset.file,
    },
  };
}
