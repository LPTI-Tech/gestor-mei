import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { useAuth } from '../contexts/AuthContext';
import { dashboardService } from '../services/dashboardService';
import { extractApiErrorMessage } from '../services/api';
import { isMultiEmpresaRole } from '../services/navigationPolicy';
import { DashboardMetrics } from '../types';

export const DashboardScreen: React.FC = () => {
  const {
    user,
    empresa,
    activeEmpresaId,
    tenantVersion,
    canAccessFiscal,
    canSwitchEmpresa,
    securityNotice,
    clearSecurityNotice,
    navegarPara,
    logout,
  } = useAuth();
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const carregarMetricas = async (isActiveCheck?: () => boolean) => {
    if (isMultiEmpresaRole(user?.role) && !activeEmpresaId) {
      setMetrics(null);
      setLoading(false);
      setRefreshing(false);
      return;
    }

    try {
      setErrorMessage(null);
      const data = await dashboardService.getMetrics();
      if (isActiveCheck && !isActiveCheck()) {
        return;
      }
      setMetrics(data);
    } catch (err: any) {
      if (isActiveCheck && !isActiveCheck()) {
        return;
      }
      setErrorMessage(
        extractApiErrorMessage(err, 'Falha ao sincronizar métricas com o servidor.')
      );
    } finally {
      if (!isActiveCheck || isActiveCheck()) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  };

  useEffect(() => {
    let isActive = true;
    setMetrics(null);
    setErrorMessage(null);
    setLoading(true);

    carregarMetricas(() => isActive);

    return () => {
      isActive = false;
    };
  }, [activeEmpresaId, empresa?.id, tenantVersion, user?.role]);

  const onRefresh = () => {
    clearSecurityNotice();
    setRefreshing(true);
    carregarMetricas();
  };

  const formatCurrency = (val?: number) => {
    if (val === undefined || val === null) return 'R$ 0,00';
    return `R$ ${val.toFixed(2).replace('.', ',')}`;
  };

  return (
    <View style={styles.container}>
      {/* Topbar Header */}
      <View style={styles.topBar}>
        <View style={styles.topBarContent}>
          <View>
            <Text style={styles.companyName}>
              {empresa?.nome_fantasia || empresa?.nome_empresarial || 'Gestor MEI'}
            </Text>
            <Text style={styles.userGreeting}>
              Olá, {user?.nome?.split(' ')[0] || 'Empreendedor'} ({user?.role})
            </Text>
          </View>
          <TouchableOpacity
            style={styles.profileButton}
            onPress={() => navegarPara('PERFIL')}
            activeOpacity={0.8}
          >
            <Text style={styles.profileButtonText}>Perfil</Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#059669" />
        }
      >
        {(errorMessage || securityNotice) && (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{errorMessage || securityNotice}</Text>
          </View>
        )}

        {loading ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator size="large" color="#059669" />
            <Text style={styles.loadingText}>Carregando indicadores financeiros...</Text>
          </View>
        ) : (
          <>
            {/* Seção 1: Vendas */}
            <Text style={styles.sectionTitle}>VENDAS & FLUXO</Text>
            <View style={styles.cardRow}>
              <View style={[styles.metricCard, styles.cardHighlightGreen]}>
                <Text style={styles.metricLabel}>Vendas do Dia</Text>
                <Text style={styles.metricValueLarge}>{formatCurrency(metrics?.venda_dia)}</Text>
                <Text style={styles.metricSub}>Hoje</Text>
              </View>

              <View style={styles.metricCard}>
                <Text style={styles.metricLabel}>Vendas do Mês</Text>
                <Text style={styles.metricValue}>{formatCurrency(metrics?.venda_mes)}</Text>
                <Text style={styles.metricSub}>{metrics?.qtd_vendas_mes || 0} pedidos</Text>
              </View>
            </View>

            {/* Seção 2: Caixa e Estoque */}
            <View style={styles.cardRow}>
              <View style={styles.metricCard}>
                <Text style={styles.metricLabel}>Caixa Atual</Text>
                <Text style={[styles.metricValue, { color: '#38BDF8' }]}>
                  {formatCurrency(metrics?.caixa_atual)}
                </Text>
                <Text style={styles.metricSub}>Saldo disponível</Text>
              </View>

              <View style={styles.metricCard}>
                <Text style={styles.metricLabel}>Ticket Médio</Text>
                <Text style={styles.metricValue}>{formatCurrency(metrics?.ticket_medio_mes)}</Text>
                <Text style={styles.metricSub}>Por cliente</Text>
              </View>
            </View>

            {/* Seção 3: Guia DAS MEI — oculta para perfil OPERATOR na navegação fiscal */}
            {canAccessFiscal && (
              <>
                <Text style={styles.sectionTitle}>OBRIGAÇÕES TRIBUTÁRIAS (DAS MEI)</Text>
                <View style={styles.dasCard}>
                  <View style={styles.dasHeader}>
                    <Text style={styles.dasTitle}>Guia DAS do Mês</Text>
                    <View
                      style={[
                        styles.dasBadge,
                        metrics?.das_status_mes_atual === 'PAGO'
                          ? styles.dasBadgePago
                          : styles.dasBadgePendente,
                      ]}
                    >
                      <Text style={styles.dasBadgeText}>
                        {metrics?.das_status_mes_atual || 'PENDENTE'}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.dasDetails}>
                    <View>
                      <Text style={styles.dasLabel}>Valor Previsto:</Text>
                      <Text style={styles.dasAmount}>
                        {formatCurrency(metrics?.das_valor_mes_atual)}
                      </Text>
                    </View>

                    {metrics?.das_vencimento_mes_atual && (
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text style={styles.dasLabel}>Vencimento:</Text>
                        <Text style={styles.dasDueDate}>{metrics.das_vencimento_mes_atual}</Text>
                        {metrics.das_dias_restantes !== null && (
                          <Text style={styles.dasDaysRemaining}>
                            ({metrics.das_dias_restantes} dias restantes)
                          </Text>
                        )}
                      </View>
                    )}
                  </View>

                  <View style={styles.dasFooter}>
                    <Text style={styles.dasFooterText}>
                      Aviso: O pagamento oficial do DAS deve ser realizado no portal PGMEI da Receita Federal.
                    </Text>
                  </View>
                </View>

                <Text style={styles.sectionTitle}>DOCUMENTOS FISCAIS</Text>
                <TouchableOpacity
                  style={styles.nfcScannerButton}
                  onPress={() => navegarPara('NFC_SCANNER')}
                  activeOpacity={0.8}
                >
                  <Text style={styles.nfcScannerButtonTitle}>Escanear Cupom Fiscal (NFC-e)</Text>
                  <Text style={styles.nfcScannerButtonSub}>
                    Identificação por QR Code e conciliação local com XML
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.nfePreviewButton}
                  onPress={() => navegarPara('NFE_PREVIEW')}
                  activeOpacity={0.8}
                >
                  <Text style={styles.nfePreviewButtonTitle}>Visualizar XML NF-e (Preview)</Text>
                  <Text style={styles.nfePreviewButtonSub}>
                    Leitura prévia de XML sem importação para o sistema
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.nfcScannerButton}
                  onPress={() => navegarPara('COMPRA_MANUAL')}
                  activeOpacity={0.8}
                >
                  <Text style={styles.nfcScannerButtonTitle}>Registrar Compra Manual</Text>
                  <Text style={styles.nfcScannerButtonSub}>
                    Anexar comprovante, relacionar produtos e atualizar estoque
                  </Text>
                </TouchableOpacity>
              </>
            )}

            {/* Botões de Ação Rápida */}
            {canSwitchEmpresa && (
              <TouchableOpacity
                style={styles.switchCompanyButton}
                onPress={() => navegarPara('SELECAO_EMPRESA')}
              >
                <Text style={styles.switchCompanyText}>Trocar Empresa Ativa (X-Empresa-ID)</Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity style={styles.logoutButton} onPress={logout}>
              <Text style={styles.logoutButtonText}>Encerrar Sessão Mobile</Text>
            </TouchableOpacity>
          </>
        )}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F172A',
  },
  topBar: {
    backgroundColor: '#1E293B',
    paddingTop: 44,
    paddingBottom: 14,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#334155',
  },
  topBarContent: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  companyName: {
    fontSize: 16,
    fontWeight: '800',
    color: '#F8FAFC',
  },
  userGreeting: {
    fontSize: 12,
    color: '#94A3B8',
    marginTop: 2,
  },
  profileButton: {
    backgroundColor: '#059669',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
  },
  profileButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  errorBanner: {
    backgroundColor: '#7F1D1D',
    borderWidth: 1,
    borderColor: '#DC2626',
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
  },
  errorText: {
    color: '#FECACA',
    fontSize: 13,
  },
  loadingBox: {
    padding: 40,
    alignItems: 'center',
  },
  loadingText: {
    color: '#94A3B8',
    marginTop: 12,
    fontSize: 13,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#64748B',
    letterSpacing: 1,
    marginTop: 12,
    marginBottom: 10,
  },
  cardRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 12,
  },
  metricCard: {
    flex: 1,
    backgroundColor: '#1E293B',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#334155',
  },
  cardHighlightGreen: {
    borderColor: '#059669',
    backgroundColor: '#0C2E20',
  },
  metricLabel: {
    fontSize: 12,
    color: '#94A3B8',
    fontWeight: '600',
  },
  metricValueLarge: {
    fontSize: 20,
    fontWeight: '800',
    color: '#10B981',
    marginVertical: 4,
  },
  metricValue: {
    fontSize: 17,
    fontWeight: '800',
    color: '#F8FAFC',
    marginVertical: 4,
  },
  metricSub: {
    fontSize: 11,
    color: '#64748B',
  },
  dasCard: {
    backgroundColor: '#1E293B',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#334155',
    marginBottom: 20,
  },
  dasHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  dasTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#F1F5F9',
  },
  dasBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
  },
  dasBadgePendente: {
    backgroundColor: '#78350F',
  },
  dasBadgePago: {
    backgroundColor: '#064E3B',
  },
  dasBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  dasDetails: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#334155',
  },
  dasLabel: {
    fontSize: 11,
    color: '#94A3B8',
  },
  dasAmount: {
    fontSize: 18,
    fontWeight: '800',
    color: '#F59E0B',
    marginTop: 2,
  },
  dasDueDate: {
    fontSize: 14,
    fontWeight: '700',
    color: '#F1F5F9',
    marginTop: 2,
  },
  dasDaysRemaining: {
    fontSize: 11,
    color: '#64748B',
  },
  dasFooter: {
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#334155',
  },
  dasFooterText: {
    fontSize: 11,
    color: '#64748B',
    lineHeight: 15,
  },
  nfcScannerButton: {
    backgroundColor: '#064E3B',
    borderWidth: 1,
    borderColor: '#059669',
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
  },
  nfcScannerButtonTitle: {
    color: '#34D399',
    fontSize: 14,
    fontWeight: '700',
  },
  nfcScannerButtonSub: {
    color: '#A7F3D0',
    fontSize: 12,
    marginTop: 4,
  },
  nfePreviewButton: {
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#0284C7',
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
  },
  nfePreviewButtonTitle: {
    color: '#38BDF8',
    fontSize: 14,
    fontWeight: '700',
  },
  nfePreviewButtonSub: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 4,
  },
  switchCompanyButton: {
    backgroundColor: '#334155',
    paddingVertical: 13,
    borderRadius: 10,
    alignItems: 'center',
    marginBottom: 10,
  },
  switchCompanyText: {
    color: '#F8FAFC',
    fontSize: 13,
    fontWeight: '600',
  },
  logoutButton: {
    backgroundColor: '#7F1D1D',
    paddingVertical: 13,
    borderRadius: 10,
    alignItems: 'center',
  },
  logoutButtonText: {
    color: '#FEE2E2',
    fontSize: 13,
    fontWeight: '700',
  },
});
