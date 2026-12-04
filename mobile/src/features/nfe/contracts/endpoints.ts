// Origem: backend/app/main.py:135 (API_PREFIX="/api") + backend/app/routers/nfe.py:36 (prefix="/nfe")
// Padrão mobile: mobile/src/services/api.ts:19 (API_BASE_URL sem sufixo /api) + httpPolicy.ts:5-14
export const NFE_ENDPOINTS = {
  /** POST - backend/app/routers/nfe.py:45 */
  PREVIEW_XML: '/api/nfe/preview-xml',
  /** POST - backend/app/routers/nfe.py:233 */
  IMPORTAR: '/api/nfe/importar',
  /** GET - backend/app/routers/nfe.py:421 */
  HISTORICO: '/api/nfe/historico',
  /** GET - backend/app/routers/nfe.py:461 */
  HISTORICO_DETALHE: (nfeId: number): string => `/api/nfe/historico/${nfeId}`,
  /** GET e POST - backend/app/routers/nfe.py:524,562 */
  VINCULOS: '/api/nfe/vinculos',
  /** DELETE - backend/app/routers/nfe.py:636 */
  VINCULO_DETALHE: (vinculoId: number): string => `/api/nfe/vinculos/${vinculoId}`,
  /** GET - backend/app/routers/nfe.py:662 */
  DOWNLOAD_XML: (chaveAcesso: string): string =>
    `/api/nfe/${chaveAcesso.trim()}/download-xml`,
} as const;

// Campos multipart/form aceitos por POST /api/nfe/preview-xml (backend/app/routers/nfe.py:49-50)
export const NFE_PREVIEW_FORM_FIELDS = {
  FILE: 'file',
  XML_TEXT: 'xml_text',
} as const;
