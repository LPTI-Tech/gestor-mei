import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useAuth } from '../../../contexts/AuthContext';
import {
  NFE_ALLOWED_XML_EXTENSIONS,
  NFE_MAX_XML_SIZE_BYTES,
} from '../contracts/limits';
import type { NfePreviewItem } from '../types/nfe-preview';
import { pickXmlDocument } from '../preview/documentPickerAdapter';
import { uploadNfeXmlPreview } from '../preview/previewApi';
import {
  applyPickerCancelState,
  applyPreviewErrorState,
  applyPreviewSuccessState,
  applySelectedFileValidation,
  createInitialPreviewState,
  createPreviewUploadCoordinator,
  formatFileSize,
  formatPreviewApiError,
  getPreviewNoticeViewModel,
  getStatusVinculoLabel,
  startPreviewRequestState,
  validateSelectedXmlFile,
  type NfePreviewState,
} from '../preview/xmlValidation';

function formatCurrency(val?: number | null): string {
  if (val === undefined || val === null || !Number.isFinite(val)) {
    return 'R$ 0,00';
  }
  return `R$ ${val.toFixed(2).replace('.', ',')}`;
}

function formatNumber(val?: number | null, decimals = 2): string {
  if (val === undefined || val === null || !Number.isFinite(val)) {
    return '0';
  }
  return val.toFixed(decimals).replace('.', ',');
}

function getStatusBadgeStyle(status?: string | null) {
  const normalized = (status ?? '').trim().toUpperCase();
  if (normalized === 'VINCULADO') {
    return styles.statusBadgeVinculado;
  }
  if (normalized === 'SUGESTAO') {
    return styles.statusBadgeSugestao;
  }
  return styles.statusBadgePendente;
}

export const NfePreviewScreen: React.FC = () => {
  const { navegarPara, empresa, canAccessFiscal } = useAuth();
  const [state, setState] = useState<NfePreviewState>(createInitialPreviewState);
  const coordinatorRef = useRef(createPreviewUploadCoordinator(uploadNfeXmlPreview));
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    const coordinator = coordinatorRef.current;

    return () => {
      isMountedRef.current = false;
      coordinator.invalidate();
    };
  }, []);

  const isLoading = state.status === 'loading';

  const handlePickFile = async () => {
    if (isLoading) {
      return;
    }

    try {
      const pickResult = await pickXmlDocument();
      if (!isMountedRef.current) {
        return;
      }

      if (pickResult.canceled) {
        setState((prev) => applyPickerCancelState(prev));
        return;
      }

      coordinatorRef.current.invalidate();
      const validation = validateSelectedXmlFile(pickResult.file, {
        maxSizeBytes: NFE_MAX_XML_SIZE_BYTES,
        allowedExtensions: NFE_ALLOWED_XML_EXTENSIONS,
      });

      setState((prev) => applySelectedFileValidation(prev, validation));
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      setState((prev) =>
        applyPreviewErrorState(
          prev,
          formatPreviewApiError(err, 'Não foi possível ler o arquivo selecionado.')
        )
      );
    }
  };

  const handleSendPreview = async () => {
    const startTransition = startPreviewRequestState(state);
    if (!startTransition.allowed || !startTransition.nextState.selectedFile) {
      return;
    }

    const fileToUpload = startTransition.nextState.selectedFile;
    setState(startTransition.nextState);

    const outcome = await coordinatorRef.current.run(fileToUpload);
    if (!isMountedRef.current || outcome.ignored) {
      return;
    }

    if (outcome.ok) {
      setState((prev) => applyPreviewSuccessState(prev, outcome.preview));
    } else {
      const errorMessage = formatPreviewApiError(outcome.error);
      setState((prev) => applyPreviewErrorState(prev, errorMessage));
    }
  };

  if (!canAccessFiscal) {
    return (
      <View style={styles.container}>
        <View style={styles.topBar}>
          <TouchableOpacity
            style={styles.backButton}
            onPress={() => navegarPara('DASHBOARD')}
            activeOpacity={0.8}
          >
            <Text style={styles.backButtonText}>Voltar</Text>
          </TouchableOpacity>
          <Text style={styles.topBarTitle}>Preview de NF-e (XML)</Text>
          <View style={styles.topBarSpacer} />
        </View>
        <View style={styles.restrictedBox}>
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>
              Acesso restrito. O perfil operador não possui permissão para o módulo fiscal.
            </Text>
          </View>
        </View>
      </View>
    );
  }

  const noticeModel = state.preview ? getPreviewNoticeViewModel(state.preview) : null;

  return (
    <View style={styles.container}>
      <View style={styles.topBar}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => navegarPara('DASHBOARD')}
          disabled={isLoading}
          activeOpacity={0.8}
        >
          <Text style={styles.backButtonText}>Voltar</Text>
        </TouchableOpacity>
        <View style={styles.topBarCenter}>
          <Text style={styles.topBarTitle}>Preview de NF-e (XML)</Text>
          <Text style={styles.topBarSubtitle} numberOfLines={1}>
            {empresa?.nome_fantasia || empresa?.nome_empresarial || 'Gestor MEI'}
          </Text>
        </View>
        <View style={styles.topBarSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.infoCard}>
          <Text style={styles.infoTitle}>Leitura de XML sem importação</Text>
          <Text style={styles.infoDescription}>
            Selecione um arquivo .xml de NF-e (máximo de 5 MB) para conferir fornecedor, totais e itens antes de qualquer decisão futura.
          </Text>
          <TouchableOpacity
            style={[styles.selectButton, isLoading && styles.buttonDisabled]}
            onPress={handlePickFile}
            disabled={isLoading}
            activeOpacity={0.8}
          >
            <Text style={styles.selectButtonText}>
              {state.selectedFile ? 'Selecionar outro arquivo XML' : 'Selecionar arquivo XML'}
            </Text>
          </TouchableOpacity>
        </View>

        {state.selectedFile && (
          <View style={styles.selectedFileCard}>
            <Text style={styles.sectionLabel}>ARQUIVO SELECIONADO</Text>
            <Text style={styles.fileName}>{state.selectedFile.name}</Text>
            <Text style={styles.fileMeta}>{formatFileSize(state.selectedFile.size)}</Text>
            {!state.sizeValidatedLocally && (
              <Text style={styles.fileHint}>
                Tamanho não informado pelo dispositivo; o limite de 5 MB será validado no servidor.
              </Text>
            )}

            {state.status === 'selected' && (
              <TouchableOpacity
                style={styles.primaryButton}
                onPress={handleSendPreview}
                activeOpacity={0.8}
              >
                <Text style={styles.primaryButtonText}>Enviar para Preview</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {isLoading && (
          <View style={styles.loadingCard}>
            <ActivityIndicator size="large" color="#059669" />
            <Text style={styles.loadingTitle}>Analisando XML no servidor...</Text>
            <Text style={styles.loadingSubtitle}>
              Aguarde o processamento antes de selecionar outro arquivo.
            </Text>
          </View>
        )}

        {state.status === 'error' && state.errorMessage && (
          <View style={styles.errorBanner}>
            <Text style={styles.errorTitle}>Não foi possível concluir a operação</Text>
            <Text style={styles.errorText}>{state.errorMessage}</Text>
            {state.selectedFile && (
              <TouchableOpacity
                style={styles.retryButton}
                onPress={handleSendPreview}
                activeOpacity={0.8}
              >
                <Text style={styles.retryButtonText}>Tentar novamente</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {state.status === 'success' && state.preview && noticeModel && (
          <>
            <View style={styles.permanentNoticeCard}>
              <Text style={styles.permanentNoticeTitle}>MODO DE VISUALIZAÇÃO</Text>
              <Text style={styles.permanentNoticeText}>{noticeModel.permanentNotice}</Text>
            </View>

            {noticeModel.showAlreadyImportedWarning && (
              <View style={styles.warningCard}>
                <Text style={styles.warningTitle}>NF-e já importada anteriormente</Text>
                <Text style={styles.warningText}>
                  Esta chave de acesso já possui registro prévio de importação
                  {noticeModel.priorImportDate
                    ? ` em ${noticeModel.priorImportDate}.`
                    : '.'}
                </Text>
              </View>
            )}

            {noticeModel.recipientWarning && (
              <View style={styles.warningCard}>
                <Text style={styles.warningTitle}>Destinatário divergente</Text>
                <Text style={styles.warningText}>
                  O CNPJ destinatário do XML{' '}
                  {state.preview.destinatario_cnpj ? `(${state.preview.destinatario_cnpj}) ` : ''}
                  diverge do CNPJ da empresa ativa selecionada.
                </Text>
              </View>
            )}

            <Text style={styles.sectionLabel}>DADOS DA NOTA FISCAL</Text>
            <View style={styles.detailCard}>
              <View style={styles.detailRow}>
                <Text style={styles.detailKey}>Número / Série</Text>
                <Text style={styles.detailValue}>
                  {state.preview.numero_nota} / {state.preview.serie}
                </Text>
              </View>
              <View style={styles.detailRow}>
                <Text style={styles.detailKey}>Emissão</Text>
                <Text style={styles.detailValue}>{state.preview.data_emissao}</Text>
              </View>
              <View style={styles.detailRow}>
                <Text style={styles.detailKey}>Valor Total</Text>
                <Text style={styles.detailValueHighlight}>
                  {formatCurrency(state.preview.valor_total)}
                </Text>
              </View>
              <View style={styles.detailRow}>
                <Text style={styles.detailKey}>Destinatário válido</Text>
                <Text style={styles.detailValue}>
                  {state.preview.destinatario_valido ? 'Sim' : 'Não'}
                </Text>
              </View>
              {state.preview.destinatario_cnpj ? (
                <View style={styles.detailRow}>
                  <Text style={styles.detailKey}>CNPJ Destinatário</Text>
                  <Text style={styles.detailValue}>{state.preview.destinatario_cnpj}</Text>
                </View>
              ) : null}
              <View style={styles.chaveContainer}>
                <Text style={styles.detailKey}>Chave de Acesso</Text>
                <Text style={styles.chaveText} selectable>
                  {state.preview.chave_acesso}
                </Text>
              </View>
            </View>

            <Text style={styles.sectionLabel}>FORNECEDOR</Text>
            <View style={styles.detailCard}>
              <Text style={styles.supplierName}>{state.preview.fornecedor.nome}</Text>
              {state.preview.fornecedor.nome_fantasia ? (
                <Text style={styles.supplierSub}>{state.preview.fornecedor.nome_fantasia}</Text>
              ) : null}
              <View style={styles.detailRow}>
                <Text style={styles.detailKey}>CNPJ</Text>
                <Text style={styles.detailValue}>{state.preview.fornecedor.cnpj}</Text>
              </View>
              {state.preview.fornecedor.uf ? (
                <View style={styles.detailRow}>
                  <Text style={styles.detailKey}>UF</Text>
                  <Text style={styles.detailValue}>{state.preview.fornecedor.uf}</Text>
                </View>
              ) : null}
              {state.preview.fornecedor.ie ? (
                <View style={styles.detailRow}>
                  <Text style={styles.detailKey}>IE</Text>
                  <Text style={styles.detailValue}>{state.preview.fornecedor.ie}</Text>
                </View>
              ) : null}
            </View>

            <Text style={styles.sectionLabel}>RESUMO DOS ITENS</Text>
            <View style={styles.summaryRow}>
              <View style={styles.summaryBox}>
                <Text style={styles.summaryNumber}>{state.preview.total_itens}</Text>
                <Text style={styles.summaryLabel}>Total</Text>
              </View>
              <View style={styles.summaryBox}>
                <Text style={[styles.summaryNumber, { color: '#10B981' }]}>
                  {state.preview.itens_vinculados}
                </Text>
                <Text style={styles.summaryLabel}>Vinculados</Text>
              </View>
              <View style={styles.summaryBox}>
                <Text style={[styles.summaryNumber, { color: '#F59E0B' }]}>
                  {state.preview.itens_pendentes}
                </Text>
                <Text style={styles.summaryLabel}>Pendentes</Text>
              </View>
            </View>

            <Text style={styles.sectionLabel}>ITENS DO XML ({state.preview.itens.length})</Text>
            {state.preview.itens.map((item: NfePreviewItem) => (
              <View key={`${item.numero_item}-${item.codigo_fornecedor}`} style={styles.itemCard}>
                <View style={styles.itemHeader}>
                  <Text style={styles.itemTitle} numberOfLines={2}>
                    #{item.numero_item} · {item.descricao_fornecedor}
                  </Text>
                  <View style={[styles.statusBadge, getStatusBadgeStyle(item.status_vinculo)]}>
                    <Text style={styles.statusBadgeText}>
                      {getStatusVinculoLabel(item.status_vinculo)}
                    </Text>
                  </View>
                </View>

                <Text style={styles.itemSub}>
                  Cód. Fornecedor: {item.codigo_fornecedor} · {formatNumber(item.quantidade_comercial, 3)}{' '}
                  {item.unidade_comercial} × {formatCurrency(item.valor_unitario)}
                </Text>

                <View style={styles.itemValuesRow}>
                  <Text style={styles.itemValueText}>
                    Total Item: {formatCurrency(item.valor_total)}
                  </Text>
                  <Text style={styles.itemValueText}>
                    Custo Unit. Calc.: {formatCurrency(item.custo_unitario_calculado)}
                  </Text>
                </View>

                <Text style={styles.itemMetaText}>
                  Fator: {formatNumber(item.fator_conversao, 2)} · Entrada prevista:{' '}
                  {formatNumber(item.quantidade_estoque_entrada, 3)}
                </Text>

                {item.produto_nome_vinculado ? (
                  <Text style={styles.linkedProductText}>
                    Produto sugerido/vinculado: {item.produto_nome_vinculado}
                  </Text>
                ) : null}

                {(item.ean || item.ncm || item.cfop) && (
                  <Text style={styles.itemCodesText}>
                    {[
                      item.ean ? `EAN: ${item.ean}` : null,
                      item.ncm ? `NCM: ${item.ncm}` : null,
                      item.cfop ? `CFOP: ${item.cfop}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                )}
              </View>
            ))}

            <TouchableOpacity
              style={styles.secondaryFooterButton}
              onPress={() => navegarPara('DASHBOARD')}
              activeOpacity={0.8}
            >
              <Text style={styles.secondaryFooterButtonText}>Voltar ao Dashboard</Text>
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
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  backButton: {
    backgroundColor: '#334155',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  backButtonText: {
    color: '#F8FAFC',
    fontSize: 13,
    fontWeight: '600',
  },
  topBarCenter: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 10,
  },
  topBarTitle: {
    color: '#F8FAFC',
    fontSize: 16,
    fontWeight: '800',
  },
  topBarSubtitle: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 2,
  },
  topBarSpacer: {
    width: 60,
  },
  restrictedBox: {
    padding: 16,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 36,
  },
  infoCard: {
    backgroundColor: '#1E293B',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#334155',
    marginBottom: 14,
  },
  infoTitle: {
    color: '#F8FAFC',
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 6,
  },
  infoDescription: {
    color: '#94A3B8',
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 14,
  },
  selectButton: {
    backgroundColor: '#0284C7',
    paddingVertical: 13,
    borderRadius: 10,
    alignItems: 'center',
  },
  selectButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  selectedFileCard: {
    backgroundColor: '#1E293B',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#334155',
    marginBottom: 14,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#64748B',
    letterSpacing: 1,
    marginTop: 8,
    marginBottom: 8,
  },
  fileName: {
    color: '#F8FAFC',
    fontSize: 15,
    fontWeight: '700',
  },
  fileMeta: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 4,
  },
  fileHint: {
    color: '#FBBF24',
    fontSize: 12,
    marginTop: 8,
    lineHeight: 17,
  },
  primaryButton: {
    backgroundColor: '#059669',
    paddingVertical: 13,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 14,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  loadingCard: {
    backgroundColor: '#1E293B',
    borderRadius: 14,
    padding: 24,
    borderWidth: 1,
    borderColor: '#334155',
    alignItems: 'center',
    marginBottom: 14,
  },
  loadingTitle: {
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '700',
    marginTop: 12,
  },
  loadingSubtitle: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 4,
    textAlign: 'center',
  },
  errorBanner: {
    backgroundColor: '#7F1D1D',
    borderWidth: 1,
    borderColor: '#DC2626',
    borderRadius: 12,
    padding: 14,
    marginBottom: 14,
  },
  errorTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 4,
  },
  errorText: {
    color: '#FECACA',
    fontSize: 13,
    lineHeight: 18,
  },
  retryButton: {
    backgroundColor: '#DC2626',
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 12,
  },
  retryButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  permanentNoticeCard: {
    backgroundColor: '#0C2E20',
    borderWidth: 1,
    borderColor: '#059669',
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
  },
  permanentNoticeTitle: {
    color: '#34D399',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginBottom: 4,
  },
  permanentNoticeText: {
    color: '#ECFDF5',
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 19,
  },
  warningCard: {
    backgroundColor: '#451A03',
    borderWidth: 1,
    borderColor: '#D97706',
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
  },
  warningTitle: {
    color: '#FDE68A',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 4,
  },
  warningText: {
    color: '#FEF3C7',
    fontSize: 12,
    lineHeight: 18,
  },
  detailCard: {
    backgroundColor: '#1E293B',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#334155',
    marginBottom: 12,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#263348',
  },
  detailKey: {
    color: '#94A3B8',
    fontSize: 12,
  },
  detailValue: {
    color: '#F8FAFC',
    fontSize: 13,
    fontWeight: '600',
  },
  detailValueHighlight: {
    color: '#10B981',
    fontSize: 15,
    fontWeight: '800',
  },
  chaveContainer: {
    paddingTop: 8,
  },
  chaveText: {
    color: '#CBD5E1',
    fontSize: 12,
    marginTop: 4,
  },
  supplierName: {
    color: '#F8FAFC',
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 2,
  },
  supplierSub: {
    color: '#94A3B8',
    fontSize: 12,
    marginBottom: 8,
  },
  summaryRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 12,
  },
  summaryBox: {
    flex: 1,
    backgroundColor: '#1E293B',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#334155',
    alignItems: 'center',
  },
  summaryNumber: {
    color: '#F8FAFC',
    fontSize: 18,
    fontWeight: '800',
  },
  summaryLabel: {
    color: '#94A3B8',
    fontSize: 11,
    marginTop: 2,
  },
  itemCard: {
    backgroundColor: '#1E293B',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#334155',
    marginBottom: 10,
  },
  itemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
    marginBottom: 6,
  },
  itemTitle: {
    flex: 1,
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '700',
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  statusBadgeVinculado: {
    backgroundColor: '#064E3B',
  },
  statusBadgeSugestao: {
    backgroundColor: '#1E3A8A',
  },
  statusBadgePendente: {
    backgroundColor: '#78350F',
  },
  statusBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  itemSub: {
    color: '#94A3B8',
    fontSize: 12,
    marginBottom: 6,
  },
  itemValuesRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  itemValueText: {
    color: '#E2E8F0',
    fontSize: 12,
    fontWeight: '600',
  },
  itemMetaText: {
    color: '#94A3B8',
    fontSize: 11,
  },
  linkedProductText: {
    color: '#34D399',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 6,
  },
  itemCodesText: {
    color: '#64748B',
    fontSize: 11,
    marginTop: 6,
  },
  secondaryFooterButton: {
    backgroundColor: '#334155',
    paddingVertical: 13,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 10,
  },
  secondaryFooterButtonText: {
    color: '#F8FAFC',
    fontSize: 13,
    fontWeight: '600',
  },
});
