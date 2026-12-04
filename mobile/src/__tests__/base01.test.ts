import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPRESA_PATHS,
  FORBIDDEN_DETAIL_CONSULTOR_EMPRESA,
  FORBIDDEN_DETAIL_CROSS_TENANT,
  FORBIDDEN_DETAIL_OPERATOR,
  FORBIDDEN_DETAIL_PASSWORD_CHANGE,
  LEGAL_PATHS,
  applyRequestHeaders,
  canUseTenantHeader,
  classifyHttpError,
  extractApiErrorMessage,
  isFormDataPayload,
  isLoginRequest,
  parseRetryAfterSeconds,
} from '../services/httpPolicy.ts';
import {
  canAccessFiscalNavigation,
  isScreenAllowedForRole,
  mapClienteConsultorToItem,
  resolveGuardScreen,
  resolvePostAuthScreen,
} from '../services/navigationPolicy.ts';
import type { User } from '../types/index.ts';

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 1,
    nome: 'Usuário Teste',
    email: 'teste@gestormei.com.br',
    role: 'OWNER',
    ativo: true,
    empresa_id: 10,
    created_at: '2026-11-27T00:00:00Z',
    must_change_password: false,
    ...overrides,
  };
}

describe('MOBILE-NFE-04-BASE-01: HTTP Policy, Multiempresa, CONSULTOR e LEGAL-01', () => {
  it('1. 401 no POST /api/auth/login não limpa sessão e retorna ao formulário', () => {
    assert.equal(isLoginRequest({ method: 'POST', url: '/api/auth/login' }), true);
    assert.equal(
      isLoginRequest({ method: 'post', url: 'https://gestor-mei-api.onrender.com/api/auth/login' }),
      true
    );
    assert.equal(isLoginRequest({ method: 'GET', url: '/api/auth/me' }), false);

    const login401 = classifyHttpError({
      status: 401,
      data: { detail: 'E-mail ou senha incorretos.' },
      config: { method: 'POST', url: '/api/auth/login' },
    });

    assert.equal(login401.kind, 'LOGIN_UNAUTHORIZED');
    assert.equal(login401.shouldClearSession, false);
    assert.equal(login401.detail, 'E-mail ou senha incorretos.');
  });

  it('2. 401 em requisição autenticada trata sessão expirada', () => {
    const auth401 = classifyHttpError({
      status: 401,
      data: { detail: 'Token inválido ou expirado.' },
      config: { method: 'GET', url: '/api/dashboard' },
    });

    assert.equal(auth401.kind, 'SESSION_EXPIRED');
    assert.equal(auth401.shouldClearSession, true);
  });

  it('3. Header X-Empresa-ID enviado somente para MASTER e CONSULTOR', () => {
    assert.equal(canUseTenantHeader('MASTER'), true);
    assert.equal(canUseTenantHeader('CONSULTOR'), true);
    assert.equal(canUseTenantHeader('OWNER'), false);
    assert.equal(canUseTenantHeader('ADMIN'), false);
    assert.equal(canUseTenantHeader('OPERATOR'), false);
    assert.equal(canUseTenantHeader('OPERADOR'), false);

    const masterConfig = applyRequestHeaders(
      { method: 'GET', url: '/api/dashboard', headers: { Accept: 'application/json' } },
      { token: 'jwt-1', userRole: 'MASTER', activeEmpresaId: 42 }
    );
    assert.equal(masterConfig.headers['Authorization'], 'Bearer jwt-1');
    assert.equal(masterConfig.headers['X-Empresa-ID'], '42');

    const consultorConfig = applyRequestHeaders(
      { method: 'GET', url: '/api/dashboard', headers: {} },
      { token: 'jwt-2', userRole: 'CONSULTOR', activeEmpresaId: 99 }
    );
    assert.equal(consultorConfig.headers['X-Empresa-ID'], '99');

    for (const role of ['OWNER', 'ADMIN', 'OPERATOR', 'OPERADOR'] as const) {
      const restrictedConfig = applyRequestHeaders(
        {
          method: 'GET',
          url: '/api/dashboard',
          headers: { 'X-Empresa-ID': '999' },
        },
        { token: 'jwt-3', userRole: role, activeEmpresaId: 10 }
      );
      assert.equal(restrictedConfig.headers['Authorization'], 'Bearer jwt-3');
      assert.equal(restrictedConfig.headers['X-Empresa-ID'], undefined);
    }

    const loginConfig = applyRequestHeaders(
      {
        method: 'POST',
        url: '/api/auth/login',
        headers: { Authorization: 'Bearer old', 'X-Empresa-ID': '5' },
        data: { email: 'a@b.com', password: '123' },
      },
      { token: 'old', userRole: 'MASTER', activeEmpresaId: 5 }
    );
    assert.equal(loginConfig.headers['Authorization'], undefined);
    assert.equal(loginConfig.headers['X-Empresa-ID'], undefined);
    assert.equal(loginConfig.headers['Content-Type'], 'application/json');
  });

  it('4. HTTP 403 trata todos os literais documentados do backend', () => {
    const pwdChange = classifyHttpError({
      status: 403,
      data: { detail: FORBIDDEN_DETAIL_PASSWORD_CHANGE },
    });
    assert.equal(pwdChange.kind, 'PASSWORD_CHANGE_REQUIRED');

    const operator403 = classifyHttpError({
      status: 403,
      data: { detail: FORBIDDEN_DETAIL_OPERATOR },
    });
    assert.equal(operator403.kind, 'FORBIDDEN_OPERATOR');

    const consultor403 = classifyHttpError({
      status: 403,
      data: { detail: FORBIDDEN_DETAIL_CONSULTOR_EMPRESA },
    });
    assert.equal(consultor403.kind, 'FORBIDDEN_CONSULTOR_EMPRESA');
    if (consultor403.kind === 'FORBIDDEN_CONSULTOR_EMPRESA') {
      assert.equal(consultor403.shouldClearActiveEmpresa, true);
    }

    const crossTenant403 = classifyHttpError({
      status: 403,
      data: { detail: FORBIDDEN_DETAIL_CROSS_TENANT },
    });
    assert.equal(crossTenant403.kind, 'FORBIDDEN_CROSS_TENANT');
    if (crossTenant403.kind === 'FORBIDDEN_CROSS_TENANT') {
      assert.equal(crossTenant403.shouldClearActiveEmpresa, true);
    }

    const suspensa403 = classifyHttpError({
      status: 403,
      data: { detail: 'Empresa suspensa temporariamente pela administração: Inadimplência.' },
    });
    assert.equal(suspensa403.kind, 'EMPRESA_SUSPENSA');
  });

  it('5. HTTP 429 lê Retry-After válido ou utiliza fallback de 60 segundos', () => {
    assert.equal(parseRetryAfterSeconds({ 'Retry-After': '120' }), 120);
    assert.equal(parseRetryAfterSeconds({ 'retry-after': '45' }), 45);
    assert.equal(
      parseRetryAfterSeconds({ 'Retry-After': 'Fri, 27 Nov 2026 18:02:00 GMT' }, Date.parse('Fri, 27 Nov 2026 18:00:00 GMT')),
      120
    );
    assert.equal(parseRetryAfterSeconds({}), 60);
    assert.equal(parseRetryAfterSeconds({ 'Retry-After': '0' }), 60);
    assert.equal(parseRetryAfterSeconds({ 'Retry-After': '-10' }), 60);
    assert.equal(parseRetryAfterSeconds({ 'Retry-After': 'valor-invalido' }), 60);

    const rateLimitErr = classifyHttpError({
      status: 429,
      data: {
        error: 'rate_limit_exceeded',
        detail: 'Muitas requisições.',
      },
      headers: { 'Retry-After': '90' },
    });
    assert.equal(rateLimitErr.kind, 'RATE_LIMIT_EXCEEDED');
    if (rateLimitErr.kind === 'RATE_LIMIT_EXCEEDED') {
      assert.equal(rateLimitErr.retryAfterSeconds, 90);
      assert.match(rateLimitErr.message, /90 segundos/);
    }

    const msgFallback = extractApiErrorMessage(
      {
        response: {
          status: 429,
          data: { error: 'rate_limit_exceeded' },
          headers: {},
        },
        config: { method: 'POST', url: '/api/auth/login' },
      },
      'Erro padrão'
    );
    assert.match(msgFallback, /60 segundos/);
  });

  it('6. FormData não recebe Content-Type application/json e preserva headers de autenticação', () => {
    const mockFormData = new FormData();
    mockFormData.append('arquivo', 'conteudo');
    assert.equal(isFormDataPayload(mockFormData), true);

    const rnFormDataLike = {
      _parts: [['file', { uri: 'file://nota.xml' }]],
      append() {},
    };
    assert.equal(isFormDataPayload(rnFormDataLike), true);

    const reqConfig = applyRequestHeaders(
      {
        method: 'POST',
        url: '/api/empresa/logo',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        data: mockFormData,
      },
      { token: 'jwt-upload', userRole: 'MASTER', activeEmpresaId: 15 }
    );

    assert.equal(reqConfig.headers['Content-Type'], undefined);
    assert.equal(reqConfig.headers['Authorization'], 'Bearer jwt-upload');
    assert.equal(reqConfig.headers['X-Empresa-ID'], '15');
    assert.equal(reqConfig.headers['Accept'], 'application/json');
  });

  it('7. LEGAL-01 utiliza /api/legal/* e falha na consulta não é interpretada como aceite', () => {
    assert.equal(LEGAL_PATHS.STATUS, '/api/legal/status');
    assert.equal(LEGAL_PATHS.DOCUMENTO('TERMOS_USO'), '/api/legal/documentos/TERMOS_USO');
    assert.equal(LEGAL_PATHS.ACEITAR, '/api/legal/aceitar');
    assert.equal(EMPRESA_PATHS.TODAS_EMPRESAS_MASTER, '/api/empresa/todas');

    const failOn404 = resolvePostAuthScreen({
      user: makeUser({ role: 'OWNER' }),
      legalStatusResult: { ok: false, errorMessage: 'HTTP 404 Not Found' },
      activeEmpresaId: null,
    });
    assert.equal(failOn404.screen, 'LEGAL_01_TERMOS');
    assert.equal(failOn404.legalError, 'HTTP 404 Not Found');

    const pending = resolvePostAuthScreen({
      user: makeUser({ role: 'CONSULTOR' }),
      legalStatusResult: {
        ok: true,
        status: { tem_pendencias: false, all_accepted: false, pendencias: [] },
      },
      activeEmpresaId: 7,
    });
    assert.equal(pending.screen, 'LEGAL_01_TERMOS');
  });

  it('8. Multiempresa, seleção de empresa, perfil OPERATOR e identificador id do CONSULTOR', () => {
    const legalOk = {
      ok: true as const,
      status: { tem_pendencias: false, all_accepted: true, pendencias: [] },
    };

    // MASTER sem empresa -> SELECAO_EMPRESA; com empresa -> DASHBOARD
    assert.equal(
      resolvePostAuthScreen({
        user: makeUser({ role: 'MASTER', empresa_id: null }),
        legalStatusResult: legalOk,
        activeEmpresaId: null,
      }).screen,
      'SELECAO_EMPRESA'
    );
    assert.equal(
      resolvePostAuthScreen({
        user: makeUser({ role: 'MASTER', empresa_id: null }),
        legalStatusResult: legalOk,
        activeEmpresaId: 3,
      }).screen,
      'DASHBOARD'
    );

    // CONSULTOR sem empresa -> SELECAO_EMPRESA; com empresa -> DASHBOARD
    assert.equal(
      resolvePostAuthScreen({
        user: makeUser({ role: 'CONSULTOR', empresa_id: null }),
        legalStatusResult: legalOk,
        activeEmpresaId: null,
      }).screen,
      'SELECAO_EMPRESA'
    );
    assert.equal(
      resolvePostAuthScreen({
        user: makeUser({ role: 'CONSULTOR', empresa_id: null }),
        legalStatusResult: legalOk,
        activeEmpresaId: 8,
      }).screen,
      'DASHBOARD'
    );

    // OWNER e ADMIN permanecem vinculados à própria empresa sem seleção manual
    assert.equal(
      resolvePostAuthScreen({
        user: makeUser({ role: 'OWNER', empresa_id: 1 }),
        legalStatusResult: legalOk,
        activeEmpresaId: null,
      }).screen,
      'DASHBOARD'
    );
    assert.equal(
      resolvePostAuthScreen({
        user: makeUser({ role: 'ADMIN', empresa_id: 1 }),
        legalStatusResult: legalOk,
        activeEmpresaId: null,
      }).screen,
      'DASHBOARD'
    );
    assert.equal(isScreenAllowedForRole('SELECAO_EMPRESA', 'OWNER'), false);
    assert.equal(isScreenAllowedForRole('SELECAO_EMPRESA', 'ADMIN'), false);
    assert.equal(resolveGuardScreen('SELECAO_EMPRESA', makeUser({ role: 'OWNER' }), null), 'DASHBOARD');

    // OPERATOR não acessa navegação fiscal
    assert.equal(canAccessFiscalNavigation('OPERATOR'), false);
    assert.equal(canAccessFiscalNavigation('OPERADOR'), false);
    assert.equal(canAccessFiscalNavigation('OWNER'), true);
    assert.equal(canAccessFiscalNavigation('MASTER'), true);
    assert.equal(canAccessFiscalNavigation('CONSULTOR'), true);

    // Mapeamento CONSULTOR usa `id` do contrato backend
    const mapped = mapClienteConsultorToItem({
      id: 77,
      nome_fantasia: 'Padaria Central',
      nome_empresarial: 'Padaria Central MEI',
      cnpj: '12.345.678/0001-90',
    });
    assert.equal(mapped.id, 77);
    assert.equal(mapped.nome, 'Padaria Central');
    assert.equal(mapped.subtitulo, 'Padaria Central MEI');
  });
});
