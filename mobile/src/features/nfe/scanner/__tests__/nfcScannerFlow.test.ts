/// <reference types="node" />
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type * as StateMachineModule from '../nfcScannerStateMachine';
import type * as FlowModule from '../nfcScannerFlow';
import type * as XmlKeyExtractorModule from '../xmlKeyExtractor';
import type * as XmlValidationModule from '../../preview/xmlValidation';
import type { NfcScannerAction, NfcScannerContext } from '../nfcScannerStateMachine';

let sm: typeof StateMachineModule;
let flow: typeof FlowModule;
let xmlExtractor: typeof XmlKeyExtractorModule;
let xmlValidation: typeof XmlValidationModule;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const VALID_KEY_MOD65 = '35261012345678000190650010000001231123456788';
const VALID_XML = `<nfeProc><NFe><infNFe Id="NFe${VALID_KEY_MOD65}" /></NFe></nfeProc>`;

function createValidatedContext(empresaId: number | null): NfcScannerContext {
  const ctx0 = sm.createInitialNfcScannerContext(empresaId);
  return sm.nfcScannerReducer(ctx0, {
    type: 'QR_SCANNED',
    rawContent: `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}|3|1`,
    parseResult: {
      success: true,
      version: 'v3',
      mode: 'online',
      keyData: {
        chaveAcesso: VALID_KEY_MOD65,
        codigoUf: '35',
        uf: 'SP',
        aamm: '2610',
        cnpjEmitente: '12345678000190',
        modelo: '65',
        serie: '001',
        numeroNota: '000000123',
        tipoEmissao: '1',
        codigoNumerico: '12345678',
        digitoVerificador: '8',
      },
      rawChave: VALID_KEY_MOD65,
      tipoAmbiente: '1',
      numeroCampos: 3,
    },
  });
}

function runWithReducer(initialCtx: NfcScannerContext) {
  let current = initialCtx;
  const actions: NfcScannerAction[] = [];
  const dispatch = (action: NfcScannerAction) => {
    actions.push(action);
    current = sm.nfcScannerReducer(current, action);
  };
  return {
    getCtx: () => current,
    actions,
    dispatch,
  };
}

describe('MOBILE-QR-03-A-R1-CORR: Testes de Integração da Tela e Fluxo NFC-e', () => {
  before(async () => {
    sm = (await import(
      new URL('../nfcScannerStateMachine.ts', import.meta.url).href
    )) as typeof StateMachineModule;
    flow = (await import(
      new URL('../nfcScannerFlow.ts', import.meta.url).href
    )) as typeof FlowModule;
    xmlExtractor = (await import(
      new URL('../xmlKeyExtractor.ts', import.meta.url).href
    )) as typeof XmlKeyExtractorModule;
    xmlValidation = (await import(
      new URL('../../preview/xmlValidation.ts', import.meta.url).href
    )) as typeof XmlValidationModule;
  });

  function buildCommonDeps() {
    return {
      validateSelectedXmlFile: (file?: any) =>
        xmlValidation.validateSelectedXmlFile(file, {
          maxSizeBytes: 5 * 1024 * 1024,
          allowedExtensions: ['.xml'],
        }),
      extractKeyFromXmlContent: xmlExtractor.extractKeyFromXmlContent,
      conciliateQrWithXmlKey: xmlExtractor.conciliateQrWithXmlKey,
      checkTenantIntegrity: sm.checkTenantIntegrity,
      mapPreviewApiErrorToState: sm.mapPreviewApiErrorToState,
    };
  }

  it('1. NETWORK_ERROR exibe mensagem exata, não faz retry automático e permite recuperação manual', async () => {
    const store = runWithReducer(createValidatedContext(1));
    let uploadCalls = 0;

    await flow.executeXmlConciliationAndPreviewFlow({
      ...buildCommonDeps(),
      ctx: store.getCtx(),
      getCurrentTenantId: () => 1,
      isMounted: () => true,
      dispatch: store.dispatch,
      pickXmlDocument: async () => ({
        canceled: false,
        file: { name: 'cupom.xml', uri: 'file://cupom.xml', size: 1200 },
      }),
      readXmlTextFromFile: async () => VALID_XML,
      uploadNfeXmlPreview: async () => {
        uploadCalls++;
        throw new Error('Network Error');
      },
    });

    assert.equal(uploadCalls, 1);
    assert.equal(store.getCtx().state, 'NETWORK_ERROR');
    assert.equal(store.getCtx().errorMessage, sm.PREVIEW_NETWORK_ERROR_MESSAGE);

    // Recuperação manual: Tentar novamente retorna para QR_VALIDATED sem apagar a chave validada
    store.dispatch({ type: 'RETRY_XML_SELECTION' });
    assert.equal(store.getCtx().state, 'QR_VALIDATED');
    assert.equal(store.getCtx().validatedKeyData?.chaveAcesso, VALID_KEY_MOD65);
    assert.equal(store.getCtx().errorMessage, null);
  });

  it('2. SERVER_ERROR exibe mensagem exata e permite reinício correto do fluxo', async () => {
    const store = runWithReducer(createValidatedContext(1));

    await flow.executeXmlConciliationAndPreviewFlow({
      ...buildCommonDeps(),
      ctx: store.getCtx(),
      getCurrentTenantId: () => 1,
      isMounted: () => true,
      dispatch: store.dispatch,
      pickXmlDocument: async () => ({
        canceled: false,
        file: { name: 'cupom.xml', uri: 'file://cupom.xml', size: 1200 },
      }),
      readXmlTextFromFile: async () => VALID_XML,
      uploadNfeXmlPreview: async () => {
        const err: any = new Error('Internal Server Error');
        err.response = { status: 500 };
        throw err;
      },
    });

    assert.equal(store.getCtx().state, 'SERVER_ERROR');
    assert.equal(store.getCtx().errorMessage, sm.PREVIEW_SERVER_ERROR_MESSAGE);

    // Reinício completo do fluxo
    store.dispatch({ type: 'RESET_FLOW', empresaId: 1 });
    assert.equal(store.getCtx().state, 'IDLE');
    assert.equal(store.getCtx().validatedKeyData, null);
    assert.equal(store.getCtx().empresaIdOrigem, 1);
  });

  it('3. SESSION_EXPIRED (401) exibe mensagem exata e permite reinício do fluxo', async () => {
    const store = runWithReducer(createValidatedContext(1));

    await flow.executeXmlConciliationAndPreviewFlow({
      ...buildCommonDeps(),
      ctx: store.getCtx(),
      getCurrentTenantId: () => 1,
      isMounted: () => true,
      dispatch: store.dispatch,
      pickXmlDocument: async () => ({
        canceled: false,
        file: { name: 'cupom.xml', uri: 'file://cupom.xml', size: 1200 },
      }),
      readXmlTextFromFile: async () => VALID_XML,
      uploadNfeXmlPreview: async () => {
        const err: any = new Error('Unauthorized');
        err.response = { status: 401 };
        throw err;
      },
    });

    assert.equal(store.getCtx().state, 'SESSION_EXPIRED');
    assert.equal(store.getCtx().errorMessage, sm.PREVIEW_SESSION_EXPIRED_MESSAGE);

    store.dispatch({ type: 'RESET_FLOW', empresaId: 1 });
    assert.equal(store.getCtx().state, 'IDLE');
  });

  it('4. TENANT_CHANGED bloqueia antes de pickXmlDocument, após readXmlTextFromFile e antes de uploadNfeXmlPreview', async () => {
    // 4a. empresaIdOrigem nulo
    const storeNull = runWithReducer(createValidatedContext(null));
    let pickCalled = false;
    await flow.executeXmlConciliationAndPreviewFlow({
      ...buildCommonDeps(),
      ctx: storeNull.getCtx(),
      getCurrentTenantId: () => 1,
      isMounted: () => true,
      dispatch: storeNull.dispatch,
      pickXmlDocument: async () => {
        pickCalled = true;
        return { canceled: true };
      },
      readXmlTextFromFile: async () => VALID_XML,
      uploadNfeXmlPreview: async () => {
        throw new Error('Não deve chamar');
      },
    });
    assert.equal(pickCalled, false);
    assert.equal(storeNull.getCtx().state, 'TENANT_CHANGED');

    // 4b. Troca de empresa após readXmlTextFromFile (antes de uploadNfeXmlPreview)
    let activeTenant = 1;
    let uploadCalled = false;
    const storeSwap = runWithReducer(createValidatedContext(1));
    await flow.executeXmlConciliationAndPreviewFlow({
      ...buildCommonDeps(),
      ctx: storeSwap.getCtx(),
      getCurrentTenantId: () => activeTenant,
      isMounted: () => true,
      dispatch: storeSwap.dispatch,
      pickXmlDocument: async () => ({
        canceled: false,
        file: { name: 'cupom.xml', uri: 'file://cupom.xml', size: 1200 },
      }),
      readXmlTextFromFile: async () => {
        activeTenant = 2; // empresa trocada durante leitura do arquivo
        return VALID_XML;
      },
      uploadNfeXmlPreview: async () => {
        uploadCalled = true;
        throw new Error('Não deve chamar');
      },
    });
    assert.equal(uploadCalled, false);
    assert.equal(storeSwap.getCtx().state, 'TENANT_CHANGED');
    assert.equal(storeSwap.getCtx().validatedKeyData, null);
  });

  it('5. NfcScannerScreen.tsx renderiza os estados de erro do preview e não contém referências proibidas', () => {
    const screenPath = path.resolve(__dirname, '../../screens/NfcScannerScreen.tsx');
    const source = fs.readFileSync(screenPath, 'utf8');

    assert.ok(source.includes("ctx.state === 'NETWORK_ERROR'"));
    assert.ok(source.includes("ctx.state === 'SERVER_ERROR'"));
    assert.ok(source.includes("ctx.state === 'SESSION_EXPIRED'"));
    assert.ok(source.includes("ctx.state === 'TENANT_CHANGED'"));
    assert.ok(source.includes('PREVIEW_NETWORK_ERROR_MESSAGE'));
    assert.ok(source.includes('PREVIEW_SERVER_ERROR_MESSAGE'));
    assert.ok(source.includes('PREVIEW_SESSION_EXPIRED_MESSAGE'));
    assert.ok(source.includes('Tentar novamente'));
    assert.ok(source.includes('Reiniciar fluxo'));
    assert.ok(source.includes('Ir para Login'));

    assert.equal(source.includes('/api/nfe/importar'), false);
    assert.equal(source.includes('/api/nfe/vinculos'), false);
  });
});
