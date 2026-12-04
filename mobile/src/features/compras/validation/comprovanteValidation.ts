const MAX_SIZE_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXTS: readonly string[] = ['.jpg', '.jpeg', '.png', '.webp', '.pdf'];
const ALLOWED_MIMES: readonly string[] = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
];

export interface SelectedComprovanteFile {
  name: string;
  uri: string;
  size?: number;
  mimeType?: string;
  file?: unknown;
}

export type ComprovanteValidationResult =
  | { ok: true; ext: string; tipo: 'JPG' | 'PNG' | 'WEBP' | 'PDF' }
  | { ok: false; errorMessage: string };

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

function extractExtension(filename: string): string {
  const clean = filename.trim().toLowerCase();
  const dotIdx = clean.lastIndexOf('.');
  return dotIdx >= 0 ? clean.slice(dotIdx) : '';
}

function mapExtToTipo(ext: string): 'JPG' | 'PNG' | 'WEBP' | 'PDF' {
  if (ext === '.pdf') return 'PDF';
  if (ext === '.png') return 'PNG';
  if (ext === '.webp') return 'WEBP';
  return 'JPG';
}

export function validateComprovanteFile(
  file: Pick<SelectedComprovanteFile, 'name' | 'size' | 'mimeType'>
): ComprovanteValidationResult {
  const name = (file.name || '').trim();
  if (!name) {
    return { ok: false, errorMessage: 'Selecione um arquivo de comprovante válido.' };
  }

  let ext = extractExtension(name);
  const mime = (file.mimeType || '').trim().toLowerCase();

  if (!ext && mime && MIME_TO_EXT[mime]) {
    ext = MIME_TO_EXT[mime];
  }

  const extAllowed = ALLOWED_EXTS.includes(ext);
  const mimeAllowed = !mime || ALLOWED_MIMES.includes(mime);

  if (!extAllowed || (!mimeAllowed && mime !== 'application/octet-stream')) {
    return {
      ok: false,
      errorMessage: 'Formato não suportado. Envie apenas JPG, PNG, WEBP ou PDF.',
    };
  }

  if (typeof file.size === 'number') {
    if (file.size <= 0) {
      return { ok: false, errorMessage: 'O arquivo selecionado está vazio.' };
    }
    if (file.size > MAX_SIZE_BYTES) {
      return {
        ok: false,
        errorMessage: 'O comprovante excede o limite máximo de 10 MB.',
      };
    }
  }

  return { ok: true, ext, tipo: mapExtToTipo(ext) };
}
