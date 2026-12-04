import type { NfeStatusVinculo } from '../contracts/limits';

// Origem: backend/app/schemas/nfe.py:6-11 (FornecedorNfe)
export interface FornecedorNfe {
  cnpj: string;
  nome: string;
  nome_fantasia?: string | null;
  uf?: string | null;
  ie?: string | null;
}

// Origem: backend/app/schemas/nfe.py:14-30 (ItemNfePreview) e routers/nfe.py:190-209
export interface NfePreviewItem {
  numero_item: number;
  codigo_fornecedor: string;
  descricao_fornecedor: string;
  ean?: string | null;
  ncm?: string | null;
  cfop?: string | null;
  unidade_comercial: string;
  quantidade_comercial: number;
  valor_unitario: number;
  valor_total: number;
  produto_id_vinculado?: number | null;
  produto_nome_vinculado?: string | null;
  fator_conversao: number;
  status_vinculo: NfeStatusVinculo;
  quantidade_estoque_entrada: number;
  custo_unitario_calculado: number;
}

// Origem: backend/app/schemas/nfe.py:33-47 (NfePreviewResponse) e POST /api/nfe/preview-xml
export interface NfePreview {
  chave_acesso: string;
  numero_nota: string;
  serie: string;
  data_emissao: string;
  valor_total: number;
  fornecedor: FornecedorNfe;
  destinatario_cnpj?: string | null;
  destinatario_valido: boolean;
  ja_importada: boolean;
  data_importacao_previa?: string | null;
  total_itens: number;
  itens_vinculados: number;
  itens_pendentes: number;
  itens: NfePreviewItem[];
}
