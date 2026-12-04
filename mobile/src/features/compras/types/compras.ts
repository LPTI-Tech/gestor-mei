export type FormaPagamentoCompra =
  | 'DINHEIRO'
  | 'PIX'
  | 'BOLETO'
  | 'CARTAO_CREDITO'
  | 'CARTAO_DEBITO'
  | 'OUTRO';

export interface UploadComprovanteResponse {
  url: string;
  nome_original: string;
  tipo: string;
}

export interface FornecedorResponse {
  id: number;
  empresa_id: number;
  nome: string;
  cnpj_cpf?: string | null;
  telefone?: string | null;
  email?: string | null;
  cidade?: string | null;
  uf?: string | null;
  ativo: boolean;
}

export interface ProdutoCompraItem {
  id: number;
  empresa_id: number;
  nome: string;
  tipo: string;
  categoria: string;
  preco_venda: number;
  custo_unitario: number;
  quantidade_estoque: number;
  estoque_minimo: number;
  ativo: boolean;
}

export interface ProdutoCadastroRapidoCreate {
  nome: string;
  tipo: 'PRODUTO';
  categoria: string;
  preco_venda: number;
  custo_unitario: number;
  quantidade_estoque: number;
  estoque_minimo: number;
  ativo: boolean;
}

export interface ItemCompraManualCreate {
  produto_id: number;
  quantidade: number;
  unidade: string;
  fator_conversao: number;
  valor_unitario: number;
  valor_total: number;
  atualizar_custo: boolean;
}

export interface CompraManualCreate {
  fornecedor_nome: string;
  fornecedor_cnpj_cpf?: string | null;
  fornecedor_telefone?: string | null;
  fornecedor_uf?: string | null;
  fornecedor_cidade?: string | null;
  numero_documento?: string | null;
  serie?: string | null;
  data_emissao?: string | null;
  forma_pagamento?: FormaPagamentoCompra | string | null;
  observacao?: string | null;
  anexo_url?: string | null;
  anexo_nome?: string | null;
  anexo_tipo?: string | null;
  idempotency_key: string;
  itens: ItemCompraManualCreate[];
}

export interface CompraManualResponse {
  sucesso: boolean;
  mensagem: string;
  compra_id: number;
  chave_acesso: string;
  numero_documento: string;
  valor_total: number;
  total_itens: number;
}
