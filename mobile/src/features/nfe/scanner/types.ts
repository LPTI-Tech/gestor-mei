/**
 * Tipos e contratos da esteira de Scanner, Validação e Conciliação NFC-e.
 * Referências normativas:
 * - Manual de Padrões Técnicos do DANFE-NFC-e e QR Code v5.0 (NT 2016.002)
 * - Manual de Padrões Técnicos do DANFE-NFC-e e QR Code v6.0 (NT 2025.001)
 * - Etapas MOBILE-QR-01, MOBILE-QR-01-R1, MOBILE-QR-02-SPEC, MOBILE-QR-02-R1 e MOBILE-QR-02-R2.
 */

export const MODELO_55_ERROR_MESSAGE =
  'Este documento pertence a uma NF-e (modelo 55). Utilize o fluxo tradicional de importação XML.' as const;

export type CameraPermissionState =
  | 'NOT_REQUESTED'
  | 'REQUESTING_PERMISSION'
  | 'GRANTED'
  | 'DENIED'
  | 'PERMANENTLY_DENIED'
  | 'CAMERA_UNAVAILABLE'
  | 'CAMERA_ERROR'
  | 'CANCELLED';

export type NfcScannerMainState =
  | 'IDLE'
  | 'REQUEST_PERMISSION'
  | 'CAMERA_READY'
  | 'SCANNING'
  | 'QR_IDENTIFIED'
  | 'QR_VALIDATED'
  | 'XML_SELECTED'
  | 'CONCILIATED'
  | 'PREVIEW'
  | 'PREVIEW_READY';

export type NfcScannerExceptionState =
  | 'PERMISSION_DENIED'
  | 'INVALID_QR'
  | 'INVALID_XML'
  | 'MISMATCH'
  | 'DUPLICATE'
  | 'SESSION_EXPIRED'
  | 'NETWORK_ERROR'
  | 'SERVER_ERROR'
  | 'TENANT_CHANGED';

/**
 * IMPORT_UNCERTAIN: Registrado exclusivamente como enum/tipo arquitetural.
 * Conforme Section 17 do MOBILE-QR-03-A, é estritamente proibido implementar
 * lógica de reconciliação ou importação nesta etapa.
 */
export type NfcScannerArchitecturalState = 'IMPORT_UNCERTAIN';

export type NfcScannerState =
  | NfcScannerMainState
  | NfcScannerExceptionState
  | NfcScannerArchitecturalState;

export type QrVersion = 'v1' | 'v2' | 'v3';
export type QrEmissionMode = 'online' | 'offline';

export interface ParsedNfcKey {
  chaveAcesso: string;
  codigoUf: string;
  uf: string;
  aamm: string;
  cnpjEmitente: string;
  modelo: '65';
  serie: string;
  numeroNota: string;
  tipoEmissao: string;
  codigoNumerico: string;
  digitoVerificador: string;
}

export interface NfceQrParseSuccess {
  success: true;
  version: QrVersion;
  mode: QrEmissionMode;
  keyData: ParsedNfcKey;
  rawChave: string;
  tipoAmbiente: '1' | '2';
  numeroCampos: number;
}

export type NfceQrErrorCode =
  | 'EMPTY_QR'
  | 'INVALID_QR'
  | 'MALFORMED_STRUCTURE'
  | 'MISSING_REQUIRED_FIELD'
  | 'INVALID_UF'
  | 'INVALID_KEY_LENGTH'
  | 'INVALID_KEY_CHARACTERS'
  | 'INVALID_MODEL_55'
  | 'INVALID_MODEL_OTHER'
  | 'INVALID_CHECK_DIGIT'
  | 'UNEXPECTED_CONTENT';

export interface NfceQrParseError {
  success: false;
  code: NfceQrErrorCode;
  message: string;
  isModel55?: boolean;
}

export type NfceQrParseResult = NfceQrParseSuccess | NfceQrParseError;
