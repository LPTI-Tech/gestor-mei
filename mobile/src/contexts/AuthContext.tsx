import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { User, Empresa, AppScreen, AuthToken, LegalStatusResponse } from '../types';
import { authService, TrocarSenhaPayload } from '../services/authService';
import { legalService } from '../services/legalService';
import {
  saveToken,
  getToken,
  saveUser,
  getUser,
  saveEmpresa,
  saveActiveEmpresaId,
  getActiveEmpresaId,
  clearTenantData,
  clearAllSessionData,
} from '../services/storage';
import {
  setSecurityHandler,
  setActiveUserRole,
  extractApiErrorMessage,
  classifyHttpError,
} from '../services/api';
import {
  canAccessFiscalNavigation,
  isMultiEmpresaRole,
  resolveGuardScreen,
  resolvePostAuthScreen,
} from '../services/navigationPolicy';

interface AuthContextData {
  token: string | null;
  user: User | null;
  empresa: Empresa | null;
  activeEmpresaId: number | null;
  tenantVersion: number;
  currentScreen: AppScreen;
  isLoading: boolean;
  legalError: string | null;
  securityNotice: string | null;
  canSwitchEmpresa: boolean;
  canAccessFiscal: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  trocarSenha: (payload: TrocarSenhaPayload) => Promise<void>;
  aceitarTermos: (documentTypes: string[]) => Promise<void>;
  revalidarStatusLegal: () => Promise<LegalStatusResponse>;
  selecionarEmpresa: (empresaId: number | null) => Promise<void>;
  navegarPara: (screen: AppScreen) => void;
  recarregarPerfil: () => Promise<void>;
  clearSecurityNotice: () => void;
}

const AuthContext = createContext<AuthContextData>({} as AuthContextData);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [empresa, setEmpresa] = useState<Empresa | null>(null);
  const [activeEmpresaId, setActiveEmpresaId] = useState<number | null>(null);
  const [tenantVersion, setTenantVersion] = useState<number>(0);
  const [currentScreen, setCurrentScreen] = useState<AppScreen>('SPLASH');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [legalError, setLegalError] = useState<string | null>(null);
  const [securityNotice, setSecurityNotice] = useState<string | null>(null);

  const decidirProximaTelaAposAuth = useCallback(
    async (currentUser: User, currentActiveEmpresaId: number | null): Promise<AppScreen> => {
      if (currentUser.must_change_password) {
        setLegalError(null);
        return 'SEC_01_SENHA';
      }

      try {
        const legalStatus = await legalService.getStatus();
        const decision = resolvePostAuthScreen({
          user: currentUser,
          legalStatusResult: { ok: true, status: legalStatus },
          activeEmpresaId: currentActiveEmpresaId,
        });
        setLegalError(decision.legalError);
        return decision.screen;
      } catch (err: any) {
        const classified = classifyHttpError({
          status: err?.response?.status,
          data: err?.response?.data,
          headers: err?.response?.headers,
          config: err?.config,
        });

        if (classified.kind === 'SESSION_EXPIRED') {
          throw err;
        }
        if (classified.kind === 'PASSWORD_CHANGE_REQUIRED') {
          setLegalError(null);
          return 'SEC_01_SENHA';
        }

        const errorMessage = extractApiErrorMessage(
          err,
          'Não foi possível verificar a conformidade jurídica (LEGAL-01). Tente novamente.'
        );
        const decision = resolvePostAuthScreen({
          user: currentUser,
          legalStatusResult: { ok: false, errorMessage },
          activeEmpresaId: currentActiveEmpresaId,
        });
        setLegalError(decision.legalError);
        return decision.screen;
      }
    },
    []
  );

  const bootstrapSession = useCallback(async () => {
    try {
      setIsLoading(true);
      const savedToken = await getToken();
      const savedUser = await getUser();
      let effectiveEmpresaId = await getActiveEmpresaId();

      if (savedUser) {
        setActiveUserRole(savedUser.role);
        if (!isMultiEmpresaRole(savedUser.role)) {
          effectiveEmpresaId = null;
          await saveActiveEmpresaId(null);
        }
      } else {
        setActiveUserRole(null);
      }

      setActiveEmpresaId(effectiveEmpresaId);

      if (!savedToken) {
        setCurrentScreen('LOGIN');
        return;
      }

      setToken(savedToken);

      // Valida sessão chamando GET /api/auth/me
      const meData = await authService.getMe();
      setActiveUserRole(meData.user.role);
      setUser(meData.user);
      setEmpresa(meData.empresa);
      await saveUser(meData.user);
      await saveEmpresa(meData.empresa);

      if (!isMultiEmpresaRole(meData.user.role)) {
        effectiveEmpresaId = null;
        await saveActiveEmpresaId(null);
        setActiveEmpresaId(null);
      } else if (!meData.empresa) {
        effectiveEmpresaId = null;
        await saveActiveEmpresaId(null);
        setActiveEmpresaId(null);
      }

      const proximaTela = await decidirProximaTelaAposAuth(meData.user, effectiveEmpresaId);
      setCurrentScreen(proximaTela);
    } catch (error) {
      console.warn('[AuthContext] Sessão expirada ou inválida ao inicializar:', error);
      setActiveUserRole(null);
      await clearAllSessionData();
      setToken(null);
      setUser(null);
      setEmpresa(null);
      setActiveEmpresaId(null);
      setLegalError(null);
      setCurrentScreen('LOGIN');
    } finally {
      setIsLoading(false);
    }
  }, [decidirProximaTelaAposAuth]);

  useEffect(() => {
    setSecurityHandler((event) => {
      switch (event.type) {
        case 'UNAUTHORIZED':
          setActiveUserRole(null);
          setToken(null);
          setUser(null);
          setEmpresa(null);
          setActiveEmpresaId(null);
          setLegalError(null);
          setSecurityNotice(null);
          setTenantVersion((v) => v + 1);
          setCurrentScreen('LOGIN');
          break;
        case 'PASSWORD_CHANGE_REQUIRED':
          setUser((prev) => (prev ? { ...prev, must_change_password: true } : null));
          setCurrentScreen('SEC_01_SENHA');
          break;
        case 'FORBIDDEN_CONSULTOR_EMPRESA':
          setEmpresa(null);
          setActiveEmpresaId(null);
          setTenantVersion((v) => v + 1);
          setSecurityNotice(event.detail);
          setCurrentScreen('SELECAO_EMPRESA');
          break;
        case 'FORBIDDEN_CROSS_TENANT':
          setActiveEmpresaId(null);
          setSecurityNotice(event.detail);
          break;
        case 'FORBIDDEN_OPERATOR':
          setSecurityNotice(event.detail);
          setCurrentScreen('DASHBOARD');
          break;
        case 'EMPRESA_SUSPENSA':
          setSecurityNotice(event.detail);
          break;
      }
    });

    bootstrapSession();
  }, [bootstrapSession]);

  const login = async (email: string, password: string): Promise<void> => {
    setIsLoading(true);
    try {
      const tokenData: AuthToken = await authService.login(email, password);

      // Limpa qualquer estado de tenant anterior antes de carregar o novo usuário
      await clearTenantData();
      await saveActiveEmpresaId(null);
      setEmpresa(null);
      setActiveEmpresaId(null);
      setLegalError(null);
      setSecurityNotice(null);
      setTenantVersion((v) => v + 1);

      await saveToken(tokenData.access_token);
      setToken(tokenData.access_token);
      setActiveUserRole(tokenData.role);

      const meData = await authService.getMe();
      setActiveUserRole(meData.user.role);
      setUser(meData.user);
      setEmpresa(meData.empresa);
      await saveUser(meData.user);
      await saveEmpresa(meData.empresa);

      const proxima = await decidirProximaTelaAposAuth(meData.user, null);
      setCurrentScreen(proxima);
    } finally {
      setIsLoading(false);
    }
  };

  const logout = async (): Promise<void> => {
    setIsLoading(true);
    try {
      setActiveUserRole(null);
      await clearAllSessionData();
      setToken(null);
      setUser(null);
      setEmpresa(null);
      setActiveEmpresaId(null);
      setLegalError(null);
      setSecurityNotice(null);
      setTenantVersion((v) => v + 1);
      setCurrentScreen('LOGIN');
    } finally {
      setIsLoading(false);
    }
  };

  const trocarSenha = async (payload: TrocarSenhaPayload): Promise<void> => {
    setIsLoading(true);
    try {
      const res = await authService.trocarSenhaPrimeiroAcesso(payload);
      if (user) {
        const updatedUser: User = { ...user, must_change_password: res.must_change_password };
        setUser(updatedUser);
        setActiveUserRole(updatedUser.role);
        await saveUser(updatedUser);

        const currentEmpresaId = isMultiEmpresaRole(updatedUser.role)
          ? await getActiveEmpresaId()
          : null;
        const proxima = await decidirProximaTelaAposAuth(updatedUser, currentEmpresaId);
        setCurrentScreen(proxima);
      } else {
        setCurrentScreen('LOGIN');
      }
    } finally {
      setIsLoading(false);
    }
  };

  const aceitarTermos = async (documentTypes: string[]): Promise<void> => {
    setIsLoading(true);
    try {
      await legalService.registrarAceite(documentTypes);
      setLegalError(null);

      const currentEmpresaId = isMultiEmpresaRole(user?.role)
        ? await getActiveEmpresaId()
        : null;
      if (isMultiEmpresaRole(user?.role) && !currentEmpresaId) {
        setCurrentScreen('SELECAO_EMPRESA');
      } else {
        setCurrentScreen('DASHBOARD');
      }
    } finally {
      setIsLoading(false);
    }
  };

  const revalidarStatusLegal = async (): Promise<LegalStatusResponse> => {
    const statusRes = await legalService.getStatus();
    setLegalError(null);

    if (!statusRes.tem_pendencias && statusRes.all_accepted === true) {
      const currentEmpresaId = isMultiEmpresaRole(user?.role)
        ? await getActiveEmpresaId()
        : null;
      setCurrentScreen(
        isMultiEmpresaRole(user?.role) && !currentEmpresaId ? 'SELECAO_EMPRESA' : 'DASHBOARD'
      );
    }

    return statusRes;
  };

  const selecionarEmpresa = async (empresaId: number | null): Promise<void> => {
    if (!isMultiEmpresaRole(user?.role)) {
      throw new Error('Perfil atual não permite troca manual de empresa.');
    }

    setIsLoading(true);
    try {
      // Purga imediata dos dados locais do tenant anterior antes da nova consulta
      setEmpresa(null);
      setSecurityNotice(null);
      await clearTenantData();
      setTenantVersion((v) => v + 1);

      await saveActiveEmpresaId(empresaId);
      setActiveEmpresaId(empresaId);

      if (empresaId === null) {
        setCurrentScreen('SELECAO_EMPRESA');
        return;
      }

      const meData = await authService.getMe();
      if (!meData.empresa) {
        await saveActiveEmpresaId(null);
        setActiveEmpresaId(null);
        setEmpresa(null);
        await clearTenantData();
        throw new Error('Empresa selecionada não localizada.');
      }

      setActiveUserRole(meData.user.role);
      setUser(meData.user);
      setEmpresa(meData.empresa);
      await saveUser(meData.user);
      await saveEmpresa(meData.empresa);
      setTenantVersion((v) => v + 1);

      setCurrentScreen('DASHBOARD');
    } catch (error) {
      await saveActiveEmpresaId(null);
      setActiveEmpresaId(null);
      setEmpresa(null);
      await clearTenantData();
      setTenantVersion((v) => v + 1);
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const recarregarPerfil = async (): Promise<void> => {
    try {
      const meData = await authService.getMe();
      setActiveUserRole(meData.user.role);
      setUser(meData.user);
      setEmpresa(meData.empresa);
      await saveUser(meData.user);
      await saveEmpresa(meData.empresa);
    } catch (e) {
      console.warn('[AuthContext] Falha ao recarregar perfil:', e);
    }
  };

  const navegarPara = (screen: AppScreen) => {
    const allowedScreen = resolveGuardScreen(screen, user, activeEmpresaId);
    setCurrentScreen(allowedScreen);
  };

  const clearSecurityNotice = () => {
    setSecurityNotice(null);
  };

  const canSwitchEmpresa = isMultiEmpresaRole(user?.role);
  const canAccessFiscal = canAccessFiscalNavigation(user?.role);

  return (
    <AuthContext.Provider
      value={{
        token,
        user,
        empresa,
        activeEmpresaId,
        tenantVersion,
        currentScreen,
        isLoading,
        legalError,
        securityNotice,
        canSwitchEmpresa,
        canAccessFiscal,
        login,
        logout,
        trocarSenha,
        aceitarTermos,
        revalidarStatusLegal,
        selecionarEmpresa,
        navegarPara,
        recarregarPerfil,
        clearSecurityNotice,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
