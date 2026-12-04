import type { SelectedXmlFile } from '../preview/xmlValidation';
import type { NfePreview } from '../types/nfe-preview';
import type {
  NfcScannerAction,
  NfcScannerContext,
} from './nfcScannerStateMachine';
import type {
  QrXmlConciliationResult,
  XmlKeyExtractionResult,
} from './xmlKeyExtractor';

export interface XmlConciliationFlowDeps {
  ctx: NfcScannerContext;
  getCurrentTenantId: () => number | null;
  isMounted: () => boolean;
  dispatch: (action: NfcScannerAction) => void;
  pickXmlDocument: () => Promise<{ canceled: boolean; file?: SelectedXmlFile }>;
  validateSelectedXmlFile: (
    file?: SelectedXmlFile
  ) => { valid: true; file: SelectedXmlFile } | { valid: false; message: string };
  readXmlTextFromFile: (file: SelectedXmlFile) => Promise<string>;
  extractKeyFromXmlContent: (xmlContent: string) => XmlKeyExtractionResult;
  conciliateQrWithXmlKey: (qrKey: string, xmlKey: string) => QrXmlConciliationResult;
  uploadNfeXmlPreview: (file: SelectedXmlFile) => Promise<NfePreview>;
  checkTenantIntegrity: (ctx: NfcScannerContext, currentEmpresaId: number | null) => boolean;
  mapPreviewApiErrorToState: (err: unknown) => {
    code: 'NETWORK_ERROR' | 'SERVER_ERROR' | 'SESSION_EXPIRED';
    message: string;
  };
}

/**
 * Orquestra o fluxo de seleção do XML, extração da chave, conciliação local QR × XML
 * e chamada ao endpoint de preview, garantindo revalidação multiempresa em todas as etapas assíncronas.
 */
export async function executeXmlConciliationAndPreviewFlow(
  deps: XmlConciliationFlowDeps
): Promise<void> {
  const {
    ctx,
    getCurrentTenantId,
    isMounted,
    dispatch,
    pickXmlDocument,
    validateSelectedXmlFile,
    readXmlTextFromFile,
    extractKeyFromXmlContent,
    conciliateQrWithXmlKey,
    uploadNfeXmlPreview,
    checkTenantIntegrity,
    mapPreviewApiErrorToState,
  } = deps;

  // Etapa 2: Validar integridade multiempresa antes de pickXmlDocument()
  if (!checkTenantIntegrity(ctx, getCurrentTenantId())) {
    dispatch({ type: 'TENANT_CHANGED' });
    return;
  }

  if (!ctx.validatedKeyData?.chaveAcesso) {
    return;
  }

  try {
    const pickRes = await pickXmlDocument();
    if (!isMounted() || pickRes.canceled) {
      return;
    }

    if (!checkTenantIntegrity(ctx, getCurrentTenantId())) {
      dispatch({ type: 'TENANT_CHANGED' });
      return;
    }

    const fileValidation = validateSelectedXmlFile(pickRes.file);
    if (!fileValidation.valid) {
      dispatch({ type: 'XML_INVALID', message: fileValidation.message });
      return;
    }

    // Lê conteúdo do XML para extração da chave
    const xmlString = await readXmlTextFromFile(fileValidation.file);
    if (!isMounted()) {
      return;
    }

    // Etapa 3: Validar novamente após readXmlTextFromFile()
    if (!checkTenantIntegrity(ctx, getCurrentTenantId())) {
      dispatch({ type: 'TENANT_CHANGED' });
      return;
    }

    const extraction = extractKeyFromXmlContent(xmlString);
    if (!extraction.extracted || !extraction.xmlKey) {
      dispatch({
        type: 'XML_INVALID',
        message: extraction.errorMessage ?? 'Chave de acesso não localizada no XML.',
      });
      return;
    }

    dispatch({
      type: 'XML_SELECTED_START',
      file: fileValidation.file,
      xmlKey: extraction.xmlKey,
    });

    // Validação operacional local de conciliação: CHAVE_QR === CHAVE_XML
    const conciliation = conciliateQrWithXmlKey(
      ctx.validatedKeyData.chaveAcesso,
      extraction.xmlKey
    );

    if (!conciliation.conciliated) {
      dispatch({
        type: 'CONCILIATION_MISMATCH',
        message:
          conciliation.errorMessage ??
          'O arquivo XML selecionado não corresponde ao cupom fiscal escaneado.',
      });
      return;
    }

    dispatch({ type: 'CONCILIATION_SUCCESS' });

    // Etapa 4: Validar imediatamente antes de uploadNfeXmlPreview()
    if (!checkTenantIntegrity(ctx, getCurrentTenantId())) {
      dispatch({ type: 'TENANT_CHANGED' });
      return;
    }

    dispatch({ type: 'PREVIEW_START' });
    const previewData = await uploadNfeXmlPreview(fileValidation.file);

    if (!isMounted()) {
      return;
    }

    if (!checkTenantIntegrity(ctx, getCurrentTenantId())) {
      dispatch({ type: 'TENANT_CHANGED' });
      return;
    }

    dispatch({ type: 'PREVIEW_SUCCESS', preview: previewData });
  } catch (err: unknown) {
    console.warn('[NfcScannerFlow] Erro ao processar conciliação/preview:', err);
    if (!isMounted()) {
      return;
    }

    if (!checkTenantIntegrity(ctx, getCurrentTenantId())) {
      dispatch({ type: 'TENANT_CHANGED' });
      return;
    }

    const mappedError = mapPreviewApiErrorToState(err);
    dispatch({
      type: 'PREVIEW_ERROR',
      code: mappedError.code,
      message: mappedError.message,
    });
  }
}
