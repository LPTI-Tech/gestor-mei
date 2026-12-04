import { Platform } from 'react-native';
import api from '../../../services/api';
import { NFE_ENDPOINTS, NFE_PREVIEW_FORM_FIELDS } from '../contracts/endpoints';
import { NFE_XML_MEDIA_TYPE } from '../contracts/limits';
import type { NfePreview } from '../types/nfe-preview';
import { buildPreviewFormData, type SelectedXmlFile } from './xmlValidation';

export async function uploadNfeXmlPreview(file: SelectedXmlFile): Promise<NfePreview> {
  const formData = buildPreviewFormData(file, {
    fieldName: NFE_PREVIEW_FORM_FIELDS.FILE,
    platform: Platform.OS,
    fallbackMimeType: NFE_XML_MEDIA_TYPE,
  });

  const response = await api.post<NfePreview>(NFE_ENDPOINTS.PREVIEW_XML, formData);
  return response.data;
}
