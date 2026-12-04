import type {
  CameraPermissionState,
  NfcScannerState,
  NfceQrParseResult,
  ParsedNfcKey,
} from './types';
import type { SelectedXmlFile } from '../preview/xmlValidation';
import type { NfePreview } from '../types/nfe-preview';

export interface NfcScannerContext {
  state: NfcScannerState;
  permissionState: CameraPermissionState;
  empresaIdOrigem: number | null;
  cameraActive: boolean;
  scanLocked: boolean;
  scannedRawQr: string | null;
  validatedKeyData: ParsedNfcKey | null;
  selectedXmlFile: SelectedXmlFile | null;
  xmlKey: string | null;
  preview: NfePreview | null;
  errorMessage: string | null;
}

export function createInitialNfcScannerContext(empresaId: number | null): NfcScannerContext {
  return {
    state: 'IDLE',
    permissionState: 'NOT_REQUESTED',
    empresaIdOrigem: empresaId,
    cameraActive: false,
    scanLocked: false,
    scannedRawQr: null,
    validatedKeyData: null,
    selectedXmlFile: null,
    xmlKey: null,
    preview: null,
    errorMessage: null,
  };
}

/**
 * Mapeia o resultado real do hook useCameraPermissions do Expo para os estados obrigatórios da esteira.
 * PERMANENTLY_DENIED utiliza o campo canAskAgain da API real do Expo.
 */
export function mapExpoCameraPermission(permission: {
  granted: boolean;
  status?: string;
  canAskAgain?: boolean;
} | null | undefined): CameraPermissionState {
  if (!permission) {
    return 'NOT_REQUESTED';
  }

  if (permission.granted || permission.status === 'granted') {
    return 'GRANTED';
  }

  if (permission.canAskAgain === false) {
    return 'PERMANENTLY_DENIED';
  }

  return 'DENIED';
}

export const PREVIEW_NETWORK_ERROR_MESSAGE =
  'Falha de comunicação com o servidor.\nVerifique sua conexão e tente novamente.' as const;

export const PREVIEW_SERVER_ERROR_MESSAGE =
  'O servidor retornou um erro inesperado.\nTente novamente em alguns instantes.' as const;

export const PREVIEW_SESSION_EXPIRED_MESSAGE =
  'Sua sessão expirou.\nFaça login novamente para continuar.' as const;

export type NfcScannerAction =
  | { type: 'REQUEST_PERMISSION_START' }
  | { type: 'PERMISSION_RESULT'; permission: CameraPermissionState }
  | { type: 'CAMERA_READY' }
  | { type: 'START_SCANNING' }
  | { type: 'QR_SCANNED'; rawContent: string; parseResult: NfceQrParseResult }
  | { type: 'XML_SELECTED_START'; file: SelectedXmlFile; xmlKey: string }
  | { type: 'CONCILIATION_SUCCESS' }
  | { type: 'CONCILIATION_MISMATCH'; message: string }
  | { type: 'XML_INVALID'; message: string }
  | { type: 'PREVIEW_START' }
  | { type: 'PREVIEW_SUCCESS'; preview: NfePreview }
  | { type: 'PREVIEW_ERROR'; code: 'NETWORK_ERROR' | 'SERVER_ERROR' | 'SESSION_EXPIRED'; message: string }
  | { type: 'RETRY_XML_SELECTION' }
  | { type: 'RESET_FLOW'; empresaId?: number | null }
  | { type: 'TENANT_CHANGED' }
  | { type: 'RETRY_SCAN' };

export function mapPreviewApiErrorToState(err: any): {
  code: 'NETWORK_ERROR' | 'SERVER_ERROR' | 'SESSION_EXPIRED';
  message: string;
} {
  const status = err?.response?.status;
  if (status === 401) {
    return {
      code: 'SESSION_EXPIRED',
      message: PREVIEW_SESSION_EXPIRED_MESSAGE,
    };
  }
  if (typeof status === 'number' && status >= 400) {
    return {
      code: 'SERVER_ERROR',
      message: PREVIEW_SERVER_ERROR_MESSAGE,
    };
  }
  return {
    code: 'NETWORK_ERROR',
    message: PREVIEW_NETWORK_ERROR_MESSAGE,
  };
}

/**
 * Redutor determinístico da máquina de estados do scanner NFC-e.
 */
export function nfcScannerReducer(
  ctx: NfcScannerContext,
  action: NfcScannerAction
): NfcScannerContext {
  switch (action.type) {
    case 'REQUEST_PERMISSION_START':
      return {
        ...ctx,
        state: 'REQUEST_PERMISSION',
        permissionState: 'REQUESTING_PERMISSION',
        errorMessage: null,
      };

    case 'PERMISSION_RESULT':
      if (action.permission === 'GRANTED') {
        return {
          ...ctx,
          state: 'CAMERA_READY',
          permissionState: 'GRANTED',
          cameraActive: true,
          scanLocked: false,
          errorMessage: null,
        };
      }
      return {
        ...ctx,
        state: 'PERMISSION_DENIED',
        permissionState: action.permission,
        cameraActive: false,
        scanLocked: true,
        errorMessage:
          action.permission === 'PERMANENTLY_DENIED'
            ? 'Acesso à câmera foi permanentemente negado. Habilite a permissão nas configurações do seu celular.'
            : 'Permissão de câmera é necessária para escanear o QR Code da NFC-e.',
      };

    case 'CAMERA_READY':
      return {
        ...ctx,
        state: 'CAMERA_READY',
        cameraActive: true,
        scanLocked: false,
        errorMessage: null,
      };

    case 'START_SCANNING':
      return {
        ...ctx,
        state: 'SCANNING',
        cameraActive: true,
        scanLocked: false,
        errorMessage: null,
      };

    case 'QR_SCANNED': {
      // Bloqueio imediato contra leituras simultâneas ou reprocessamento contínuo
      if (ctx.scanLocked || ctx.state === 'QR_IDENTIFIED' || ctx.state === 'QR_VALIDATED') {
        return ctx;
      }

      if (!action.parseResult.success) {
        return {
          ...ctx,
          state: 'INVALID_QR',
          cameraActive: false,
          scanLocked: true,
          scannedRawQr: action.rawContent,
          validatedKeyData: null,
          errorMessage: action.parseResult.message,
        };
      }

      return {
        ...ctx,
        state: 'QR_VALIDATED',
        cameraActive: false,
        scanLocked: true,
        scannedRawQr: action.rawContent,
        validatedKeyData: action.parseResult.keyData,
        errorMessage: null,
      };
    }

    case 'XML_SELECTED_START':
      return {
        ...ctx,
        state: 'XML_SELECTED',
        selectedXmlFile: action.file,
        xmlKey: action.xmlKey,
        errorMessage: null,
      };

    case 'CONCILIATION_SUCCESS':
      return {
        ...ctx,
        state: 'CONCILIATED',
        errorMessage: null,
      };

    case 'CONCILIATION_MISMATCH':
      return {
        ...ctx,
        state: 'MISMATCH',
        errorMessage: action.message,
      };

    case 'XML_INVALID':
      return {
        ...ctx,
        state: 'INVALID_XML',
        selectedXmlFile: null,
        xmlKey: null,
        errorMessage: action.message,
      };

    case 'PREVIEW_START':
      return {
        ...ctx,
        state: 'PREVIEW',
        errorMessage: null,
      };

    case 'PREVIEW_SUCCESS': {
      if (action.preview.ja_importada) {
        return {
          ...ctx,
          state: 'DUPLICATE',
          preview: action.preview,
          errorMessage: `Esta nota fiscal já foi importada anteriormente${
            action.preview.data_importacao_previa ? ` em ${action.preview.data_importacao_previa}` : ''
          }.`,
        };
      }
      return {
        ...ctx,
        state: 'PREVIEW_READY',
        preview: action.preview,
        errorMessage: null,
      };
    }

    case 'PREVIEW_ERROR':
      return {
        ...ctx,
        state: action.code,
        errorMessage: action.message,
      };

    case 'RETRY_XML_SELECTION':
      if (!ctx.validatedKeyData) {
        return createInitialNfcScannerContext(ctx.empresaIdOrigem);
      }
      return {
        ...ctx,
        state: 'QR_VALIDATED',
        selectedXmlFile: null,
        xmlKey: null,
        errorMessage: null,
      };

    case 'RETRY_SCAN':
      return {
        ...ctx,
        state: 'CAMERA_READY',
        cameraActive: true,
        scanLocked: false,
        scannedRawQr: null,
        validatedKeyData: null,
        selectedXmlFile: null,
        xmlKey: null,
        errorMessage: null,
      };

    case 'TENANT_CHANGED':
      return {
        ...createInitialNfcScannerContext(null),
        state: 'TENANT_CHANGED',
        errorMessage: 'A empresa ativa foi alterada durante a operação. O fluxo foi reiniciado por segurança.',
      };

    case 'RESET_FLOW':
      return createInitialNfcScannerContext(
        action.empresaId !== undefined ? action.empresaId : ctx.empresaIdOrigem
      );

    default:
      return ctx;
  }
}

/**
 * Validação do contexto multiempresa.
 * Não permite que empresaIdOrigem === null ou currentEmpresaId === null funcione como liberação automática.
 * Se o tenant ativo for nulo ou divergir do congelado, retorna false para disparar TENANT_CHANGED.
 */
export function checkTenantIntegrity(
  ctx: NfcScannerContext,
  currentEmpresaId: number | null
): boolean {
  if (ctx.empresaIdOrigem === null || currentEmpresaId === null) {
    return false;
  }
  return ctx.empresaIdOrigem === currentEmpresaId;
}
