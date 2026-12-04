import type { NfePreview } from '../types/nfe-preview';

export const NFE_PREVIEW_PERMANENT_NOTICE =
  'Esta NF-e está em modo de visualização. Ela ainda não foi importada para o Gestor MEI por esta operação.' as const;

export const DEFAULT_MAX_XML_SIZE_BYTES = 5 * 1024 * 1024;
export const DEFAULT_ALLOWED_XML_EXTENSIONS = ['.xml'] as const;
export const DEFAULT_XML_MIME_TYPE = 'application/xml';

export interface SelectedXmlFile {
  name: string;
  uri: string;
  size?: number;
  mimeType?: string;
  file?: unknown;
}

export type XmlValidationErrorCode =
  | 'INVALID_NAME'
  | 'INVALID_URI'
  | 'INVALID_EXTENSION'
  | 'INVALID_SIZE'
  | 'FILE_TOO_LARGE';

export type XmlValidationResult =
  | {
      valid: true;
      file: SelectedXmlFile;
      sizeValidatedLocally: boolean;
    }
  | {
      valid: false;
      code: XmlValidationErrorCode;
      message: string;
    };

export type NfePreviewStatus = 'idle' | 'selected' | 'loading' | 'success' | 'error';

export interface NfePreviewState {
  status: NfePreviewStatus;
  selectedFile: SelectedXmlFile | null;
  sizeValidatedLocally: boolean;
  preview: NfePreview | null;
  errorMessage: string | null;
}

export interface NativeUploadFilePart {
  uri: string;
  name: string;
  type: string;
}

export interface FormDataLike {
  append(name: string, value: any): void;
}

export interface ValidateXmlOptions {
  maxSizeBytes?: number;
  allowedExtensions?: readonly string[];
}

export interface BuildPreviewFormDataOptions<T extends FormDataLike> {
  fieldName?: string;
  platform?: string;
  fallbackMimeType?: string;
  createFormData?: () => T;
}

export interface PreviewNoticeViewModel {
  permanentNotice: typeof NFE_PREVIEW_PERMANENT_NOTICE;
  showAlreadyImportedWarning: boolean;
  priorImportDate: string | null;
  recipientWarning: boolean;
}

export type PreviewCoordinatorRunResult =
  | { ignored: true; reason: 'IN_FLIGHT' | 'STALE_REQUEST' }
  | { ignored: false; ok: true; preview: NfePreview }
  | { ignored: false; ok: false; error: unknown };

export function hasValidXmlExtension(
  fileName: string,
  allowedExtensions: readonly string[] = DEFAULT_ALLOWED_XML_EXTENSIONS
): boolean {
  const normalizedName = typeof fileName === 'string' ? fileName.trim().toLowerCase() : '';
  if (!normalizedName) {
    return false;
  }

  return allowedExtensions.some((ext) => {
    const normalizedExt = ext.trim().toLowerCase();
    return normalizedExt.length > 0 && normalizedName.length > normalizedExt.length && normalizedName.endsWith(normalizedExt);
  });
}

export function validateSelectedXmlFile(
  asset: Partial<SelectedXmlFile> | null | undefined,
  options: ValidateXmlOptions = {}
): XmlValidationResult {
  const maxSizeBytes = options.maxSizeBytes ?? DEFAULT_MAX_XML_SIZE_BYTES;
  const allowedExtensions = options.allowedExtensions ?? DEFAULT_ALLOWED_XML_EXTENSIONS;

  const rawName = typeof asset?.name === 'string' ? asset.name.trim() : '';
  if (!rawName) {
    return {
      valid: false,
      code: 'INVALID_NAME',
      message: 'Não foi possível identificar o nome do arquivo selecionado.',
    };
  }

  const rawUri = typeof asset?.uri === 'string' ? asset.uri.trim() : '';
  if (!rawUri) {
    return {
      valid: false,
      code: 'INVALID_URI',
      message: 'Não foi possível acessar o endereço do arquivo selecionado.',
    };
  }

  if (!hasValidXmlExtension(rawName, allowedExtensions)) {
    return {
      valid: false,
      code: 'INVALID_EXTENSION',
      message: 'Arquivo inválido. Selecione um arquivo com extensão .xml.',
    };
  }

  const normalizedFile: SelectedXmlFile = {
    name: rawName,
    uri: rawUri,
    mimeType: typeof asset?.mimeType === 'string' && asset.mimeType.trim() ? asset.mimeType.trim() : undefined,
    file: asset?.file,
  };

  if (asset?.size === undefined || asset?.size === null) {
    return {
      valid: true,
      file: normalizedFile,
      sizeValidatedLocally: false,
    };
  }

  if (typeof asset.size !== 'number' || !Number.isFinite(asset.size) || asset.size < 0) {
    return {
      valid: false,
      code: 'INVALID_SIZE',
      message: 'O tamanho do arquivo informado pelo dispositivo é inválido.',
    };
  }

  if (asset.size > maxSizeBytes) {
    return {
      valid: false,
      code: 'FILE_TOO_LARGE',
      message: 'O arquivo selecionado ultrapassa o limite máximo de 5 MB (5.242.880 bytes).',
    };
  }

  return {
    valid: true,
    file: {
      ...normalizedFile,
      size: asset.size,
    },
    sizeValidatedLocally: true,
  };
}

export function formatFileSize(size?: number | null): string {
  if (size === undefined || size === null || typeof size !== 'number' || !Number.isFinite(size) || size < 0) {
    return 'Tamanho não informado pelo dispositivo';
  }

  if (size < 1024) {
    return `${Math.round(size)} B`;
  }

  if (size < 1024 * 1024) {
    return `${(size / 1024).toFixed(1).replace('.', ',')} KB`;
  }

  return `${(size / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;
}

export function buildPreviewFormData<T extends FormDataLike = FormData>(
  file: SelectedXmlFile,
  options: BuildPreviewFormDataOptions<T> = {}
): T {
  const fieldName = options.fieldName ?? 'file';
  const platform = options.platform ?? 'android';
  const fallbackMimeType = options.fallbackMimeType ?? DEFAULT_XML_MIME_TYPE;
  const createFormData = options.createFormData ?? (() => new FormData() as unknown as T);
  const formData = createFormData();

  if (platform === 'web') {
    if (file.file === undefined || file.file === null) {
      throw new Error('Não foi possível acessar o arquivo selecionado no navegador. Selecione o XML novamente.');
    }
    formData.append(fieldName, file.file);
    return formData;
  }

  const trimmedUri = typeof file.uri === 'string' ? file.uri.trim() : '';
  const trimmedName = typeof file.name === 'string' ? file.name.trim() : '';
  if (!trimmedUri || !trimmedName) {
    throw new Error('Dados do arquivo XML indisponíveis para envio.');
  }

  const nativePart: NativeUploadFilePart = {
    uri: trimmedUri,
    name: trimmedName,
    type: file.mimeType && file.mimeType.trim() ? file.mimeType.trim() : fallbackMimeType,
  };

  formData.append(fieldName, nativePart);
  return formData;
}

export function createInitialPreviewState(): NfePreviewState {
  return {
    status: 'idle',
    selectedFile: null,
    sizeValidatedLocally: false,
    preview: null,
    errorMessage: null,
  };
}

export function applyPickerCancelState(state: NfePreviewState): NfePreviewState {
  return state;
}

export function applySelectedFileValidation(
  _previousState: NfePreviewState,
  result: XmlValidationResult
): NfePreviewState {
  if (!result.valid) {
    return {
      status: 'error',
      selectedFile: null,
      sizeValidatedLocally: false,
      preview: null,
      errorMessage: result.message,
    };
  }

  return {
    status: 'selected',
    selectedFile: result.file,
    sizeValidatedLocally: result.sizeValidatedLocally,
    preview: null,
    errorMessage: null,
  };
}

export function startPreviewRequestState(state: NfePreviewState): {
  allowed: boolean;
  nextState: NfePreviewState;
} {
  if (state.status === 'loading' || !state.selectedFile) {
    return {
      allowed: false,
      nextState: state,
    };
  }

  return {
    allowed: true,
    nextState: {
      ...state,
      status: 'loading',
      preview: null,
      errorMessage: null,
    },
  };
}

export function applyPreviewSuccessState(
  state: NfePreviewState,
  preview: NfePreview
): NfePreviewState {
  return {
    ...state,
    status: 'success',
    preview,
    errorMessage: null,
  };
}

export function applyPreviewErrorState(
  state: NfePreviewState,
  errorMessage: string
): NfePreviewState {
  return {
    ...state,
    status: 'error',
    preview: null,
    errorMessage,
  };
}

export function createPreviewUploadCoordinator(
  uploadFn: (file: SelectedXmlFile) => Promise<NfePreview>
) {
  let inFlight = false;
  let requestSeq = 0;

  return {
    isInFlight: (): boolean => inFlight,
    invalidate: (): void => {
      requestSeq += 1;
      inFlight = false;
    },
    run: async (file: SelectedXmlFile): Promise<PreviewCoordinatorRunResult> => {
      if (inFlight) {
        return { ignored: true, reason: 'IN_FLIGHT' };
      }

      inFlight = true;
      const mySeq = ++requestSeq;

      try {
        const preview = await uploadFn(file);
        if (mySeq !== requestSeq) {
          return { ignored: true, reason: 'STALE_REQUEST' };
        }
        return { ignored: false, ok: true, preview };
      } catch (error) {
        if (mySeq !== requestSeq) {
          return { ignored: true, reason: 'STALE_REQUEST' };
        }
        return { ignored: false, ok: false, error };
      } finally {
        if (mySeq === requestSeq) {
          inFlight = false;
        }
      }
    },
  };
}

function parseRetryAfter(headers?: Record<string, unknown>, nowMs: number = Date.now()): number {
  if (!headers) {
    return 60;
  }

  const rawValue = headers['Retry-After'] ?? headers['retry-after'];
  if (typeof rawValue === 'number' && Number.isFinite(rawValue) && rawValue > 0) {
    return Math.ceil(rawValue);
  }

  if (typeof rawValue === 'string') {
    const trimmed = rawValue.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number.parseInt(trimmed, 10);
      if (parsed > 0) {
        return parsed;
      }
    }

    const parsedDateMs = Date.parse(trimmed);
    if (!Number.isNaN(parsedDateMs)) {
      const diffSeconds = Math.ceil((parsedDateMs - nowMs) / 1000);
      if (diffSeconds > 0) {
        return diffSeconds;
      }
    }
  }

  return 60;
}

function extractFastApiDetail(detail: unknown): string | null {
  if (typeof detail === 'string' && detail.trim()) {
    return detail.trim();
  }

  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) => {
        if (item && typeof item === 'object' && 'msg' in item && typeof (item as { msg?: unknown }).msg === 'string') {
          return (item as { msg: string }).msg.trim();
        }
        return '';
      })
      .filter(Boolean);

    if (messages.length > 0) {
      return messages.join('; ');
    }
  }

  return null;
}

export function formatPreviewApiError(
  err: any,
  fallbackMessage = 'Não foi possível processar o preview da NF-e.'
): string {
  if (err?.code === 'ECONNABORTED' || (typeof err?.message === 'string' && err.message.toLowerCase().includes('timeout'))) {
    return 'Tempo limite esgotado ao enviar o XML. Verifique sua conexão e tente novamente.';
  }

  if (!err?.response) {
    const errRecord = err && typeof err === 'object' ? (err as { isAxiosError?: unknown; request?: unknown }) : null;
    if (err instanceof Error && err.message.trim() && !errRecord?.isAxiosError && !errRecord?.request) {
      return err.message.trim();
    }
    return 'Erro de conexão com o servidor. Verifique sua internet e tente novamente.';
  }

  const status: number | undefined = err.response.status;
  const data = err.response.data;
  const detailText = extractFastApiDetail(data?.detail);

  if (status === 429) {
    const retrySeconds = parseRetryAfter(err.response.headers);
    return `Limite de requisições excedido. Aguarde ${retrySeconds} segundos antes de tentar novamente.`;
  }

  if (status === 413) {
    return detailText ?? 'O arquivo XML ultrapassa o limite máximo de 5 MB permitido pelo servidor.';
  }

  if (status === 422) {
    return detailText ?? 'Dados inválidos no envio do arquivo XML (HTTP 422).';
  }

  if (status === 401) {
    return detailText ?? 'Sessão expirada. Faça login novamente.';
  }

  if (status === 403) {
    return detailText ?? 'Acesso não autorizado para esta operação.';
  }

  if (detailText) {
    return detailText;
  }

  if (typeof data?.message === 'string' && data.message.trim()) {
    return data.message.trim();
  }

  return fallbackMessage;
}

export function getPreviewNoticeViewModel(preview: NfePreview): PreviewNoticeViewModel {
  return {
    permanentNotice: NFE_PREVIEW_PERMANENT_NOTICE,
    showAlreadyImportedWarning: Boolean(preview.ja_importada),
    priorImportDate: preview.data_importacao_previa ?? null,
    recipientWarning: preview.destinatario_valido === false,
  };
}

export function getStatusVinculoLabel(status?: string | null): string {
  if (!status || !status.trim()) {
    return 'Não informado';
  }

  switch (status.trim().toUpperCase()) {
    case 'VINCULADO':
      return 'Vinculado';
    case 'SUGESTAO':
      return 'Sugestão';
    case 'PENDENTE':
      return 'Pendente';
    default:
      return status.trim();
  }
}
