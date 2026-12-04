import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { UserRole } from '../types';
import {
  getToken,
  getUser,
  getActiveEmpresaId,
  saveActiveEmpresaId,
  clearTenantData,
  clearAllSessionData,
} from './storage';
import {
  applyRequestHeaders,
  canUseTenantHeader,
  classifyHttpError,
  extractApiErrorMessage,
} from './httpPolicy';

// URL base da API Gestor MEI (usa EXPO_PUBLIC_API_URL em homologação local; fallback para produção)
export const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_URL?.trim() || 'https://gestor-mei-api.onrender.com';

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000,
  headers: {
    Accept: 'application/json',
  },
});

export type SecurityEvent =
  | { type: 'UNAUTHORIZED'; detail?: string }
  | { type: 'PASSWORD_CHANGE_REQUIRED'; detail: string }
  | { type: 'FORBIDDEN_OPERATOR'; detail: string }
  | { type: 'FORBIDDEN_CONSULTOR_EMPRESA'; detail: string }
  | { type: 'FORBIDDEN_CROSS_TENANT'; detail: string }
  | { type: 'EMPRESA_SUSPENSA'; detail: string };

export type SecurityEventHandler = (event: SecurityEvent) => void;

let securityHandler: SecurityEventHandler | null = null;
let activeUserRole: UserRole | null = null;

export function setSecurityHandler(handler: SecurityEventHandler | null) {
  securityHandler = handler;
}

export function setActiveUserRole(role: UserRole | null) {
  activeUserRole = role;
}

api.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
  const token = await getToken();
  let role: UserRole | null = activeUserRole;
  if (!role && token) {
    const storedUser = await getUser();
    role = storedUser?.role ?? null;
  }

  const activeEmpresaId = canUseTenantHeader(role) ? await getActiveEmpresaId() : null;

  return applyRequestHeaders(config, {
    token,
    userRole: role,
    activeEmpresaId,
  });
});

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<{ detail?: string; error?: string }>) => {
    if (error.response) {
      const classified = classifyHttpError({
        status: error.response.status,
        data: error.response.data,
        headers: error.response.headers,
        config: error.config,
      });

      switch (classified.kind) {
        case 'LOGIN_UNAUTHORIZED':
          // 401 no POST /api/auth/login retorna diretamente ao formulário de login
          break;
        case 'SESSION_EXPIRED':
          activeUserRole = null;
          await clearAllSessionData();
          if (securityHandler) {
            securityHandler({ type: 'UNAUTHORIZED', detail: classified.detail });
          }
          break;
        case 'PASSWORD_CHANGE_REQUIRED':
          if (securityHandler) {
            securityHandler({
              type: 'PASSWORD_CHANGE_REQUIRED',
              detail: classified.detail,
            });
          }
          break;
        case 'FORBIDDEN_OPERATOR':
          if (securityHandler) {
            securityHandler({
              type: 'FORBIDDEN_OPERATOR',
              detail: classified.detail,
            });
          }
          break;
        case 'FORBIDDEN_CONSULTOR_EMPRESA':
          await saveActiveEmpresaId(null);
          await clearTenantData();
          if (securityHandler) {
            securityHandler({
              type: 'FORBIDDEN_CONSULTOR_EMPRESA',
              detail: classified.detail,
            });
          }
          break;
        case 'FORBIDDEN_CROSS_TENANT':
          await saveActiveEmpresaId(null);
          if (securityHandler) {
            securityHandler({
              type: 'FORBIDDEN_CROSS_TENANT',
              detail: classified.detail,
            });
          }
          break;
        case 'EMPRESA_SUSPENSA':
          if (securityHandler) {
            securityHandler({
              type: 'EMPRESA_SUSPENSA',
              detail: classified.detail,
            });
          }
          break;
        case 'RATE_LIMIT_EXCEEDED':
          (error as AxiosError & {
            rateLimit?: { retryAfterSeconds: number; detail?: string; message: string };
          }).rateLimit = {
            retryAfterSeconds: classified.retryAfterSeconds,
            detail: classified.detail,
            message: classified.message,
          };
          break;
        default:
          break;
      }
    }
    return Promise.reject(error);
  }
);

export { extractApiErrorMessage, classifyHttpError };
export default api;
