import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
} from 'react-native';
import { useAuth } from '../contexts/AuthContext';
import { legalService } from '../services/legalService';
import { extractApiErrorMessage } from '../services/api';
import { LegalDocument } from '../types';

export const AceiteTermosScreen: React.FC = () => {
  const { aceitarTermos, revalidarStatusLegal, legalError, logout } = useAuth();
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [statusCarregado, setStatusCarregado] = useState(false);
  const [documentosCarregados, setDocumentosCarregados] = useState(false);
  const [activeTab, setActiveTab] = useState<'TERMOS_USO' | 'POLITICA_PRIVACIDADE' | 'POLITICA_COOKIES'>('TERMOS_USO');
  const [documentContents, setDocumentContents] = useState<{ [key: string]: string }>({});
  const [concordou, setConcordou] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    carregarDocumentos();
  }, []);

  const carregarDocumentos = async () => {
    setLoading(true);
    setErrorMessage(null);
    setStatusCarregado(false);
    setDocumentosCarregados(false);
    try {
      const statusRes = await revalidarStatusLegal();
      if (!statusRes.tem_pendencias && statusRes.all_accepted === true) {
        return;
      }
      setStatusCarregado(true);

      const tipos = ['TERMOS_USO', 'POLITICA_PRIVACIDADE', 'POLITICA_COOKIES'];
      const docsMap: { [key: string]: string } = {};
      for (const t of tipos) {
        const doc: LegalDocument = await legalService.getDocumento(t);
        if (!doc?.conteudo) {
          throw new Error(`Documento jurídico '${t}' retornou conteúdo vazio.`);
        }
        docsMap[t] = doc.conteudo;
      }
      setDocumentContents(docsMap);
      setDocumentosCarregados(true);
    } catch (err: any) {
      setStatusCarregado(false);
      setDocumentosCarregados(false);
      setErrorMessage(
        extractApiErrorMessage(err, 'Falha ao obter os termos vigentes. Tente novamente.')
      );
    } finally {
      setLoading(false);
    }
  };

  const canInteract = statusCarregado && documentosCarregados && !loading && !submitting;

  const handleAceitar = async () => {
    if (!statusCarregado || !documentosCarregados) {
      setErrorMessage('Carregue os termos vigentes com sucesso antes de registrar o aceite.');
      return;
    }

    if (!concordou) {
      setErrorMessage('Você deve declarar ciência e concordância para acessar o sistema.');
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    try {
      await aceitarTermos(['TERMOS_USO', 'POLITICA_PRIVACIDADE', 'POLITICA_COOKIES']);
    } catch (err: any) {
      setErrorMessage(extractApiErrorMessage(err, 'Erro ao registrar aceite jurídico.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View style={styles.badge}>
          <Text style={styles.badgeText}>LEGAL-01</Text>
        </View>
        <Text style={styles.title}>Conformidade Jurídica & LGPD</Text>
        <Text style={styles.subtitle}>
          Leia atentamente os termos e políticas da plataforma antes de prosseguir
        </Text>
      </View>

      {/* Tabs de Seleção de Documento */}
      <View style={styles.tabContainer}>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'TERMOS_USO' && styles.tabActive]}
          onPress={() => setActiveTab('TERMOS_USO')}
        >
          <Text style={[styles.tabText, activeTab === 'TERMOS_USO' && styles.tabTextActive]}>
            Termos de Uso
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tab, activeTab === 'POLITICA_PRIVACIDADE' && styles.tabActive]}
          onPress={() => setActiveTab('POLITICA_PRIVACIDADE')}
        >
          <Text style={[styles.tabText, activeTab === 'POLITICA_PRIVACIDADE' && styles.tabTextActive]}>
            Privacidade
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tab, activeTab === 'POLITICA_COOKIES' && styles.tabActive]}
          onPress={() => setActiveTab('POLITICA_COOKIES')}
        >
          <Text style={[styles.tabText, activeTab === 'POLITICA_COOKIES' && styles.tabTextActive]}>
            Cookies
          </Text>
        </TouchableOpacity>
      </View>

      {/* Conteúdo do Documento */}
      <View style={styles.contentCard}>
        {loading ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator size="large" color="#059669" />
            <Text style={styles.loadingText}>Carregando documento oficial...</Text>
          </View>
        ) : (
          <ScrollView style={styles.docScrollView} contentContainerStyle={styles.docContent}>
            <Text style={styles.docText}>
              {documentContents[activeTab] || 'Carregando conteúdo do documento...'}
            </Text>
          </ScrollView>
        )}
      </View>

      {/* Alerta de Erro */}
      {(errorMessage || legalError) && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{errorMessage || legalError}</Text>
          <TouchableOpacity
            style={styles.retryButton}
            onPress={carregarDocumentos}
            disabled={loading || submitting}
          >
            <Text style={styles.retryButtonText}>Tentar novamente</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Checkbox de Concordância */}
      <TouchableOpacity
        style={styles.checkboxContainer}
        onPress={() => setConcordou(!concordou)}
        activeOpacity={0.8}
        disabled={!canInteract}
      >
        <View style={[styles.checkbox, concordou && styles.checkboxChecked]}>
          {concordou && <Text style={styles.checkboxIcon}>✓</Text>}
        </View>
        <Text style={styles.checkboxLabel}>
          Declaro que li, compreendi e concordo integralmente com os Termos de Uso, Política de Privacidade e Política de Cookies.
        </Text>
      </TouchableOpacity>

      {/* Ações */}
      <TouchableOpacity
        style={[
          styles.submitButton,
          (!concordou || !canInteract) && styles.submitButtonDisabled,
        ]}
        onPress={handleAceitar}
        disabled={!concordou || !canInteract}
        activeOpacity={0.8}
      >
        {submitting ? (
          <ActivityIndicator color="#FFFFFF" size="small" />
        ) : (
          <Text style={styles.submitButtonText}>Concordar e Acessar o Sistema</Text>
        )}
      </TouchableOpacity>

      <TouchableOpacity style={styles.logoutButton} onPress={logout} disabled={submitting}>
        <Text style={styles.logoutButtonText}>Sair da Conta (Recusar)</Text>
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F172A',
    padding: 16,
    paddingTop: 40,
  },
  header: {
    alignItems: 'center',
    marginBottom: 14,
  },
  badge: {
    backgroundColor: '#0284C7',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 8,
    marginBottom: 6,
  },
  badgeText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 11,
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
    color: '#F8FAFC',
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 12,
    color: '#94A3B8',
    textAlign: 'center',
    marginTop: 4,
  },
  tabContainer: {
    flexDirection: 'row',
    backgroundColor: '#1E293B',
    borderRadius: 10,
    padding: 4,
    marginBottom: 10,
  },
  tab: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 8,
  },
  tabActive: {
    backgroundColor: '#059669',
  },
  tabText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#94A3B8',
  },
  tabTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  contentCard: {
    flex: 1,
    backgroundColor: '#1E293B',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#334155',
    overflow: 'hidden',
  },
  loadingBox: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  loadingText: {
    fontSize: 13,
    color: '#94A3B8',
    marginTop: 10,
  },
  docScrollView: {
    flex: 1,
  },
  docContent: {
    padding: 16,
  },
  docText: {
    color: '#E2E8F0',
    fontSize: 13,
    lineHeight: 20,
  },
  errorBanner: {
    backgroundColor: '#7F1D1D',
    borderWidth: 1,
    borderColor: '#DC2626',
    borderRadius: 8,
    padding: 10,
    marginTop: 10,
  },
  errorText: {
    color: '#FECACA',
    fontSize: 12,
  },
  retryButton: {
    marginTop: 8,
    alignSelf: 'flex-start',
    backgroundColor: '#991B1B',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  retryButtonText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  checkboxContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 12,
    backgroundColor: '#1E293B',
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#334155',
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#64748B',
    marginRight: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  checkboxChecked: {
    backgroundColor: '#059669',
    borderColor: '#059669',
  },
  checkboxIcon: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  checkboxLabel: {
    flex: 1,
    color: '#CBD5E1',
    fontSize: 12,
    lineHeight: 16,
  },
  submitButton: {
    backgroundColor: '#059669',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
  },
  submitButtonDisabled: {
    opacity: 0.5,
  },
  submitButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  logoutButton: {
    marginTop: 8,
    alignItems: 'center',
    paddingVertical: 6,
  },
  logoutButtonText: {
    color: '#94A3B8',
    fontSize: 12,
    fontWeight: '600',
  },
});
