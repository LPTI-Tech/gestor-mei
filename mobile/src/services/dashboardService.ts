import api from './api';
import { DashboardMetrics } from '../types';

export const dashboardService = {
  /**
   * Consulta os indicadores essenciais do painel de controle (somente leitura).
   * Contrato: GET /api/dashboard
   */
  async getMetrics(): Promise<DashboardMetrics> {
    const response = await api.get<DashboardMetrics>('/api/dashboard');
    return response.data;
  },
};
