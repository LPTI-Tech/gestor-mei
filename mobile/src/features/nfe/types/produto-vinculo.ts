import type { Empresa } from '../../../types';

// Origem: backend/app/schemas/nfe.py:50-57 (ProdutoVinculoCreate) e POST /api/nfe/vinculos
export interface ProdutoVinculoCreateRequest {
  fornecedor_cnpj: string;
  fornecedor_nome?: string | null;
  codigo_fornecedor: string;
  descricao_fornecedor?: string | null;
  ean_fornecedor?: string | null;
  produto_id: number;
  fator_conversao?: number | null;
}

// Origem: backend/app/schemas/nfe.py:60-75 (ProdutoVinculoResponse) e GET/POST /api/nfe/vinculos
export interface ProdutoVinculo {
  id: number;
  empresa_id: Empresa['id'];
  fornecedor_cnpj: string;
  fornecedor_nome?: string | null;
  codigo_fornecedor: string;
  descricao_fornecedor?: string | null;
  ean_fornecedor?: string | null;
  produto_id: number;
  produto_nome?: string | null;
  fator_conversao: number;
  created_at: string;
  updated_at: string;
}
