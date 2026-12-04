import React, { useEffect, useReducer, useRef } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useAuth } from '../../../contexts/AuthContext';
import {
  NFE_ALLOWED_XML_EXTENSIONS,
  NFE_MAX_XML_SIZE_BYTES,
} from '../contracts/limits';
import { pickXmlDocument } from '../preview/documentPickerAdapter';
import { uploadNfeXmlPreview } from '../preview/previewApi';
import {
  getPreviewNoticeViewModel,
  getStatusVinculoLabel,
  validateSelectedXmlFile,
} from '../preview/xmlValidation';
import { parseNfceQrCode } from '../scanner/nfcQrParser';
import { executeXmlConciliationAndPreviewFlow } from '../scanner/nfcScannerFlow';
import {
  checkTenantIntegrity,
  createInitialNfcScannerContext,
  mapExpoCameraPermission,
  mapPreviewApiErrorToState,
  nfcScannerReducer,
  PREVIEW_NETWORK_ERROR_MESSAGE,
  PREVIEW_SERVER_ERROR_MESSAGE,
  PREVIEW_SESSION_EXPIRED_MESSAGE,
} from '../scanner/nfcScannerStateMachine';
import {
  conciliateQrWithXmlKey,
  extractKeyFromXmlContent,
  readXmlTextFromFile,
} from '../scanner/xmlKeyExtractor';
import type { NfePreviewItem } from '../types/nfe-preview';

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

export const NfcScannerScreen: React.FC = () => {
  const { navegarPara, logout, empresa, activeEmpresaId, canAccessFiscal } = useAuth();
  const currentTenantId = activeEmpresaId ?? empresa?.id ?? null;

  const [permission, requestPermission] = useCameraPermissions();
  const [ctx, dispatch] = useReducer(
    nfcScannerReducer,
    currentTenantId,
    createInitialNfcScannerContext
  );

  const isMountedRef = useRef(true);
  const scanInFlightRef = useRef(false);
  const currentTenantIdRef = useRef<number | null>(currentTenantId);
  currentTenantIdRef.current = currentTenantId;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Monitora integridade multiempresa
  useEffect(() => {
    if (!checkTenantIntegrity(ctx, currentTenantId)) {
      dispatch({ type: 'TENANT_CHANGED' });
    }
  }, [currentTenantId, ctx.empresaIdOrigem]);

  // Atualiza permissão da câmera no estado somente se o contexto multiempresa for válido
  useEffect(() => {
    if (permission && checkTenantIntegrity(ctx, currentTenantId)) {
      const mapped = mapExpoCameraPermission(permission);
      dispatch({ type: 'PERMISSION_RESULT', permission: mapped });
    }
  }, [permission, currentTenantId, ctx.empresaIdOrigem]);

  const handleRequestCameraPermission = async () => {
    if (!checkTenantIntegrity(ctx, currentTenantIdRef.current)) {
      dispatch({ type: 'TENANT_CHANGED' });
      return;
    }
    dispatch({ type: 'REQUEST_PERMISSION_START' });
    try {
      const res = await requestPermission();
      const mapped = mapExpoCameraPermission(res);
      dispatch({ type: 'PERMISSION_RESULT', permission: mapped });
    } catch {
      dispatch({ type: 'PERMISSION_RESULT', permission: 'CAMERA_ERROR' });
    }
  };

  const handleBarcodeScanned = (scanningResult: { data: string }) => {
    if (!checkTenantIntegrity(ctx, currentTenantIdRef.current)) {
      dispatch({ type: 'TENANT_CHANGED' });
      return;
    }
    if (scanInFlightRef.current || ctx.scanLocked || !ctx.cameraActive) {
      return;
    }

    scanInFlightRef.current = true;
    const rawData = scanningResult?.data ?? '';

    // Segurança: o QR Code é utilizado estritamente para interpretação e extração local da chave
    const parseResult = parseNfceQrCode(rawData);
    dispatch({
      type: 'QR_SCANNED',
      rawContent: rawData,
      parseResult,
    });

    setTimeout(() => {
      scanInFlightRef.current = false;
    }, 500);
  };

  const handlePickXmlAndConciliate = async () => {
    await executeXmlConciliationAndPreviewFlow({
      ctx,
      getCurrentTenantId: () => currentTenantIdRef.current,
      isMounted: () => isMountedRef.current,
      dispatch,
      pickXmlDocument,
      validateSelectedXmlFile: (file) =>
        validateSelectedXmlFile(file, {
          maxSizeBytes: NFE_MAX_XML_SIZE_BYTES,
          allowedExtensions: NFE_ALLOWED_XML_EXTENSIONS,
        }),
      readXmlTextFromFile,
      extractKeyFromXmlContent,
      conciliateQrWithXmlKey,
      uploadNfeXmlPreview,
      checkTenantIntegrity,
      mapPreviewApiErrorToState,
    });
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
          <Text style={styles.topBarTitle}>Escanear Cupom NFC-e</Text>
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

  const noticeModel = ctx.preview ? getPreviewNoticeViewModel(ctx.preview) : null;

  return (
    <View style={styles.container}>
      {/* Topbar */}
      <View style={styles.topBar}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => navegarPara('DASHBOARD')}
          activeOpacity={0.8}
        >
          <Text style={styles.backButtonText}>Voltar</Text>
        </TouchableOpacity>
        <View style={styles.topBarCenter}>
          <Text style={styles.topBarTitle}>Escanear Cupom NFC-e</Text>
          <Text style={styles.topBarSubtitle} numberOfLines={1}>
            {empresa?.nome_fantasia || empresa?.nome_empresarial || 'Gestor MEI'}
          </Text>
        </View>
        <TouchableOpacity
          style={styles.cancelButton}
          onPress={() => dispatch({ type: 'RESET_FLOW', empresaId: currentTenantId })}
          activeOpacity={0.8}
        >
          <Text style={styles.cancelButtonText}>Reiniciar</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Banner de Aviso de Tenant Alterado ou Ausente */}
        {ctx.state === 'TENANT_CHANGED' && (
          <View style={styles.warningCard}>
            <Text style={styles.warningTitle}>
              {currentTenantId === null ? 'Empresa Ativa Não Selecionada' : 'Empresa Ativa Alterada'}
            </Text>
            <Text style={styles.warningText}>
              {currentTenantId === null
                ? 'Selecione uma empresa ativa antes de iniciar a leitura de cupons fiscais.'
                : ctx.errorMessage ??
                  'O tenant ativo foi alterado durante a operação. O fluxo foi reiniciado por segurança.'}
            </Text>
            {currentTenantId !== null ? (
              <TouchableOpacity
                style={styles.primaryButton}
                onPress={() => dispatch({ type: 'RESET_FLOW', empresaId: currentTenantId })}
              >
                <Text style={styles.primaryButtonText}>Reiniciar fluxo na Nova Empresa</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={styles.secondaryFooterButton}
                onPress={() => navegarPara('DASHBOARD')}
              >
                <Text style={styles.secondaryFooterButtonText}>Voltar ao Dashboard</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* Área da Câmera (ativa apenas nos estados CAMERA_READY / SCANNING) */}
        {ctx.cameraActive && (
          <View style={styles.cameraContainer}>
            {Platform.OS === 'web' ? (
              <View style={styles.webFallbackContainer}>
                <Text style={styles.cameraGuideText}>
                  A leitura de QR Code via câmera nativa é otimizada para dispositivos móveis (Android/iOS).
                </Text>
                <TouchableOpacity
                  style={styles.primaryButton}
                  onPress={() => {
                    // Simulação para testes em ambiente web
                    const sampleNfc =
                      'https://www.sefaz.sp.gov.br/nfce/qrcode?p=35261012345678000190650010000001231123456788|2|1|1|1234567890abcdef1234567890abcdef12345678';
                    handleBarcodeScanned({ data: sampleNfc });
                  }}
                >
                  <Text style={styles.primaryButtonText}>Simular Leitura NFC-e de Teste</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <CameraView
                style={styles.cameraView}
                facing="back"
                barcodeScannerSettings={{
                  barcodeTypes: ['qr'],
                }}
                onBarcodeScanned={handleBarcodeScanned}
              >
                {/* Moldura / Reticle do Scanner */}
                <View style={styles.reticleOverlay}>
                  <View style={styles.reticleBox}>
                    <View style={[styles.cornerBracket, styles.topLeft]} />
                    <View style={[styles.cornerBracket, styles.topRight]} />
                    <View style={[styles.cornerBracket, styles.bottomLeft]} />
                    <View style={[styles.cornerBracket, styles.bottomRight]} />
                  </View>
                  <Text style={styles.reticleText}>
                    Aponte a câmera para o QR Code do cupom NFC-e
                  </Text>
                </View>
              </CameraView>
            )}
          </View>
        )}

        {/* Permissão de Câmera Negada / Pendente */}
        {ctx.permissionState !== 'GRANTED' && !ctx.cameraActive && ctx.state !== 'TENANT_CHANGED' && (
          <View style={styles.infoCard}>
            <Text style={styles.infoTitle}>Permissão de Acesso à Câmera</Text>
            <Text style={styles.infoDescription}>
              Para realizar a identificação rápida da NFC-e, o aplicativo precisa de permissão para ler o QR Code impresso no cupom fiscal.
            </Text>
            {ctx.permissionState === 'PERMANENTLY_DENIED' ? (
              <View style={styles.errorBanner}>
                <Text style={styles.errorText}>
                  Acesso à câmera foi permanentemente negado. Abra as configurações do sistema operacional do seu celular para autorizar o acesso à câmera.
                </Text>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.selectButton}
                onPress={handleRequestCameraPermission}
                activeOpacity={0.8}
              >
                <Text style={styles.selectButtonText}>Conceder Acesso à Câmera</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* Erro de Leitura ou Rejeição (Modelo 55, QR Inválido, etc.) */}
        {(ctx.state === 'INVALID_QR' || ctx.state === 'MISMATCH' || ctx.state === 'INVALID_XML') && (
          <View style={styles.errorBanner}>
            <Text style={styles.errorTitle}>
              {ctx.state === 'MISMATCH'
                ? 'Divergência na Conciliação'
                : 'Não foi possível validar o documento'}
            </Text>
            <Text style={styles.errorText}>{ctx.errorMessage}</Text>
            <TouchableOpacity
              style={styles.retryButton}
              onPress={() => dispatch({ type: 'RETRY_SCAN' })}
              activeOpacity={0.8}
            >
              <Text style={styles.retryButtonText}>Escanear Novamente</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Erro de Comunicação, Servidor ou Sessão Expirada no Preview */}
        {(ctx.state === 'NETWORK_ERROR' ||
          ctx.state === 'SERVER_ERROR' ||
          ctx.state === 'SESSION_EXPIRED') && (
          <View style={styles.errorBanner}>
            <Text style={styles.errorTitle}>
              {ctx.state === 'NETWORK_ERROR'
                ? 'Falha de Comunicação'
                : ctx.state === 'SERVER_ERROR'
                ? 'Erro no Servidor'
                : 'Sessão Expirada'}
            </Text>
            <Text style={styles.errorText}>
              {ctx.errorMessage ??
                (ctx.state === 'NETWORK_ERROR'
                  ? PREVIEW_NETWORK_ERROR_MESSAGE
                  : ctx.state === 'SERVER_ERROR'
                  ? PREVIEW_SERVER_ERROR_MESSAGE
                  : PREVIEW_SESSION_EXPIRED_MESSAGE)}
            </Text>
            {ctx.state === 'SESSION_EXPIRED' ? (
              <TouchableOpacity
                style={styles.retryButton}
                onPress={() => {
                  void logout();
                }}
                activeOpacity={0.8}
              >
                <Text style={styles.retryButtonText}>Ir para Login</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={styles.retryButton}
                onPress={() => dispatch({ type: 'RETRY_XML_SELECTION' })}
                activeOpacity={0.8}
              >
                <Text style={styles.retryButtonText}>Tentar novamente</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={styles.secondaryFooterButton}
              onPress={() => dispatch({ type: 'RESET_FLOW', empresaId: currentTenantId })}
              activeOpacity={0.8}
            >
              <Text style={styles.secondaryFooterButtonText}>Reiniciar fluxo</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Alerta de Duplicidade */}
        {ctx.state === 'DUPLICATE' && (
          <View style={styles.warningCard}>
            <Text style={styles.warningTitle}>NF-e Já Importada Anteriormente</Text>
            <Text style={styles.warningText}>
              {ctx.errorMessage ?? 'Esta nota fiscal já possui registro prévio de importação para sua empresa.'}
            </Text>
            <TouchableOpacity
              style={styles.secondaryFooterButton}
              onPress={() => navegarPara('DASHBOARD')}
              activeOpacity={0.8}
            >
              <Text style={styles.secondaryFooterButtonText}>Voltar ao Dashboard</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Card do QR Code Validado com Sucesso */}
        {ctx.validatedKeyData && (
          <View style={styles.successCard}>
            <Text style={styles.sectionLabel}>CUPOM IDENTIFICADO (NFC-e · MODELO 65)</Text>
            <Text style={styles.chaveText} selectable>
              Chave: {ctx.validatedKeyData.chaveAcesso}
            </Text>
            <View style={styles.detailRow}>
              <Text style={styles.detailKey}>UF de Emissão</Text>
              <Text style={styles.detailValue}>
                {ctx.validatedKeyData.uf} (Código {ctx.validatedKeyData.codigoUf})
              </Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={styles.detailKey}>Número / Série</Text>
              <Text style={styles.detailValue}>
                {ctx.validatedKeyData.numeroNota} / {ctx.validatedKeyData.serie}
              </Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={styles.detailKey}>CNPJ Emitente</Text>
              <Text style={styles.detailValue}>{ctx.validatedKeyData.cnpjEmitente}</Text>
            </View>
          </View>
        )}

        {/* Etapa de Seleção do XML para Conciliação */}
        {ctx.state === 'QR_VALIDATED' && (
          <View style={styles.infoCard}>
            <Text style={styles.infoTitle}>Etapa 2: Conciliação com o XML</Text>
            <Text style={styles.infoDescription}>
              O QR Code identificou a compra. Agora selecione o arquivo .xml correspondente para cruzar as informações e gerar o preview estruturado de itens e custos.
            </Text>
            <TouchableOpacity
              style={styles.selectButton}
              onPress={handlePickXmlAndConciliate}
              activeOpacity={0.8}
            >
              <Text style={styles.selectButtonText}>Selecionar Arquivo XML do Cupom</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Loading do Preview */}
        {ctx.state === 'PREVIEW' && (
          <View style={styles.loadingCard}>
            <ActivityIndicator size="large" color="#059669" />
            <Text style={styles.loadingTitle}>Conciliando e gerando preview no servidor...</Text>
            <Text style={styles.loadingSubtitle}>
              Conferindo fornecedor, totais e cruzamento com o catálogo de produtos.
            </Text>
          </View>
        )}

        {/* PREVIEW_READY — Escopo final aprovado do MOBILE-QR-03-A */}
        {ctx.state === 'PREVIEW_READY' && ctx.preview && noticeModel && (
          <>
            <View style={styles.permanentNoticeCard}>
              <Text style={styles.permanentNoticeTitle}>PREVIEW CONCLUÍDO (MODO DE VISUALIZAÇÃO)</Text>
              <Text style={styles.permanentNoticeText}>{noticeModel.permanentNotice}</Text>
              <Text style={styles.scopeNoticeText}>
                O escopo da etapa MOBILE-QR-03-A encerra-se na conferência do preview. Nenhuma movimentação de estoque ou alteração de saldo foi realizada.
              </Text>
            </View>

            <Text style={styles.sectionLabel}>DADOS DO DOCUMENTO FISCAL</Text>
            <View style={styles.detailCard}>
              <View style={styles.detailRow}>
                <Text style={styles.detailKey}>Número / Série</Text>
                <Text style={styles.detailValue}>
                  {ctx.preview.numero_nota} / {ctx.preview.serie}
                </Text>
              </View>
              <View style={styles.detailRow}>
                <Text style={styles.detailKey}>Emissão</Text>
                <Text style={styles.detailValue}>{ctx.preview.data_emissao}</Text>
              </View>
              <View style={styles.detailRow}>
                <Text style={styles.detailKey}>Valor Total</Text>
                <Text style={styles.detailValueHighlight}>
                  {formatCurrency(ctx.preview.valor_total)}
                </Text>
              </View>
            </View>

            <Text style={styles.sectionLabel}>FORNECEDOR</Text>
            <View style={styles.detailCard}>
              <Text style={styles.supplierName}>{ctx.preview.fornecedor.nome}</Text>
              <View style={styles.detailRow}>
                <Text style={styles.detailKey}>CNPJ</Text>
                <Text style={styles.detailValue}>{ctx.preview.fornecedor.cnpj}</Text>
              </View>
            </View>

            <Text style={styles.sectionLabel}>RESUMO DOS ITENS</Text>
            <View style={styles.summaryRow}>
              <View style={styles.summaryBox}>
                <Text style={styles.summaryNumber}>{ctx.preview.total_itens}</Text>
                <Text style={styles.summaryLabel}>Total</Text>
              </View>
              <View style={styles.summaryBox}>
                <Text style={[styles.summaryNumber, { color: '#10B981' }]}>
                  {ctx.preview.itens_vinculados}
                </Text>
                <Text style={styles.summaryLabel}>Vinculados</Text>
              </View>
              <View style={styles.summaryBox}>
                <Text style={[styles.summaryNumber, { color: '#F59E0B' }]}>
                  {ctx.preview.itens_pendentes}
                </Text>
                <Text style={styles.summaryLabel}>Pendentes</Text>
              </View>
            </View>

            <Text style={styles.sectionLabel}>ITENS CONCILIADOS ({ctx.preview.itens.length})</Text>
            {ctx.preview.itens.map((item: NfePreviewItem) => (
              <View key={`${item.numero_item}-${item.codigo_fornecedor}`} style={styles.itemCard}>
                <View style={styles.itemHeader}>
                  <Text style={styles.itemTitle} numberOfLines={2}>
                    #{item.numero_item} · {item.descricao_fornecedor}
                  </Text>
                  <View style={styles.statusBadge}>
                    <Text style={styles.statusBadgeText}>
                      {getStatusVinculoLabel(item.status_vinculo)}
                    </Text>
                  </View>
                </View>
                <Text style={styles.itemSub}>
                  Qtd: {formatNumber(item.quantidade_comercial, 3)} {item.unidade_comercial} × {formatCurrency(item.valor_unitario)} = {formatCurrency(item.valor_total)}
                </Text>
              </View>
            ))}

            <TouchableOpacity
              style={styles.secondaryFooterButton}
              onPress={() => navegarPara('DASHBOARD')}
              activeOpacity={0.8}
            >
              <Text style={styles.secondaryFooterButtonText}>Concluir Conferência e Voltar</Text>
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
  cancelButton: {
    backgroundColor: '#475569',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
  },
  cancelButtonText: {
    color: '#F8FAFC',
    fontSize: 12,
    fontWeight: '600',
  },
  restrictedBox: {
    padding: 16,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 40,
  },
  cameraContainer: {
    height: 320,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#000000',
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#334155',
  },
  cameraView: {
    flex: 1,
  },
  webFallbackContainer: {
    flex: 1,
    padding: 20,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cameraGuideText: {
    color: '#94A3B8',
    fontSize: 13,
    textAlign: 'center',
    marginBottom: 16,
    lineHeight: 18,
  },
  reticleOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  reticleBox: {
    width: 220,
    height: 220,
    position: 'relative',
  },
  cornerBracket: {
    position: 'absolute',
    width: 32,
    height: 32,
    borderColor: '#38BDF8',
  },
  topLeft: {
    top: 0,
    left: 0,
    borderTopWidth: 4,
    borderLeftWidth: 4,
    borderTopLeftRadius: 8,
  },
  topRight: {
    top: 0,
    right: 0,
    borderTopWidth: 4,
    borderRightWidth: 4,
    borderTopRightRadius: 8,
  },
  bottomLeft: {
    bottom: 0,
    left: 0,
    borderBottomWidth: 4,
    borderLeftWidth: 4,
    borderBottomLeftRadius: 8,
  },
  bottomRight: {
    bottom: 0,
    right: 0,
    borderBottomWidth: 4,
    borderRightWidth: 4,
    borderBottomRightRadius: 8,
  },
  reticleText: {
    color: '#F8FAFC',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 18,
    textAlign: 'center',
    paddingHorizontal: 20,
    backgroundColor: 'rgba(15, 23, 42, 0.75)',
    paddingVertical: 6,
    borderRadius: 6,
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
  primaryButton: {
    backgroundColor: '#059669',
    paddingVertical: 13,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 10,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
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
  warningCard: {
    backgroundColor: '#451A03',
    borderWidth: 1,
    borderColor: '#D97706',
    borderRadius: 12,
    padding: 14,
    marginBottom: 14,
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
  successCard: {
    backgroundColor: '#064E3B',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#059669',
    marginBottom: 14,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#94A3B8',
    letterSpacing: 1,
    marginTop: 8,
    marginBottom: 8,
  },
  chaveText: {
    color: '#A7F3D0',
    fontSize: 12,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    marginBottom: 10,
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
  supplierName: {
    color: '#F8FAFC',
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 4,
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
    marginBottom: 6,
  },
  scopeNoticeText: {
    color: '#6EE7B7',
    fontSize: 11,
    lineHeight: 16,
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
    fontSize: 13,
    fontWeight: '700',
  },
  statusBadge: {
    backgroundColor: '#064E3B',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  statusBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  itemSub: {
    color: '#94A3B8',
    fontSize: 12,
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
    fontSize: 14,
    fontWeight: '600',
  },
});
