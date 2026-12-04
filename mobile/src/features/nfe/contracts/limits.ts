// Origem: backend/app/utils/security_upload.py:7,108,133 e backend/app/routers/nfe.py:70,80
export const NFE_MAX_XML_SIZE_MB = 5;
export const NFE_MAX_XML_SIZE_BYTES = 5 * 1024 * 1024;

// Origem: backend/app/utils/security_upload.py:10
export const NFE_ALLOWED_XML_EXTENSIONS = ['.xml'] as const;

// Origem: backend/app/services/storage_service.py:20,329,332
export const NFE_XML_MEDIA_TYPE = 'application/xml';

// Origem: backend/app/routers/nfe.py:46
export const NFE_PREVIEW_RATE_LIMIT = '30/minute';

// Origem: backend/app/schemas/nfe.py:27,57,88 e backend/app/routers/nfe.py:149,309,584
export const NFE_DEFAULT_FATOR_CONVERSAO = 1.0;

// Origem: backend/app/schemas/nfe.py:28 e backend/app/routers/nfe.py:150,157,173,178
export const NFE_STATUS_VINCULO = {
  VINCULADO: 'VINCULADO',
  SUGESTAO: 'SUGESTAO',
  PENDENTE: 'PENDENTE',
} as const;

export type NfeStatusVinculo =
  (typeof NFE_STATUS_VINCULO)[keyof typeof NFE_STATUS_VINCULO];
