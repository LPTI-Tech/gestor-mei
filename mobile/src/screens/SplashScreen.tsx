import React from 'react';
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';

export const SplashScreen: React.FC = () => {
  return (
    <View style={styles.container}>
      <View style={styles.card}>
        <View style={styles.logoBadge}>
          <Text style={styles.logoBadgeText}>MEI</Text>
        </View>
        <Text style={styles.title}>Gestor MEI</Text>
        <Text style={styles.subtitle}>Plataforma Oficial LPTI Tech</Text>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#059669" />
          <Text style={styles.loadingText}>Validando credenciais seguras...</Text>
        </View>
      </View>
      <Text style={styles.versionText}>Versão Mobile 1.0.0 (Expo MVP)</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F172A',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  card: {
    backgroundColor: '#1E293B',
    borderRadius: 20,
    padding: 32,
    alignItems: 'center',
    width: '100%',
    maxWidth: 360,
    borderWidth: 1,
    borderColor: '#334155',
  },
  logoBadge: {
    backgroundColor: '#059669',
    width: 64,
    height: 64,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  logoBadgeText: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: 1,
  },
  title: {
    fontSize: 26,
    fontWeight: '800',
    color: '#F8FAFC',
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 14,
    color: '#94A3B8',
    marginBottom: 28,
  },
  loadingContainer: {
    alignItems: 'center',
    marginTop: 8,
  },
  loadingText: {
    fontSize: 13,
    color: '#CBD5E1',
    marginTop: 12,
  },
  versionText: {
    position: 'absolute',
    bottom: 24,
    fontSize: 12,
    color: '#64748B',
  },
});
