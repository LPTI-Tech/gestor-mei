import api from './api';
import { LEGAL_PATHS } from './httpPolicy';
import { LegalStatusResponse, LegalDocument } from '../types';

export const legalService = {
  /**
   * Consulta o status de conformidade jurídica do usuário autenticado.
   * Contrato: GET /api/legal/status
   */
  async getStatus(): Promise<LegalStatusResponse> {
    const response = await api.get<LegalStatusResponse>(LEGAL_PATHS.STATUS);
    return response.data;
  },

  /**
   * Obtém o texto oficial de um documento jurídico vigente por tipo.
   * Contrato: GET /api/legal/documentos/{doc_type}
   */
  async getDocumento(docType: string): Promise<LegalDocument> {
    const response = await api.get<LegalDocument>(LEGAL_PATHS.DOCUMENTO(docType));
    return response.data;
  },

  /**
   * Registra o consentimento formal e imutável para documentos jurídicos vigentes.
   * Contrato: POST /api/legal/aceitar
   */
  async registrarAceite(documentTypes: string[]): Promise<any> {
    const response = await api.post(LEGAL_PATHS.ACEITAR, {
      document_types: documentTypes,
    });
    return response.data;
  },
};
