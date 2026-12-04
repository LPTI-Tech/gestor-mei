import type { Empresa } from '../../../types';

// Origem: backend/app/schemas/nfe.py:129-144 (ItemNfeImportadaResponse)
export interface NfeDetalheItem {
  id: number;
  produto_id: number;
  produto_nome?: string | null;
  codigo_fornecedor: string;
  descricao_fornecedor?: string | null;
  unidade_comercial?: string | null;
  quantidade_comercial: number;
  fator_conversao: number;
  quantidade_entrada: number;
  valor_unitario_nota: number;
  custo_unitario_calculado: number;
  valor_total: number;
}

// Origem: backend/app/schemas/nfe.py:147-162 (NfeImportadaResponse) e GET /api/nfe/historico
export interface NfeHistorico {
  id: number;
  empresa_id: Empresa['id'];
  chave_acesso: string;
  numero_nota: string;
  serie: string;
  data_emissao?: string | null;
  valor_total: number;
  fornecedor_cnpj: string;
  fornecedor_nome: string;
  fornecedor_uf?: string | null;
  total_itens: number;
  data_importacao: string;
  usuario_nome?: string | null;
  observacao?: string | null;
  itens?: NfeDetalheItem[] | null;
}

// Origem: GET /api/nfe/historico/{nfe_id} (backend/app/routers/nfe.py:461-517)
export interface NfeDetalhe extends NfeHistorico {
  itens: NfeDetalheItem[];
}
