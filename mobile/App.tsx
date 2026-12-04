import React from 'react';
import { View, StyleSheet, SafeAreaView, Platform } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { AuthProvider, useAuth } from './src/contexts/AuthContext';
import { SplashScreen } from './src/screens/SplashScreen';
import { LoginScreen } from './src/screens/LoginScreen';
import { TrocaSenhaScreen } from './src/screens/TrocaSenhaScreen';
import { AceiteTermosScreen } from './src/screens/AceiteTermosScreen';
import { SelecaoEmpresaScreen } from './src/screens/SelecaoEmpresaScreen';
import { DashboardScreen } from './src/screens/DashboardScreen';
import { PerfilScreen } from './src/screens/PerfilScreen';
import { NfePreviewScreen } from './src/features/nfe/screens/NfePreviewScreen';
import { NfcScannerScreen } from './src/features/nfe/screens/NfcScannerScreen';
import { CompraManualScreen } from './src/features/compras/screens/CompraManualScreen';
import { resolveGuardScreen } from './src/services/navigationPolicy';

const RootNavigator: React.FC = () => {
  const { currentScreen, user, empresa, activeEmpresaId, tenantVersion } = useAuth();
  const effectiveScreen = resolveGuardScreen(currentScreen, user, activeEmpresaId);
  const tenantKey = `${activeEmpresaId ?? empresa?.id ?? 'none'}-${tenantVersion}`;

  switch (effectiveScreen) {
    case 'SPLASH':
      return <SplashScreen />;
    case 'LOGIN':
      return <LoginScreen />;
    case 'SEC_01_SENHA':
      return <TrocaSenhaScreen />;
    case 'LEGAL_01_TERMOS':
      return <AceiteTermosScreen />;
    case 'SELECAO_EMPRESA':
      return <SelecaoEmpresaScreen />;
    case 'PERFIL':
      return <PerfilScreen key={`perfil-${tenantKey}`} />;
    case 'NFE_PREVIEW':
      return <NfePreviewScreen key={`nfe-preview-${tenantKey}`} />;
    case 'NFC_SCANNER':
      return <NfcScannerScreen key={`nfc-scanner-${tenantKey}`} />;
    case 'COMPRA_MANUAL':
      return <CompraManualScreen key={`compra-manual-${tenantKey}`} />;
    case 'DASHBOARD':
    default:
      return <DashboardScreen key={`dashboard-${tenantKey}`} />;
  }
};

export default function App() {
  return (
    <AuthProvider>
      <SafeAreaView style={styles.safeArea}>
        <StatusBar style="light" />
        <View style={styles.container}>
          <RootNavigator />
        </View>
      </SafeAreaView>
    </AuthProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#0F172A',
    paddingTop: Platform.OS === 'android' ? 24 : 0,
  },
  container: {
    flex: 1,
    backgroundColor: '#0F172A',
  },
});
