import api from './api';
import { EMPRESA_PATHS } from './httpPolicy';
import { ClienteConsultorItem, EmpresaMasterItem } from '../types';

export const empresaService = {
  /**
   * Lista as empresas clientes vinculadas a um perfil CONSULTOR.
   * Contrato: GET /api/consultor/clientes
   */
  async getClientesConsultor(): Promise<ClienteConsultorItem[]> {
    const response = await api.get<ClienteConsultorItem[]>(EMPRESA_PATHS.CLIENTES_CONSULTOR);
    return response.data;
  },

  /**
   * Lista todas as empresas da plataforma cadastradas (perfil MASTER).
   * Contrato: GET /api/empresa/todas
   */
  async getTodasEmpresasMaster(): Promise<EmpresaMasterItem[]> {
    const response = await api.get<EmpresaMasterItem[]>(EMPRESA_PATHS.TODAS_EMPRESAS_MASTER);
    return response.data;
  },
};
