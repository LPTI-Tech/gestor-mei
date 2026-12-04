import type { UserRole } from '../types';

export const LOGIN_ENDPOINT_PATH = '/api/auth/login';

export const LEGAL_PATHS = {
  STATUS: '/api/legal/status',
  DOCUMENTO: (docType: string) => `/api/legal/documentos/${docType}`,
  ACEITAR: '/api/legal/aceitar',
} as const;

export const EMPRESA_PATHS = {
  CLIENTES_CONSULTOR: '/api/consultor/clientes',
  TODAS_EMPRESAS_MASTER: '/api/empresa/todas',
} as const;

// Literais exatos documentados no backend (backend/app/dependencies.py)
export const FORBIDDEN_DETAIL_PASSWORD_CHANGE = 'PASSWORD_CHANGE_REQUIRED';
export const FORBIDDEN_DETAIL_OPERATOR = 'Acesso não autorizado para o perfil OPERADOR.';
export const FORBIDDEN_DETAIL_CONSULTOR_EMPRESA =
  'Consultor não possui autorização para acessar esta empresa.';
export const FORBIDDEN_DETAIL_CROSS_TENANT = 'Acesso não autorizado a dados de outra empresa.';
export const FORBIDDEN_DETAIL_EMPRESA_SUSPENSA_PREFIX =
  'Empresa suspensa temporariamente pela administração';

// Rate limit padronizado do backend (backend/app/rate_limiter.py)
export const RATE_LIMIT_ERROR_CODE = 'rate_limit_exceeded';
export const DEFAULT_RETRY_AFTER_SECONDS = 60;

export interface RequestHeaderConfigLike {
  method?: string;
  url?: string;
  headers?: any;
  data?: unknown;
}

export interface RequestHeaderContext {
  token: string | null;
  userRole: UserRole | string | null;
  activeEmpresaId: number | null;
}

export type HttpErrorClassification =
  | { kind: 'LOGIN_UNAUTHORIZED'; shouldClearSession: false; detail?: string }
  | { kind: 'SESSION_EXPIRED'; shouldClearSession: true; detail?: string }
  | { kind: 'PASSWORD_CHANGE_REQUIRED'; detail: string }
  | { kind: 'FORBIDDEN_OPERATOR'; detail: string }
  | { kind: 'FORBIDDEN_CONSULTOR_EMPRESA'; detail: string; shouldClearActiveEmpresa: true }
  | { kind: 'FORBIDDEN_CROSS_TENANT'; detail: string; shouldClearActiveEmpresa: true }
  | { kind: 'EMPRESA_SUSPENSA'; detail: string }
  | { kind: 'RATE_LIMIT_EXCEEDED'; retryAfterSeconds: number; detail?: string; message: string }
  | { kind: 'OTHER'; detail?: string };

function normalizeRequestPath(url?: string): string {
  if (!url || typeof url !== 'string') {
    return '';
  }
  const withoutQuery = url.split('?')[0].split('#')[0].trim();
  if (withoutQuery.startsWith('http://') || withoutQuery.startsWith('https://')) {
    try {
      const parsed = new URL(withoutQuery);
      return parsed.pathname.replace(/\/+$/, '');
    } catch {
      return withoutQuery.replace(/\/+$/, '');
    }
  }
  return withoutQuery.replace(/\/+$/, '');
}

export function isLoginRequest(config?: { method?: string; url?: string }): boolean {
  if (!config) {
    return false;
  }
  const method = (config.method || 'GET').toUpperCase();
  if (method !== 'POST') {
    return false;
  }
  const path = normalizeRequestPath(config.url);
  return path === LOGIN_ENDPOINT_PATH || path.endsWith(LOGIN_ENDPOINT_PATH);
}

export function canUseTenantHeader(role?: UserRole | string | null): boolean {
  return role === 'MASTER' || role === 'CONSULTOR';
}

export function isFormDataPayload(data: unknown): boolean {
  if (!data || typeof data !== 'object') {
    return false;
  }
  if (typeof FormData !== 'undefined' && data instanceof FormData) {
    return true;
  }
  const candidate = data as { append?: unknown; _parts?: unknown };
  if (typeof candidate.append !== 'function') {
    return false;
  }
  return (
    Array.isArray(candidate._parts) ||
    Object.prototype.toString.call(data) === '[object FormData]'
  );
}

function getHeaderValue(headers: any, name: string): unknown {
  if (!headers) {
    return undefined;
  }
  if (typeof headers.get === 'function') {
    return headers.get(name);
  }
  const target = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === target) {
      return headers[key];
    }
  }
  return undefined;
}

function hasHeader(headers: any, name: string): boolean {
  if (!headers) {
    return false;
  }
  if (typeof headers.has === 'function') {
    return Boolean(headers.has(name));
  }
  const target = name.toLowerCase();
  return Object.keys(headers).some(
    (key) => key.toLowerCase() === target && headers[key] !== undefined && headers[key] !== null
  );
}

function setHeaderValue(headers: any, name: string, value: string): void {
  if (!headers) {
    return;
  }
  if (typeof headers.set === 'function') {
    headers.set(name, value);
    return;
  }
  headers[name] = value;
}

function deleteHeaderValue(headers: any, name: string): void {
  if (!headers) {
    return;
  }
  if (typeof headers.delete === 'function') {
    headers.delete(name);
  }
  const target = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === target) {
      delete headers[key];
    }
  }
}

export function parseRetryAfterSeconds(headers?: any, nowMs: number = Date.now()): number {
  const raw = getHeaderValue(headers, 'retry-after');
  if (raw === undefined || raw === null) {
    return DEFAULT_RETRY_AFTER_SECONDS;
  }

  const trimmed = String(raw).trim();
  if (!trimmed) {
    return DEFAULT_RETRY_AFTER_SECONDS;
  }

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds > 0) {
      return seconds;
    }
    return DEFAULT_RETRY_AFTER_SECONDS;
  }

  const parsedMs = Date.parse(trimmed);
  if (Number.isFinite(parsedMs)) {
    const diffSeconds = Math.ceil((parsedMs - nowMs) / 1000);
    if (diffSeconds > 0) {
      return diffSeconds;
    }
  }

  return DEFAULT_RETRY_AFTER_SECONDS;
}

export function applyRequestHeaders<T extends RequestHeaderConfigLike>(
  config: T,
  context: RequestHeaderContext
): T {
  if (!config.headers) {
    config.headers = {};
  }

  if (isLoginRequest(config)) {
    deleteHeaderValue(config.headers, 'Authorization');
    deleteHeaderValue(config.headers, 'X-Empresa-ID');
  } else {
    if (context.token) {
      setHeaderValue(config.headers, 'Authorization', `Bearer ${context.token}`);
    } else {
      deleteHeaderValue(config.headers, 'Authorization');
    }

    if (
      canUseTenantHeader(context.userRole) &&
      context.activeEmpresaId !== null &&
      context.activeEmpresaId !== undefined
    ) {
      setHeaderValue(config.headers, 'X-Empresa-ID', String(context.activeEmpresaId));
    } else {
      deleteHeaderValue(config.headers, 'X-Empresa-ID');
    }
  }

  if (isFormDataPayload(config.data)) {
    deleteHeaderValue(config.headers, 'Content-Type');
  } else if (
    config.data !== undefined &&
    config.data !== null &&
    !hasHeader(config.headers, 'Content-Type')
  ) {
    setHeaderValue(config.headers, 'Content-Type', 'application/json');
  }

  return config;
}

export function classifyHttpError(input: {
  status?: number;
  data?: any;
  headers?: any;
  config?: { method?: string; url?: string };
}): HttpErrorClassification {
  const status = input.status;
  const detail = typeof input.data?.detail === 'string' ? input.data.detail : undefined;
  const errorCode = typeof input.data?.error === 'string' ? input.data.error : undefined;

  if (status === 401) {
    if (isLoginRequest(input.config)) {
      return {
        kind: 'LOGIN_UNAUTHORIZED',
        shouldClearSession: false,
        detail,
      };
    }
    return {
      kind: 'SESSION_EXPIRED',
      shouldClearSession: true,
      detail,
    };
  }

  if (status === 403 && detail) {
    if (detail === FORBIDDEN_DETAIL_PASSWORD_CHANGE) {
      return { kind: 'PASSWORD_CHANGE_REQUIRED', detail };
    }
    if (detail === FORBIDDEN_DETAIL_OPERATOR) {
      return { kind: 'FORBIDDEN_OPERATOR', detail };
    }
    if (detail === FORBIDDEN_DETAIL_CONSULTOR_EMPRESA) {
      return {
        kind: 'FORBIDDEN_CONSULTOR_EMPRESA',
        detail,
        shouldClearActiveEmpresa: true,
      };
    }
    if (detail === FORBIDDEN_DETAIL_CROSS_TENANT) {
      return {
        kind: 'FORBIDDEN_CROSS_TENANT',
        detail,
        shouldClearActiveEmpresa: true,
      };
    }
    if (detail.startsWith(FORBIDDEN_DETAIL_EMPRESA_SUSPENSA_PREFIX)) {
      return { kind: 'EMPRESA_SUSPENSA', detail };
    }
  }

  if (status === 429 && errorCode === RATE_LIMIT_ERROR_CODE) {
    const retryAfterSeconds = parseRetryAfterSeconds(input.headers);
    return {
      kind: 'RATE_LIMIT_EXCEEDED',
      retryAfterSeconds,
      detail,
      message: `Muitas requisições. Aguarde ${retryAfterSeconds} segundos antes de tentar novamente.`,
    };
  }

  return { kind: 'OTHER', detail };
}

export function extractApiErrorMessage(err: any, fallbackMessage: string): string {
  if (!err?.response) {
    return fallbackMessage;
  }

  const classified = classifyHttpError({
    status: err.response.status,
    data: err.response.data,
    headers: err.response.headers,
    config: err.config,
  });

  if (classified.kind === 'RATE_LIMIT_EXCEEDED') {
    return classified.message;
  }

  if (classified.detail) {
    return classified.detail;
  }

  return fallbackMessage;
}
