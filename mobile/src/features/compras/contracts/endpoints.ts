// Origem: backend/app/main.py (API_PREFIX="/api") + backend/app/routers/compras.py (prefix="/compras")
// + backend/app/routers/produtos.py (prefix="/produtos")
export const COMPRAS_ENDPOINTS = {
  /** POST - backend/app/routers/compras.py */
  UPLOAD_COMPROVANTE: '/api/compras/upload-comprovante',
  /** GET - backend/app/routers/compras.py */
  COMPROVANTE_DETALHE: (filename: string): string =>
    `/api/compras/comprovantes/${encodeURIComponent(filename.trim())}`,
  /** GET - backend/app/routers/compras.py */
  FORNECEDORES_SUGESTOES: '/api/compras/fornecedores/sugestoes',
  /** POST - backend/app/routers/compras.py */
  CRIAR_MANUAL: '/api/compras/manual',
  /** GET - backend/app/routers/produtos.py */
  PRODUTOS_ATIVOS: '/api/produtos?apenas_ativos=true',
  /** POST - backend/app/routers/produtos.py */
  PRODUTOS_CRIAR: '/api/produtos',
} as const;

export const COMPRA_UPLOAD_FORM_FIELD = 'file' as const;
