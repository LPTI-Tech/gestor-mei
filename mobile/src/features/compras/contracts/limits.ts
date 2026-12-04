export const MAX_COMPROVANTE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_COMPROVANTE_EXTENSIONS = [
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.pdf',
] as const;

export const ALLOWED_COMPROVANTE_MIME_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;

export const FORMAS_PAGAMENTO_COMPRA = [
  'DINHEIRO',
  'PIX',
  'BOLETO',
  'CARTAO_CREDITO',
  'CARTAO_DEBITO',
  'OUTRO',
] as const;
