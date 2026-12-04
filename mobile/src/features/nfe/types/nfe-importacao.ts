// Origem: backend/app/schemas/nfe.py:82-92 (ItemNfeImportarRequest)
export interface NfeImportarItemRequest {
  produto_id: number;
  codigo_fornecedor: string;
  descricao_fornecedor?: string | null;
  unidade_comercial?: string | null;
  quantidade_comercial: number;
  fator_conversao?: number | null;
  valor_unitario: number;
  valor_total: number;
  atualizar_custo?: boolean | null;
  atualizar_vinculo?: boolean | null;
}

// Origem: backend/app/schemas/nfe.py:95-105 (NfeImportarRequest) e POST /api/nfe/importar
export interface NfeImportarRequest {
  chave_acesso: string;
  numero_nota: string;
  serie?: string | null;
  data_emissao?: string | null;
  valor_total: number;
  fornecedor_cnpj: string;
  fornecedor_nome: string;
  fornecedor_uf?: string | null;
  itens: NfeImportarItemRequest[];
  observacao?: string | null;
}

// Origem: backend/app/schemas/nfe.py:108-116 (ProdutoAtualizadoInfo)
export interface ProdutoAtualizadoInfo {
  produto_id: number;
  nome: string;
  quantidade_anterior: number;
  quantidade_adicionada: number;
  quantidade_nova: number;
  custo_anterior: number;
  custo_novo: number;
  custo_atualizado: boolean;
}

// Origem: backend/app/schemas/nfe.py:119-126 (NfeImportarResultadoResponse)
export interface NfeImportarResponse {
  sucesso: boolean;
  mensagem: string;
  nfe_id: number;
  chave_acesso: string;
  numero_nota: string;
  total_itens_processados: number;
  produtos_atualizados: ProdutoAtualizadoInfo[];
}
