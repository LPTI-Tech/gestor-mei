export type UserRole = 'OWNER' | 'OPERATOR' | 'CONSULTOR' | 'MASTER' | 'ADMIN' | 'OPERADOR';

export interface User {
  id: number;
  nome: string;
  email: string;
  role: UserRole;
  ativo: boolean;
  empresa_id: number | null;
  empresa_nome?: string | null;
  created_at: string;
  ultimo_acesso?: string | null;
  criado_por_id?: number | null;
  criado_por_nome?: string | null;
  must_change_password: boolean;
}

export interface Empresa {
  id: number;
  nome_empresarial: string;
  nome_fantasia: string;
  cnpj: string;
  cpf_proprietario: string;
  endereco?: string | null;
  telefone?: string | null;
  email: string;
  limite_mei_anual: number;
  ativo: boolean;
  motivo_bloqueio?: string | null;
  logo_url?: string | null;
  created_at: string;
}

export interface AuthToken {
  access_token: string;
  token_type: string;
  user_id: number;
  empresa_id: number | null;
  nome: string;
  email: string;
  role: UserRole;
  nome_fantasia?: string | null;
  must_change_password: boolean;
}

export interface AuthMeResponse {
  user: User;
  empresa: Empresa | null;
}

export interface DashboardMetrics {
  venda_dia: number;
  venda_semana: number;
  venda_mes: number;
  venda_ano: number;
  caixa_atual: number;
  qtd_vendas_mes: number;
  ticket_medio_mes: number;
  entradas_mes: number;
  saidas_mes: number;
  lucro_operacional_mes: number;
  total_itens_estoque: number;
  itens_estoque_baixo: number;
  valor_estoque_custo: number;
  das_status_mes_atual: string | null;
  das_valor_mes_atual: number;
  das_vencimento_mes_atual: string | null;
  das_dias_restantes: number | null;
  das_qtd_atrasados: number;
  das_qtd_pendentes: number;
  das_qtd_pagos: number;
}

export interface PendenciaDoc {
  tipo?: string;
  document_type?: string;
  titulo: string;
  versao_vigente?: string;
  document_version?: string;
  hash_vigente?: string;
  document_hash?: string;
}

export interface LegalStatusResponse {
  tem_pendencias: boolean;
  all_accepted?: boolean;
  pendencias: PendenciaDoc[];
}

export interface LegalDocument {
  id?: number;
  tipo: string;
  titulo: string;
  versao: string;
  conteudo: string;
  document_hash: string;
  atualizado_em?: string;
  obrigatorio?: boolean;
}

export interface ClienteConsultorItem {
  id: number;
  nome_fantasia: string;
  nome_empresarial: string;
  cnpj: string;
  telefone?: string | null;
  email?: string | null;
  segmento?: string | null;
  status_das?: string;
  score?: 'SAUDAVEL' | 'ATENCAO' | 'CRITICO';
  score_motivo?: string;
}

export interface EmpresaMasterItem {
  id: number;
  nome_empresarial: string;
  nome_fantasia: string;
  cnpj: string;
  email: string;
  ativo: boolean;
  created_at: string;
}

export type AppScreen =
  | 'SPLASH'
  | 'LOGIN'
  | 'SEC_01_SENHA'
  | 'LEGAL_01_TERMOS'
  | 'SELECAO_EMPRESA'
  | 'DASHBOARD'
  | 'PERFIL'
  | 'NFE_PREVIEW'
  | 'NFC_SCANNER'
  | 'COMPRA_MANUAL';
