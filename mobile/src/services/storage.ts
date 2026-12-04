import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { User, Empresa } from '../types';

const TOKEN_KEY = 'gestor_mei_mobile_jwt';
const USER_KEY = 'gestor_mei_mobile_user';
const EMPRESA_KEY = 'gestor_mei_mobile_empresa';
const ACTIVE_EMPRESA_ID_KEY = 'gestor_mei_mobile_active_empresa_id';

/**
 * Persistência segura de credenciais sensíveis (JWT).
 * Utiliza expo-secure-store no iOS/Android, com fallback seguro para AsyncStorage caso executado em web.
 */
export async function saveToken(token: string): Promise<void> {
  try {
    const isAvailable = await SecureStore.isAvailableAsync();
    if (isAvailable) {
      await SecureStore.setItemAsync(TOKEN_KEY, token);
      return;
    }
  } catch (_) {}
  await AsyncStorage.setItem(TOKEN_KEY, token);
}

export async function getToken(): Promise<string | null> {
  try {
    const isAvailable = await SecureStore.isAvailableAsync();
    if (isAvailable) {
      const val = await SecureStore.getItemAsync(TOKEN_KEY);
      if (val) return val;
    }
  } catch (_) {}
  return await AsyncStorage.getItem(TOKEN_KEY);
}

export async function removeToken(): Promise<void> {
  try {
    const isAvailable = await SecureStore.isAvailableAsync();
    if (isAvailable) {
      await SecureStore.deleteItemAsync(TOKEN_KEY);
    }
  } catch (_) {}
  await AsyncStorage.removeItem(TOKEN_KEY);
}

/**
 * Persistência de dados auxiliares de sessão via AsyncStorage.
 */
export async function saveUser(user: User): Promise<void> {
  await AsyncStorage.setItem(USER_KEY, JSON.stringify(user));
}

export async function getUser(): Promise<User | null> {
  const data = await AsyncStorage.getItem(USER_KEY);
  if (!data) return null;
  try {
    return JSON.parse(data) as User;
  } catch {
    return null;
  }
}

export async function removeUser(): Promise<void> {
  await AsyncStorage.removeItem(USER_KEY);
}

export async function saveEmpresa(empresa: Empresa | null): Promise<void> {
  if (empresa) {
    await AsyncStorage.setItem(EMPRESA_KEY, JSON.stringify(empresa));
  } else {
    await AsyncStorage.removeItem(EMPRESA_KEY);
  }
}

export async function getEmpresa(): Promise<Empresa | null> {
  const data = await AsyncStorage.getItem(EMPRESA_KEY);
  if (!data) return null;
  try {
    return JSON.parse(data) as Empresa;
  } catch {
    return null;
  }
}

export async function saveActiveEmpresaId(id: number | null): Promise<void> {
  if (id !== null && id !== undefined) {
    await AsyncStorage.setItem(ACTIVE_EMPRESA_ID_KEY, String(id));
  } else {
    await AsyncStorage.removeItem(ACTIVE_EMPRESA_ID_KEY);
  }
}

export async function getActiveEmpresaId(): Promise<number | null> {
  const data = await AsyncStorage.getItem(ACTIVE_EMPRESA_ID_KEY);
  if (!data) return null;
  const num = Number(data);
  return isNaN(num) ? null : num;
}

export async function clearTenantData(): Promise<void> {
  await AsyncStorage.removeItem(EMPRESA_KEY);
}

export async function clearAllSessionData(): Promise<void> {
  await removeToken();
  await removeUser();
  await clearTenantData();
  await AsyncStorage.removeItem(ACTIVE_EMPRESA_ID_KEY);
}
