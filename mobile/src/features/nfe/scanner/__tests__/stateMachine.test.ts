/// <reference types="node" />
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type * as StateMachineModule from '../nfcScannerStateMachine';

let sm: typeof StateMachineModule;

const VALID_KEY_MOD65 = '35261012345678000190650010000001231123456788';

describe('MOBILE-QR-03-A: Testes da Máquina de Estados e Controle de Câmera', () => {
  before(async () => {
    sm = (await import(
      new URL('../nfcScannerStateMachine.ts', import.meta.url).href
    )) as typeof StateMachineModule;
  });

  it('1. Estado inicial é IDLE com câmera inativa e sem bloqueio', () => {
    const ctx = sm.createInitialNfcScannerContext(1);
    assert.equal(ctx.state, 'IDLE');
    assert.equal(ctx.cameraActive, false);
    assert.equal(ctx.scanLocked, false);
    assert.equal(ctx.empresaIdOrigem, 1);
  });

  it('2. Permissão de câmera concedida transiciona para CAMERA_READY com câmera ativa', () => {
    const ctx0 = sm.createInitialNfcScannerContext(1);
    const ctx1 = sm.nfcScannerReducer(ctx0, { type: 'REQUEST_PERMISSION_START' });
    assert.equal(ctx1.state, 'REQUEST_PERMISSION');

    const ctx2 = sm.nfcScannerReducer(ctx1, { type: 'PERMISSION_RESULT', permission: 'GRANTED' });
    assert.equal(ctx2.state, 'CAMERA_READY');
    assert.equal(ctx2.cameraActive, true);
    assert.equal(ctx2.scanLocked, false);
  });

  it('3. Permissão de câmera negada (inclusive PERMANENTLY_DENIED) transiciona para PERMISSION_DENIED', () => {
    const ctx0 = sm.createInitialNfcScannerContext(1);
    const ctxDenied = sm.nfcScannerReducer(ctx0, { type: 'PERMISSION_RESULT', permission: 'DENIED' });
    assert.equal(ctxDenied.state, 'PERMISSION_DENIED');
    assert.equal(ctxDenied.cameraActive, false);

    const ctxPermDenied = sm.nfcScannerReducer(ctx0, {
      type: 'PERMISSION_RESULT',
      permission: 'PERMANENTLY_DENIED',
    });
    assert.equal(ctxPermDenied.state, 'PERMISSION_DENIED');
    assert.ok(ctxPermDenied.errorMessage?.includes('permanentemente negado'));
  });

  it('4. Leitura de QR válido transiciona para QR_VALIDATED e desativa câmera imediatamente', () => {
    const ctx0 = sm.createInitialNfcScannerContext(1);
    const ctxReady = sm.nfcScannerReducer(ctx0, { type: 'PERMISSION_RESULT', permission: 'GRANTED' });

    const parseResult: any = {
      success: true,
      version: 'v2',
      mode: 'online',
      keyData: { chaveAcesso: VALID_KEY_MOD65, modelo: '65', uf: 'SP' },
      rawChave: VALID_KEY_MOD65,
      tipoAmbiente: '1',
      numeroCampos: 5,
    };

    const ctxScanned = sm.nfcScannerReducer(ctxReady, {
      type: 'QR_SCANNED',
      rawContent: 'https://sefaz.sp.gov.br/qrcode?p=...',
      parseResult,
    });

    assert.equal(ctxScanned.state, 'QR_VALIDATED');
    assert.equal(ctxScanned.cameraActive, false);
    assert.equal(ctxScanned.scanLocked, true);
    assert.equal(ctxScanned.validatedKeyData?.chaveAcesso, VALID_KEY_MOD65);

    // Tentativa de leitura subsequente quando travado deve ser ignorada
    const ctxSubsequent = sm.nfcScannerReducer(ctxScanned, {
      type: 'QR_SCANNED',
      rawContent: 'outro_qr',
      parseResult: { success: false, code: 'INVALID_QR', message: 'outro' },
    });
    assert.equal(ctxSubsequent.state, 'QR_VALIDATED');
    assert.equal(ctxSubsequent.validatedKeyData?.chaveAcesso, VALID_KEY_MOD65);
  });

  it('5. Leitura de QR inválido transiciona para INVALID_QR com mensagem de erro', () => {
    const ctx0 = sm.createInitialNfcScannerContext(1);
    const ctxReady = sm.nfcScannerReducer(ctx0, { type: 'PERMISSION_RESULT', permission: 'GRANTED' });

    const ctxInvalid = sm.nfcScannerReducer(ctxReady, {
      type: 'QR_SCANNED',
      rawContent: 'invalido',
      parseResult: { success: false, code: 'INVALID_QR', message: 'QR Code inválido.' },
    });

    assert.equal(ctxInvalid.state, 'INVALID_QR');
    assert.equal(ctxInvalid.cameraActive, false);
    assert.equal(ctxInvalid.errorMessage, 'QR Code inválido.');
  });

  it('6. Conciliação com chave idêntica transiciona para CONCILIATED', () => {
    const ctx0 = sm.createInitialNfcScannerContext(1);
    const ctxXml = sm.nfcScannerReducer(ctx0, {
      type: 'XML_SELECTED_START',
      file: { name: 'cupom.xml', uri: 'file://cupom.xml', size: 1000 },
      xmlKey: VALID_KEY_MOD65,
    });
    assert.equal(ctxXml.state, 'XML_SELECTED');

    const ctxConciliated = sm.nfcScannerReducer(ctxXml, { type: 'CONCILIATION_SUCCESS' });
    assert.equal(ctxConciliated.state, 'CONCILIATED');
  });

  it('7. Divergência na conciliação transiciona para MISMATCH com mensagem oficial', () => {
    const ctx0 = sm.createInitialNfcScannerContext(1);
    const ctxMismatch = sm.nfcScannerReducer(ctx0, {
      type: 'CONCILIATION_MISMATCH',
      message: 'O arquivo XML selecionado não corresponde ao cupom fiscal escaneado.',
    });
    assert.equal(ctxMismatch.state, 'MISMATCH');
    assert.equal(
      ctxMismatch.errorMessage,
      'O arquivo XML selecionado não corresponde ao cupom fiscal escaneado.'
    );
  });

  it('8. Preview bem-sucedido com ja_importada=false atinge PREVIEW_READY', () => {
    const ctx0 = sm.createInitialNfcScannerContext(1);
    const samplePreview: any = {
      chave_acesso: VALID_KEY_MOD65,
      ja_importada: false,
      total_itens: 3,
    };

    const ctxSuccess = sm.nfcScannerReducer(ctx0, {
      type: 'PREVIEW_SUCCESS',
      preview: samplePreview,
    });
    assert.equal(ctxSuccess.state, 'PREVIEW_READY');
    assert.equal(ctxSuccess.preview?.ja_importada, false);
  });

  it('9. Preview bem-sucedido com ja_importada=true bloqueia e transiciona para DUPLICATE', () => {
    const ctx0 = sm.createInitialNfcScannerContext(1);
    const sampleDuplicate: any = {
      chave_acesso: VALID_KEY_MOD65,
      ja_importada: true,
      data_importacao_previa: '25/10/2026 às 14:30',
      total_itens: 3,
    };

    const ctxDup = sm.nfcScannerReducer(ctx0, {
      type: 'PREVIEW_SUCCESS',
      preview: sampleDuplicate,
    });
    assert.equal(ctxDup.state, 'DUPLICATE');
    assert.ok(ctxDup.errorMessage?.includes('já foi importada anteriormente'));
  });

  it('10. Mudança de empresa ativa dispara TENANT_CHANGED e reseta estado', () => {
    const ctx0 = sm.createInitialNfcScannerContext(1);
    const check1 = sm.checkTenantIntegrity(ctx0, 1);
    assert.equal(check1, true);

    const checkDivergent = sm.checkTenantIntegrity(ctx0, 2);
    assert.equal(checkDivergent, false);

    const ctxTenantChanged = sm.nfcScannerReducer(ctx0, { type: 'TENANT_CHANGED' });
    assert.equal(ctxTenantChanged.state, 'TENANT_CHANGED');
    assert.equal(ctxTenantChanged.validatedKeyData, null);
  });

  it('11. Mapeamento de permissão do Expo identifica PERMANENTLY_DENIED via canAskAgain', () => {
    const permGranted = sm.mapExpoCameraPermission({ granted: true, status: 'granted' });
    assert.equal(permGranted, 'GRANTED');

    const permDenied = sm.mapExpoCameraPermission({ granted: false, status: 'denied', canAskAgain: true });
    assert.equal(permDenied, 'DENIED');

    const permPermanentlyDenied = sm.mapExpoCameraPermission({
      granted: false,
      status: 'denied',
      canAskAgain: false,
    });
    assert.equal(permPermanentlyDenied, 'PERMANENTLY_DENIED');
  });

  it('12. empresaIdOrigem nulo ou currentEmpresaId nulo bloqueia checkTenantIntegrity', () => {
    const ctxNull = sm.createInitialNfcScannerContext(null);
    assert.equal(sm.checkTenantIntegrity(ctxNull, null), false);
    assert.equal(sm.checkTenantIntegrity(ctxNull, 1), false);

    const ctxValid = sm.createInitialNfcScannerContext(1);
    assert.equal(sm.checkTenantIntegrity(ctxValid, null), false);
  });
});
