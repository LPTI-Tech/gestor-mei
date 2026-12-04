/// <reference types="node" />
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type * as LimitsModule from '../contracts/limits';
import type { Empresa } from '../../../types';
import type { FornecedorNfe, NfePreview, NfePreviewItem } from '../types/nfe-preview';
import type { NfeDetalhe, NfeDetalheItem, NfeHistorico } from '../types/nfe-historico';
import type {
  NfeImportarItemRequest,
  NfeImportarRequest,
  NfeImportarResponse,
  ProdutoAtualizadoInfo,
} from '../types/nfe-importacao';
import type {
  ProdutoVinculo,
  ProdutoVinculoCreateRequest,
} from '../types/produto-vinculo';

let limits: typeof LimitsModule;

describe('MOBILE-NFE-05-A: Consistência e Reutilização dos Tipos NF-e', () => {
  before(async () => {
    limits = (await import(
      new URL('../contracts/limits.ts', import.meta.url).href
    )) as typeof LimitsModule;
  });

  it('1. Reutiliza Empresa["id"] de mobile/src/types/index.ts em histórico, detalhe e vínculo', () => {
    const empresaIdRef: Empresa['id'] = 12;

    const historicoItem: NfeHistorico = {
      id: 100,
      empresa_id: empresaIdRef,
      chave_acesso: '35261012345678000190550010000001231000001234',
      numero_nota: '123',
      serie: '1',
      data_emissao: '2026-10-25T14:30:00-03:00',
      valor_total: 275.0,
      fornecedor_cnpj: '12345678000190',
      fornecedor_nome: 'Distribuidora Exemplo LTDA',
      fornecedor_uf: 'SP',
      total_itens: 1,
      data_importacao: '2026-10-25T15:00:00',
      usuario_nome: 'Proprietário',
      observacao: null,
      itens: null,
    };

    const detalheItem: NfeDetalheItem = {
      id: 1,
      produto_id: 50,
      produto_nome: 'Refrigerante Lata 350ml',
      codigo_fornecedor: 'CX-COCA-12',
      descricao_fornecedor: 'COCA COLA LATA 350ML CX 12',
      unidade_comercial: 'CX',
      quantidade_comercial: 5,
      fator_conversao: 12,
      quantidade_entrada: 60,
      valor_unitario_nota: 48.0,
      custo_unitario_calculado: 4.0,
      valor_total: 240.0,
    };

    const detalhe: NfeDetalhe = {
      ...historicoItem,
      itens: [detalheItem],
    };

    const vinculo: ProdutoVinculo = {
      id: 9,
      empresa_id: empresaIdRef,
      fornecedor_cnpj: '12345678000190',
      fornecedor_nome: 'Distribuidora Exemplo LTDA',
      codigo_fornecedor: 'CX-COCA-12',
      descricao_fornecedor: 'COCA COLA LATA 350ML CX 12',
      ean_fornecedor: '7891234567890',
      produto_id: 50,
      produto_nome: 'Refrigerante Lata 350ml',
      fator_conversao: 12,
      created_at: '2026-10-25T15:00:00',
      updated_at: '2026-10-25T15:00:00',
    };

    assert.equal(historicoItem.empresa_id, 12);
    assert.equal(detalhe.empresa_id, 12);
    assert.equal(detalhe.itens.length, 1);
    assert.equal(vinculo.empresa_id, 12);
  });

  it('2. NfePreview e NfePreviewItem aderem ao contrato NfePreviewResponse e NFE_STATUS_VINCULO', () => {
    const fornecedor: FornecedorNfe = {
      cnpj: '12345678000190',
      nome: 'Distribuidora Brasil LTDA',
      nome_fantasia: 'Brasil Distribuidora',
      uf: 'SP',
      ie: '123456789',
    };

    const item: NfePreviewItem = {
      numero_item: 1,
      codigo_fornecedor: 'CX-COCA-12',
      descricao_fornecedor: 'COCA COLA LATA 350ML CX 12',
      ean: '7891234567890',
      ncm: '22021000',
      cfop: '5102',
      unidade_comercial: 'CX',
      quantidade_comercial: 5,
      valor_unitario: 48.0,
      valor_total: 240.0,
      produto_id_vinculado: 50,
      produto_nome_vinculado: 'Refrigerante Lata 350ml',
      fator_conversao: limits.NFE_DEFAULT_FATOR_CONVERSAO,
      status_vinculo: limits.NFE_STATUS_VINCULO.VINCULADO,
      quantidade_estoque_entrada: 5,
      custo_unitario_calculado: 48.0,
    };

    const preview: NfePreview = {
      chave_acesso: '35261012345678000190550010000001231000001234',
      numero_nota: '123',
      serie: '1',
      data_emissao: '2026-10-25T14:30:00-03:00',
      valor_total: 240.0,
      fornecedor,
      destinatario_cnpj: '12345678000199',
      destinatario_valido: true,
      ja_importada: false,
      data_importacao_previa: null,
      total_itens: 1,
      itens_vinculados: 1,
      itens_pendentes: 0,
      itens: [item],
    };

    assert.equal(preview.itens[0].status_vinculo, 'VINCULADO');
    assert.equal(preview.total_itens, preview.itens.length);
  });

  it('3. NfeImportarRequest e NfeImportarResponse aderem ao contrato POST /api/nfe/importar', () => {
    const reqItem: NfeImportarItemRequest = {
      produto_id: 50,
      codigo_fornecedor: 'CX-COCA-12',
      quantidade_comercial: 5,
      valor_unitario: 48.0,
      valor_total: 240.0,
    };

    const req: NfeImportarRequest = {
      chave_acesso: '35261012345678000190550010000001231000001234',
      numero_nota: '123',
      valor_total: 240.0,
      fornecedor_cnpj: '12345678000190',
      fornecedor_nome: 'Distribuidora Brasil LTDA',
      itens: [reqItem],
    };

    const prodAtualizado: ProdutoAtualizadoInfo = {
      produto_id: 50,
      nome: 'Refrigerante Lata 350ml',
      quantidade_anterior: 10,
      quantidade_adicionada: 5,
      quantidade_nova: 15,
      custo_anterior: 45.0,
      custo_novo: 48.0,
      custo_atualizado: true,
    };

    const res: NfeImportarResponse = {
      sucesso: true,
      mensagem: 'NF-e 123 importada com sucesso!',
      nfe_id: 100,
      chave_acesso: req.chave_acesso,
      numero_nota: req.numero_nota,
      total_itens_processados: 1,
      produtos_atualizados: [prodAtualizado],
    };

    assert.equal(res.sucesso, true);
    assert.equal(res.produtos_atualizados[0].quantidade_nova, 15);
  });

  it('4. ProdutoVinculoCreateRequest adere ao contrato POST /api/nfe/vinculos', () => {
    const payload: ProdutoVinculoCreateRequest = {
      fornecedor_cnpj: '12345678000190',
      codigo_fornecedor: 'CX-COCA-12',
      produto_id: 50,
      fator_conversao: limits.NFE_DEFAULT_FATOR_CONVERSAO,
    };

    assert.equal(payload.fator_conversao, 1.0);
    assert.equal(payload.produto_id, 50);
  });
});
