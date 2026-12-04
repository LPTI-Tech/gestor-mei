/// <reference types="node" />
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type * as EndpointsModule from '../contracts/endpoints';
import type * as LimitsModule from '../contracts/limits';
import type * as ValidationModule from '../validation/comprovanteValidation';
import type * as StateMachineModule from '../state/compraManualStateMachine';
import type * as NavPolicyModule from '../../../services/navigationPolicy';
import type { User } from '../../../types';

let endpoints: typeof EndpointsModule;
let limits: typeof LimitsModule;
let validation: typeof ValidationModule;
let sm: typeof StateMachineModule;
let nav: typeof NavPolicyModule;

describe('MOBILE-COMPRA-04-B: Contratos, Validação, RBAC e Idempotência', () => {
  before(async () => {
    endpoints = (await import(
      new URL('../contracts/endpoints.ts', import.meta.url).href
    )) as typeof EndpointsModule;
    limits = (await import(
      new URL('../contracts/limits.ts', import.meta.url).href
    )) as typeof LimitsModule;
    validation = (await import(
      new URL('../validation/comprovanteValidation.ts', import.meta.url).href
    )) as typeof ValidationModule;
    sm = (await import(
      new URL('../state/compraManualStateMachine.ts', import.meta.url).href
    )) as typeof StateMachineModule;
    nav = (await import(
      new URL('../../../services/navigationPolicy.ts', import.meta.url).href
    )) as typeof NavPolicyModule;
  });

  it('1. COMPRAS_ENDPOINTS e limites correspondem ao backend origin/main', () => {
    assert.equal(endpoints.COMPRAS_ENDPOINTS.UPLOAD_COMPROVANTE, '/api/compras/upload-comprovante');
    assert.equal(
      endpoints.COMPRAS_ENDPOINTS.COMPROVANTE_DETALHE('emp_1_abc.jpg'),
      '/api/compras/comprovantes/emp_1_abc.jpg'
    );
    assert.equal(
      endpoints.COMPRAS_ENDPOINTS.FORNECEDORES_SUGESTOES,
      '/api/compras/fornecedores/sugestoes'
    );
    assert.equal(endpoints.COMPRAS_ENDPOINTS.CRIAR_MANUAL, '/api/compras/manual');
    assert.equal(endpoints.COMPRAS_ENDPOINTS.PRODUTOS_ATIVOS, '/api/produtos?apenas_ativos=true');
    assert.equal(endpoints.COMPRAS_ENDPOINTS.PRODUTOS_CRIAR, '/api/produtos');
    assert.equal(limits.MAX_COMPROVANTE_SIZE_BYTES, 10 * 1024 * 1024);
    assert.deepEqual(
      [...limits.ALLOWED_COMPROVANTE_EXTENSIONS],
      ['.jpg', '.jpeg', '.png', '.webp', '.pdf']
    );
  });

  it('2. Validação de comprovante aceita JPG/PNG/WEBP/PDF até 10MB e rejeita >10MB ou inválidos', () => {
    const okPdf = validation.validateComprovanteFile({
      name: 'nota.pdf',
      size: 1024 * 500,
      mimeType: 'application/pdf',
    });
    assert.equal(okPdf.ok, true);
    if (okPdf.ok) assert.equal(okPdf.tipo, 'PDF');

    const tooBig = validation.validateComprovanteFile({
      name: 'foto.jpg',
      size: limits.MAX_COMPROVANTE_SIZE_BYTES + 1,
      mimeType: 'image/jpeg',
    });
    assert.equal(tooBig.ok, false);

    const emptyFile = validation.validateComprovanteFile({
      name: 'vazio.png',
      size: 0,
      mimeType: 'image/png',
    });
    assert.equal(emptyFile.ok, false);

    const invalidExt = validation.validateComprovanteFile({
      name: 'script.exe',
      size: 1024,
      mimeType: 'application/octet-stream',
    });
    assert.equal(invalidExt.ok, false);
  });

  it('3. Bloqueio RBAC para OPERATOR e OPERADOR na máquina de estados e navegação', () => {
    assert.equal(sm.canExecuteCompraManual('OPERATOR'), false);
    assert.equal(sm.canExecuteCompraManual('OPERADOR'), false);
    assert.equal(sm.canExecuteCompraManual('OWNER'), true);
    assert.equal(sm.canExecuteCompraManual('ADMIN'), true);
    assert.equal(nav.isScreenAllowedForRole('COMPRA_MANUAL', 'OPERATOR'), false);
    assert.equal(nav.isScreenAllowedForRole('COMPRA_MANUAL', 'OPERADOR'), false);
    assert.equal(nav.isScreenAllowedForRole('COMPRA_MANUAL', 'OWNER'), true);

    const opState = sm.createInitialCompraManualState('OPERATOR');
    assert.equal(opState.rbacBlocked, true);
    assert.equal(sm.startAttachmentUpload(opState).step, 'CAPTURAR');

    const operatorUser: User = {
      id: 10,
      nome: 'Operador',
      email: 'op@teste.com',
      role: 'OPERADOR',
      ativo: true,
      empresa_id: 1,
      created_at: '2026-01-01T00:00:00Z',
      must_change_password: false,
    };
    assert.equal(nav.resolveGuardScreen('COMPRA_MANUAL', operatorUser, 1), 'DASHBOARD');
  });

  it('4. Fluxo completo e reutilização obrigatória da mesma idempotency_key em retries e 409', () => {
    let state = sm.createInitialCompraManualState('OWNER');
    assert.equal(state.step, 'CAPTURAR');

    state = sm.startAttachmentUpload(state);
    assert.equal(state.step, 'ENVIAR_ANEXO');

    state = sm.completeAttachmentUpload(state, {
      url: '/api/compras/comprovantes/emp_1_cupom.jpg',
      nome_original: 'cupom.jpg',
      tipo: 'JPG',
    });
    assert.equal(state.step, 'REVISAR_RELACIONAR');
    assert.equal(state.draft.anexo_url, '/api/compras/comprovantes/emp_1_cupom.jpg');

    state = sm.updateDraft(state, {
      fornecedor_nome: 'Atacado Central',
      itens: [
        {
          produto_id: 7,
          quantidade: 2,
          unidade: 'CX',
          fator_conversao: 10,
          valor_unitario: 50,
          valor_total: 100,
          atualizar_custo: true,
        },
      ],
    });

    state = sm.goToImpactPreview(state);
    assert.equal(state.step, 'PRE_VISUALIZAR_IMPACTO');

    let genCount = 0;
    const fixedKeyGen = () => {
      genCount += 1;
      return `11111111-1111-4111-8111-11111111111${genCount}`;
    };

    state = sm.enterConfirmStep(state, fixedKeyGen);
    assert.equal(state.step, 'CONFIRMAR');
    assert.equal(state.idempotencyKey, '11111111-1111-4111-8111-111111111111');

    // Primeira tentativa -> falha de rede
    state = sm.startEfetivacao(state);
    assert.equal(state.step, 'EFETIVAR');
    state = sm.failEfetivacao(state, sm.classifyCompraApiError(new Error('Network Error')));
    assert.equal(state.step, 'CONFIRMAR');
    assert.equal(state.retryable, true);
    assert.equal(state.idempotencyKey, '11111111-1111-4111-8111-111111111111');

    // Retry -> HTTP 409 mantém a mesma chave
    state = sm.startEfetivacao(state);
    state = sm.failEfetivacao(
      state,
      sm.classifyCompraApiError({ response: { status: 409, data: { detail: 'Em processamento' } } })
    );
    assert.equal(state.errorStatus, 409);
    assert.equal(state.idempotencyKey, '11111111-1111-4111-8111-111111111111');

    // Retry bem-sucedido
    state = sm.startEfetivacao(state);
    const payload = sm.buildCompraManualPayload(state);
    assert.equal(payload.idempotency_key, '11111111-1111-4111-8111-111111111111');

    state = sm.completeEfetivacao(state, {
      sucesso: true,
      mensagem: 'Compra registrada',
      compra_id: 99,
      chave_acesso: 'MAN-99',
      numero_documento: '123',
      valor_total: 100,
      total_itens: 1,
    });
    assert.equal(state.step, 'CONCLUIDA');
    assert.equal(state.result?.compra_id, 99);
  });

  it('5. Classificação de erros 400/403/404/409/422, cálculo de impacto e descarte seguro', () => {
    assert.equal(sm.classifyCompraApiError({ response: { status: 400 } }).kind, 'VALIDATION_ERROR');
    assert.equal(sm.classifyCompraApiError({ response: { status: 403 } }).kind, 'FORBIDDEN');
    assert.equal(sm.classifyCompraApiError({ response: { status: 404 } }).kind, 'NOT_FOUND');
    assert.equal(
      sm.classifyCompraApiError({ response: { status: 409 } }).kind,
      'IDEMPOTENCY_CONFLICT'
    );
    assert.equal(sm.classifyCompraApiError({ response: { status: 422 } }).kind, 'SCHEMA_ERROR');

    const impact = sm.calculateCompraImpact(
      [
        {
          produto_id: 7,
          quantidade: 2,
          unidade: 'CX',
          fator_conversao: 10,
          valor_unitario: 50,
          valor_total: 100,
          atualizar_custo: true,
        },
      ],
      {
        7: {
          id: 7,
          empresa_id: 1,
          nome: 'Café 500g',
          tipo: 'PRODUTO',
          categoria: 'Bebidas',
          preco_venda: 12,
          custo_unitario: 4,
          quantidade_estoque: 5,
          estoque_minimo: 2,
          ativo: true,
        },
      }
    );
    assert.equal(impact.valor_total_compra, 100);
    assert.equal(impact.itens[0].quantidade_entrada, 20);
    assert.equal(impact.itens[0].estoque_projetado, 25);
    assert.equal(impact.itens[0].custo_unitario_calculado, 5);
    assert.equal(impact.itens[0].custo_projetado, 5);

    const discarded = sm.discardDraft('OWNER');
    assert.equal(discarded.step, 'CAPTURAR');
    assert.equal(discarded.idempotencyKey, null);
    assert.equal(discarded.draft.anexo_url, null);

    let s = sm.createInitialCompraManualState('OWNER');
    s = sm.startAttachmentUpload(s);
    s = sm.completeAttachmentUpload(s, { url: '/u', nome_original: 'a.jpg', tipo: 'JPG' });
    s = sm.updateDraft(s, {
      fornecedor_nome: 'Fornecedor X',
      itens: [
        {
          produto_id: 1,
          quantidade: 1,
          unidade: 'UN',
          fator_conversao: 1,
          valor_unitario: 10,
          valor_total: 10,
          atualizar_custo: true,
        },
      ],
    });
    s = sm.goToImpactPreview(s);
    s = sm.enterConfirmStep(s, () => '22222222-2222-4222-8222-222222222222');
    assert.ok(s.idempotencyKey);
    s = sm.backToReview(s);
    assert.equal(s.step, 'REVISAR_RELACIONAR');
    assert.equal(s.idempotencyKey, null);
  });
});
