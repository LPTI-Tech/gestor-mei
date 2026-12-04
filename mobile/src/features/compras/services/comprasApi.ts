import api from '../../../services/api';
import { COMPRAS_ENDPOINTS, COMPRA_UPLOAD_FORM_FIELD } from '../contracts/endpoints';
import type {
  CompraManualCreate,
  CompraManualResponse,
  FornecedorResponse,
  ProdutoCadastroRapidoCreate,
  ProdutoCompraItem,
  UploadComprovanteResponse,
} from '../types/compras';
import type { SelectedComprovanteFile } from '../validation/comprovanteValidation';

export const comprasApi = {
  async uploadComprovante(file: SelectedComprovanteFile): Promise<UploadComprovanteResponse> {
    const formData = new FormData();
    if (file.file && typeof Blob !== 'undefined' && file.file instanceof Blob) {
      formData.append(COMPRA_UPLOAD_FORM_FIELD, file.file, file.name);
    } else {
      formData.append(COMPRA_UPLOAD_FORM_FIELD, {
        uri: file.uri,
        name: file.name,
        type: file.mimeType || 'application/octet-stream',
      } as any);
    }

    const res = await api.post<UploadComprovanteResponse>(
      COMPRAS_ENDPOINTS.UPLOAD_COMPROVANTE,
      formData
    );
    return res.data;
  },

  async getFornecedoresSugestoes(): Promise<FornecedorResponse[]> {
    const res = await api.get<FornecedorResponse[]>(COMPRAS_ENDPOINTS.FORNECEDORES_SUGESTOES);
    return res.data;
  },

  async getProdutosAtivos(): Promise<ProdutoCompraItem[]> {
    const res = await api.get<ProdutoCompraItem[]>(COMPRAS_ENDPOINTS.PRODUTOS_ATIVOS);
    return res.data;
  },

  async criarProdutoRapido(payload: ProdutoCadastroRapidoCreate): Promise<ProdutoCompraItem> {
    const res = await api.post<ProdutoCompraItem>(COMPRAS_ENDPOINTS.PRODUTOS_CRIAR, payload);
    return res.data;
  },

  async criarCompraManual(payload: CompraManualCreate): Promise<CompraManualResponse> {
    const res = await api.post<CompraManualResponse>(COMPRAS_ENDPOINTS.CRIAR_MANUAL, payload, {
      headers: {
        'Idempotency-Key': payload.idempotency_key,
      },
    });
    return res.data;
  },
};
