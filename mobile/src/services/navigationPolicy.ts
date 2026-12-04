import type {
  AppScreen,
  ClienteConsultorItem,
  LegalStatusResponse,
  User,
  UserRole,
} from '../types';

export interface ItemEmpresaSelecao {
  id: number;
  nome: string;
  cnpj: string;
  subtitulo?: string;
}

export type LegalStatusCheckResult =
  | { ok: true; status: LegalStatusResponse }
  | { ok: false; errorMessage: string };

// Conjunto de telas fiscais restritas no cliente mobile (bloqueadas para OPERATOR/OPERADOR).
export const FISCAL_SCREENS: ReadonlySet<string> = new Set<string>([
  'NFE_PREVIEW',
  'NFC_SCANNER',
  'COMPRA_MANUAL',
]);

export function isMultiEmpresaRole(role?: UserRole | string | null): boolean {
  return role === 'MASTER' || role === 'CONSULTOR';
}

export function isOperatorRole(role?: UserRole | string | null): boolean {
  return role === 'OPERATOR' || role === 'OPERADOR';
}

/**
 * Restrição visual de navegação fiscal no cliente mobile.
 * Nota: não substitui a validação RBAC aplicada no backend.
 */
export function canAccessFiscalNavigation(role?: UserRole | string | null): boolean {
  return Boolean(role) && !isOperatorRole(role);
}

export function isScreenAllowedForRole(
  screen: AppScreen,
  role?: UserRole | string | null
): boolean {
  if (screen === 'SELECAO_EMPRESA') {
    return isMultiEmpresaRole(role);
  }
  if (FISCAL_SCREENS.has(screen)) {
    return canAccessFiscalNavigation(role);
  }
  return true;
}

export function resolvePostAuthScreen(params: {
  user: User;
  legalStatusResult: LegalStatusCheckResult;
  activeEmpresaId: number | null;
}): { screen: AppScreen; legalError: string | null } {
  const { user, legalStatusResult, activeEmpresaId } = params;

  // 1. SEC-01: troca obrigatória de senha no primeiro acesso
  if (user.must_change_password) {
    return { screen: 'SEC_01_SENHA', legalError: null };
  }

  // 2. LEGAL-01: falha de comunicação ou HTTP 404 NUNCA é interpretada como aceite concluído
  if (!legalStatusResult.ok) {
    return {
      screen: 'LEGAL_01_TERMOS',
      legalError: legalStatusResult.errorMessage,
    };
  }

  if (
    legalStatusResult.status.tem_pendencias ||
    legalStatusResult.status.all_accepted !== true
  ) {
    return { screen: 'LEGAL_01_TERMOS', legalError: null };
  }

  // 3. MULTIEMPRESA: MASTER e CONSULTOR sem empresa ativa selecionada vão para seleção
  if (isMultiEmpresaRole(user.role) && !activeEmpresaId) {
    return { screen: 'SELECAO_EMPRESA', legalError: null };
  }

  // 4. OWNER, ADMIN, OPERATOR e multiempresa com empresa ativa seguem para o Dashboard
  return { screen: 'DASHBOARD', legalError: null };
}

export function resolveGuardScreen(
  currentScreen: AppScreen,
  user: User | null,
  activeEmpresaId: number | null
): AppScreen {
  if (!user) {
    return currentScreen;
  }

  if (currentScreen === 'SELECAO_EMPRESA' && !isMultiEmpresaRole(user.role)) {
    return 'DASHBOARD';
  }

  if (
    (currentScreen === 'DASHBOARD' || FISCAL_SCREENS.has(currentScreen)) &&
    isMultiEmpresaRole(user.role) &&
    !activeEmpresaId
  ) {
    return 'SELECAO_EMPRESA';
  }

  if (!isScreenAllowedForRole(currentScreen, user.role)) {
    return 'DASHBOARD';
  }

  return currentScreen;
}

export function mapClienteConsultorToItem(cliente: ClienteConsultorItem): ItemEmpresaSelecao {
  return {
    id: cliente.id,
    nome: cliente.nome_fantasia || cliente.nome_empresarial,
    cnpj: cliente.cnpj,
    subtitulo: cliente.nome_empresarial,
  };
}
