import type { UserRole } from '../../../types';
import type {
  CompraManualCreate,
  CompraManualResponse,
  FormaPagamentoCompra,
  ItemCompraManualCreate,
  ProdutoCompraItem,
  UploadComprovanteResponse,
} from '../types/compras';

export type CompraManualStep =
  | 'CAPTURAR'
  | 'ENVIAR_ANEXO'
  | 'REVISAR_RELACIONAR'
  | 'PRE_VISUALIZAR_IMPACTO'
  | 'CONFIRMAR'
  | 'EFETIVAR'
  | 'CONCLUIDA';

export interface CompraManualDraft {
  fornecedor_nome: string;
  fornecedor_cnpj_cpf: string;
  fornecedor_telefone: string;
  fornecedor_uf: string;
  fornecedor_cidade: string;
  numero_documento: string;
  serie: string;
  data_emissao: string;
  forma_pagamento: FormaPagamentoCompra;
  observacao: string;
  anexo_url: string | null;
  anexo_nome: string | null;
  anexo_tipo: string | null;
  itens: ItemCompraManualCreate[];
}

export interface CompraManualState {
  step: CompraManualStep;
  rbacBlocked: boolean;
  draft: CompraManualDraft;
  idempotencyKey: string | null;
  submitting: boolean;
  retryable: boolean;
  errorMessage: string | null;
  errorStatus: number | null;
  result: CompraManualResponse | null;
}

export interface ItemImpactPreview {
  produto_id: number;
  produto_nome: string;
  quantidade_entrada: number;
  estoque_atual: number;
  estoque_projetado: number;
  custo_atual: number;
  custo_unitario_calculado: number;
  custo_projetado: number;
  valor_total: number;
}

export interface CompraImpactSummary {
  total_itens: number;
  valor_total_compra: number;
  itens: ItemImpactPreview[];
}

export type CompraApiErrorKind =
  | 'VALIDATION_ERROR'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'IDEMPOTENCY_CONFLICT'
  | 'SCHEMA_ERROR'
  | 'NETWORK_ERROR'
  | 'SERVER_ERROR';

export interface ClassifiedCompraApiError {
  kind: CompraApiErrorKind;
  status: number | null;
  retryable: boolean;
  message: string;
}

export function generateUuidV4(): string {
  const gCrypto = typeof globalThis !== 'undefined' ? (globalThis as any).crypto : undefined;
  if (gCrypto && typeof gCrypto.randomUUID === 'function') {
    return gCrypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (gCrypto && typeof gCrypto.getRandomValues === 'function') {
    gCrypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function createEmptyDraft(): CompraManualDraft {
  return {
    fornecedor_nome: '',
    fornecedor_cnpj_cpf: '',
    fornecedor_telefone: '',
    fornecedor_uf: '',
    fornecedor_cidade: '',
    numero_documento: '',
    serie: 'MAN',
    data_emissao: '',
    forma_pagamento: 'OUTRO',
    observacao: '',
    anexo_url: null,
    anexo_nome: null,
    anexo_tipo: null,
    itens: [],
  };
}

function isOperatorRole(role?: UserRole | string | null): boolean {
  return role === 'OPERATOR' || role === 'OPERADOR';
}

export function createInitialCompraManualState(
  role?: UserRole | string | null
): CompraManualState {
  return {
    step: 'CAPTURAR',
    rbacBlocked: isOperatorRole(role),
    draft: createEmptyDraft(),
    idempotencyKey: null,
    submitting: false,
    retryable: false,
    errorMessage: null,
    errorStatus: null,
    result: null,
  };
}

export function canExecuteCompraManual(role?: UserRole | string | null): boolean {
  return Boolean(role) && !isOperatorRole(role);
}

export function startAttachmentUpload(state: CompraManualState): CompraManualState {
  if (state.rbacBlocked || state.step !== 'CAPTURAR') {
    return state;
  }
  return {
    ...state,
    step: 'ENVIAR_ANEXO',
    errorMessage: null,
    errorStatus: null,
  };
}

export function completeAttachmentUpload(
  state: CompraManualState,
  upload: UploadComprovanteResponse
): CompraManualState {
  if (state.rbacBlocked || state.step !== 'ENVIAR_ANEXO') {
    return state;
  }
  return {
    ...state,
    step: 'REVISAR_RELACIONAR',
    errorMessage: null,
    errorStatus: null,
    draft: {
      ...state.draft,
      anexo_url: upload.url,
      anexo_nome: upload.nome_original,
      anexo_tipo: upload.tipo,
    },
  };
}

export function failAttachmentUpload(
  state: CompraManualState,
  errorMessage: string
): CompraManualState {
  if (state.rbacBlocked || state.step !== 'ENVIAR_ANEXO') {
    return state;
  }
  return {
    ...state,
    step: 'CAPTURAR',
    errorMessage,
    errorStatus: null,
  };
}

export function skipAttachmentToReview(state: CompraManualState): CompraManualState {
  if (state.rbacBlocked || state.step !== 'CAPTURAR') {
    return state;
  }
  return {
    ...state,
    step: 'REVISAR_RELACIONAR',
    errorMessage: null,
    errorStatus: null,
  };
}

export function updateDraft(
  state: CompraManualState,
  patch: Partial<CompraManualDraft>
): CompraManualState {
  if (state.rbacBlocked) {
    return state;
  }
  return {
    ...state,
    idempotencyKey: null,
    errorMessage: null,
    errorStatus: null,
    draft: {
      ...state.draft,
      ...patch,
    },
  };
}

export function goToImpactPreview(state: CompraManualState): CompraManualState {
  if (state.rbacBlocked || state.step !== 'REVISAR_RELACIONAR') {
    return state;
  }
  if (state.draft.fornecedor_nome.trim().length < 2) {
    return {
      ...state,
      errorMessage: 'Informe o nome do fornecedor (mínimo 2 caracteres).',
    };
  }
  if (state.draft.itens.length === 0) {
    return {
      ...state,
      errorMessage: 'Adicione pelo menos 1 produto na compra.',
    };
  }
  return {
    ...state,
    step: 'PRE_VISUALIZAR_IMPACTO',
    errorMessage: null,
    errorStatus: null,
  };
}

export function backToReview(state: CompraManualState): CompraManualState {
  if (
    state.rbacBlocked ||
    (state.step !== 'PRE_VISUALIZAR_IMPACTO' && state.step !== 'CONFIRMAR')
  ) {
    return state;
  }
  return {
    ...state,
    step: 'REVISAR_RELACIONAR',
    idempotencyKey: null,
    retryable: false,
    errorMessage: null,
    errorStatus: null,
  };
}

export function enterConfirmStep(
  state: CompraManualState,
  keyGenerator: () => string = generateUuidV4
): CompraManualState {
  if (state.rbacBlocked || state.step !== 'PRE_VISUALIZAR_IMPACTO') {
    return state;
  }
  return {
    ...state,
    step: 'CONFIRMAR',
    idempotencyKey: state.idempotencyKey ?? keyGenerator(),
    retryable: false,
    errorMessage: null,
    errorStatus: null,
  };
}

export function startEfetivacao(state: CompraManualState): CompraManualState {
  if (state.rbacBlocked || (state.step !== 'CONFIRMAR' && state.step !== 'EFETIVAR')) {
    return state;
  }
  return {
    ...state,
    step: 'EFETIVAR',
    submitting: true,
    errorMessage: null,
    errorStatus: null,
    idempotencyKey: state.idempotencyKey ?? generateUuidV4(),
  };
}

export function completeEfetivacao(
  state: CompraManualState,
  response: CompraManualResponse
): CompraManualState {
  if (state.step !== 'EFETIVAR') {
    return state;
  }
  return {
    ...state,
    step: 'CONCLUIDA',
    submitting: false,
    retryable: false,
    errorMessage: null,
    errorStatus: null,
    result: response,
  };
}

export function failEfetivacao(
  state: CompraManualState,
  classified: ClassifiedCompraApiError
): CompraManualState {
  if (state.step !== 'EFETIVAR') {
    return state;
  }
  return {
    ...state,
    step: 'CONFIRMAR',
    submitting: false,
    retryable: classified.retryable,
    errorMessage: classified.message,
    errorStatus: classified.status,
    // Mantém obrigatoriamente a mesma idempotencyKey para retry seguro ou 409
    idempotencyKey: state.idempotencyKey,
  };
}

export function discardDraft(role?: UserRole | string | null): CompraManualState {
  return createInitialCompraManualState(role);
}

export function buildCompraManualPayload(state: CompraManualState): CompraManualCreate {
  const { draft } = state;
  const key = state.idempotencyKey ?? generateUuidV4();
  return {
    fornecedor_nome: draft.fornecedor_nome.trim(),
    fornecedor_cnpj_cpf: draft.fornecedor_cnpj_cpf.trim() || null,
    fornecedor_telefone: draft.fornecedor_telefone.trim() || null,
    fornecedor_uf: draft.fornecedor_uf.trim().toUpperCase() || null,
    fornecedor_cidade: draft.fornecedor_cidade.trim() || null,
    numero_documento: draft.numero_documento.trim() || null,
    serie: draft.serie.trim() || 'MAN',
    data_emissao: draft.data_emissao.trim() || null,
    forma_pagamento: draft.forma_pagamento || 'OUTRO',
    observacao: draft.observacao.trim() || null,
    anexo_url: draft.anexo_url,
    anexo_nome: draft.anexo_nome,
    anexo_tipo: draft.anexo_tipo,
    idempotency_key: key,
    itens: draft.itens,
  };
}

export function calculateCompraImpact(
  itens: ItemCompraManualCreate[],
  produtosById: Record<number, ProdutoCompraItem>
): CompraImpactSummary {
  let valorTotalCompra = 0;
  const previewItens: ItemImpactPreview[] = itens.map((item) => {
    const prod = produtosById[item.produto_id];
    const qtdEntrada = Number((item.quantidade * item.fator_conversao).toFixed(4));
    const custoUnit = Number((item.valor_unitario / item.fator_conversao).toFixed(4));
    const estoqueAtual = prod ? prod.quantidade_estoque : 0;
    const custoAtual = prod ? prod.custo_unitario : 0;
    const valorItem = Number(item.valor_total.toFixed(2));
    valorTotalCompra = Number((valorTotalCompra + valorItem).toFixed(2));

    return {
      produto_id: item.produto_id,
      produto_nome: prod ? prod.nome : `Produto #${item.produto_id}`,
      quantidade_entrada: qtdEntrada,
      estoque_atual: estoqueAtual,
      estoque_projetado: Number((estoqueAtual + qtdEntrada).toFixed(4)),
      custo_atual: custoAtual,
      custo_unitario_calculado: custoUnit,
      custo_projetado: item.atualizar_custo ? custoUnit : custoAtual,
      valor_total: valorItem,
    };
  });

  return {
    total_itens: previewItens.length,
    valor_total_compra: valorTotalCompra,
    itens: previewItens,
  };
}

export function classifyCompraApiError(err: any): ClassifiedCompraApiError {
  if (!err || !err.response) {
    return {
      kind: 'NETWORK_ERROR',
      status: null,
      retryable: true,
      message:
        'Falha de rede ao enviar a compra. Você pode tentar novamente com segurança usando a mesma chave de idempotência.',
    };
  }

  const status: number = err.response.status;
  const rawDetail = err.response.data?.detail;
  const detail =
    typeof rawDetail === 'string' && rawDetail.trim() ? rawDetail.trim() : null;

  switch (status) {
    case 400:
      return {
        kind: 'VALIDATION_ERROR',
        status: 400,
        retryable: false,
        message: detail || 'Dados inválidos para efetivação da compra.',
      };
    case 403:
      return {
        kind: 'FORBIDDEN',
        status: 403,
        retryable: false,
        message: detail || 'Acesso negado para esta operação ou empresa.',
      };
    case 404:
      return {
        kind: 'NOT_FOUND',
        status: 404,
        retryable: false,
        message: detail || 'Produto ou recurso não encontrado na empresa ativa.',
      };
    case 409:
      return {
        kind: 'IDEMPOTENCY_CONFLICT',
        status: 409,
        retryable: true,
        message:
          detail ||
          'Conflito de idempotência: requisição já em processamento ou com dados divergentes.',
      };
    case 422:
      return {
        kind: 'SCHEMA_ERROR',
        status: 422,
        retryable: false,
        message: detail || 'Campos obrigatórios inválidos ou malformados.',
      };
    default:
      return {
        kind: 'SERVER_ERROR',
        status,
        retryable: status >= 500,
        message: detail || `Erro inesperado no servidor (HTTP ${status}).`,
      };
  }
}
