import api from './api';
import { AuthToken, AuthMeResponse } from '../types';

export interface TrocarSenhaPayload {
  senha_atual: string;
  nova_senha: string;
  confirmacao_nova_senha: string;
}

export interface TrocarSenhaResponse {
  mensagem: string;
  must_change_password: boolean;
}

export const authService = {
  /**
   * Realiza login local com credenciais e-mail e senha.
   * Contrato: POST /api/auth/login
   */
  async login(email: string, password: string): Promise<AuthToken> {
    const response = await api.post<AuthToken>('/api/auth/login', {
      email: email.trim().toLowerCase(),
      password,
    });
    return response.data;
  },

  /**
   * Obtém os dados do perfil do usuário e da empresa ativa vinculada.
   * Contrato: GET /api/auth/me
   */
  async getMe(): Promise<AuthMeResponse> {
    const response = await api.get<AuthMeResponse>('/api/auth/me');
    return response.data;
  },

  /**
   * Executa a troca obrigatória de senha no primeiro acesso (Sprint SEC-01).
   * Contrato: POST /api/auth/trocar-senha-primeiro-acesso
   */
  async trocarSenhaPrimeiroAcesso(payload: TrocarSenhaPayload): Promise<TrocarSenhaResponse> {
    const response = await api.post<TrocarSenhaResponse>(
      '/api/auth/trocar-senha-primeiro-acesso',
      payload
    );
    return response.data;
  },
};
