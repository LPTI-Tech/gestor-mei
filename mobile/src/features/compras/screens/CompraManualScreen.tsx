import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useAuth } from '../../../contexts/AuthContext';
import { FORMAS_PAGAMENTO_COMPRA } from '../contracts/limits';
import { comprasApi } from '../services/comprasApi';
import { pickComprovanteDocument } from '../services/comprovantePickerAdapter';
import {
  backToReview,
  buildCompraManualPayload,
  calculateCompraImpact,
  classifyCompraApiError,
  completeAttachmentUpload,
  completeEfetivacao,
  createInitialCompraManualState,
  discardDraft,
  enterConfirmStep,
  failAttachmentUpload,
  failEfetivacao,
  goToImpactPreview,
  skipAttachmentToReview,
  startAttachmentUpload,
  startEfetivacao,
  updateDraft,
} from '../state/compraManualStateMachine';
import type {
  FormaPagamentoCompra,
  FornecedorResponse,
  ProdutoCompraItem,
} from '../types/compras';
import {
  validateComprovanteFile,
  type SelectedComprovanteFile,
} from '../validation/comprovanteValidation';

export const CompraManualScreen: React.FC = () => {
  const { user, navegarPara } = useAuth();
  const [state, setState] = useState(() => createInitialCompraManualState(user?.role));
  const [cameraOpen, setCameraOpen] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView | null>(null);

  const [fornecedores, setFornecedores] = useState<FornecedorResponse[]>([]);
  const [produtos, setProdutos] = useState<ProdutoCompraItem[]>([]);
  const [loadingCatalogs, setLoadingCatalogs] = useState(false);

  // Item em edição para adicionar à compra
  const [selectedProdutoId, setSelectedProdutoId] = useState<number | null>(null);
  const [itemQtd, setItemQtd] = useState('1');
  const [itemUnidade, setItemUnidade] = useState('UN');
  const [itemFator, setItemFator] = useState('1');
  const [itemValorUnit, setItemValorUnit] = useState('');
  const [itemAtualizarCusto, setItemAtualizarCusto] = useState(true);

  // Cadastro rápido explícito de produto (POST /api/produtos)
  const [showQuickProduct, setShowQuickProduct] = useState(false);
  const [quickProdNome, setQuickProdNome] = useState('');
  const [quickProdPreco, setQuickProdPreco] = useState('0');
  const [savingQuickProd, setSavingQuickProd] = useState(false);
  const [quickProdError, setQuickProdError] = useState<string | null>(null);

  useEffect(() => {
    setState(createInitialCompraManualState(user?.role));
  }, [user?.role]);

  useEffect(() => {
    if (state.rbacBlocked || state.step !== 'REVISAR_RELACIONAR') {
      return;
    }
    let active = true;
    setLoadingCatalogs(true);
    Promise.all([
      comprasApi.getFornecedoresSugestoes().catch(() => [] as FornecedorResponse[]),
      comprasApi.getProdutosAtivos().catch(() => [] as ProdutoCompraItem[]),
    ])
      .then(([forns, prods]) => {
        if (!active) return;
        setFornecedores(forns);
        setProdutos(prods.filter((p) => p.ativo && p.tipo === 'PRODUTO'));
      })
      .finally(() => {
        if (active) setLoadingCatalogs(false);
      });
    return () => {
      active = false;
    };
  }, [state.rbacBlocked, state.step]);

  const produtosById = useMemo(() => {
    const map: Record<number, ProdutoCompraItem> = {};
    for (const p of produtos) {
      map[p.id] = p;
    }
    return map;
  }, [produtos]);

  const impact = useMemo(
    () => calculateCompraImpact(state.draft.itens, produtosById),
    [state.draft.itens, produtosById]
  );

  const handleUploadFile = async (file: SelectedComprovanteFile) => {
    const validation = validateComprovanteFile(file);
    if (!validation.ok) {
      setState((prev) => ({ ...prev, errorMessage: validation.errorMessage }));
      return;
    }

    setState((prev) => startAttachmentUpload(prev));
    try {
      const uploaded = await comprasApi.uploadComprovante(file);
      setState((prev) => completeAttachmentUpload(prev, uploaded));
    } catch (err: any) {
      const classified = classifyCompraApiError(err);
      setState((prev) => failAttachmentUpload(prev, classified.message));
    }
  };

  const handlePickDocument = async () => {
    const picked = await pickComprovanteDocument();
    if (picked.canceled) return;
    await handleUploadFile(picked.file);
  };

  const handleOpenCamera = async () => {
    if (!permission?.granted) {
      const res = await requestPermission();
      if (!res.granted) {
        setState((prev) => ({
          ...prev,
          errorMessage: 'Permissão de câmera necessária para fotografar o comprovante.',
        }));
        return;
      }
    }
    setCameraOpen(true);
  };

  const handleCapturePhoto = async () => {
    if (!cameraRef.current) return;
    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 0.85 });
      setCameraOpen(false);
      if (!photo?.uri) return;
      await handleUploadFile({
        name: `comprovante_${Date.now()}.jpg`,
        uri: photo.uri,
        mimeType: 'image/jpeg',
      });
    } catch {
      setCameraOpen(false);
      setState((prev) => ({
        ...prev,
        errorMessage: 'Não foi possível capturar a foto do comprovante.',
      }));
    }
  };

  const handleAddItem = () => {
    if (!selectedProdutoId) {
      setState((prev) => ({ ...prev, errorMessage: 'Selecione um produto ativo.' }));
      return;
    }
    const qtd = Number(itemQtd.replace(',', '.'));
    const fator = Number(itemFator.replace(',', '.'));
    const vUnit = Number(itemValorUnit.replace(',', '.'));

    if (!Number.isFinite(qtd) || qtd <= 0) {
      setState((prev) => ({ ...prev, errorMessage: 'Quantidade deve ser maior que zero.' }));
      return;
    }
    if (!Number.isFinite(fator) || fator <= 0) {
      setState((prev) => ({ ...prev, errorMessage: 'Fator de conversão deve ser maior que zero.' }));
      return;
    }
    if (!Number.isFinite(vUnit) || vUnit < 0) {
      setState((prev) => ({ ...prev, errorMessage: 'Valor unitário inválido.' }));
      return;
    }

    const vTotal = Number((qtd * vUnit).toFixed(2));
    setState((prev) =>
      updateDraft(prev, {
        itens: [
          ...prev.draft.itens,
          {
            produto_id: selectedProdutoId,
            quantidade: qtd,
            unidade: itemUnidade.trim() || 'UN',
            fator_conversao: fator,
            valor_unitario: vUnit,
            valor_total: vTotal,
            atualizar_custo: itemAtualizarCusto,
          },
        ],
      })
    );
    setSelectedProdutoId(null);
    setItemQtd('1');
    setItemFator('1');
    setItemValorUnit('');
  };

  const handleRemoveItem = (idx: number) => {
    setState((prev) =>
      updateDraft(prev, {
        itens: prev.draft.itens.filter((_, i) => i !== idx),
      })
    );
  };

  const handleCreateQuickProduct = async () => {
    const nome = quickProdNome.trim();
    if (nome.length < 2) {
      setQuickProdError('Informe o nome do produto (mínimo 2 caracteres).');
      return;
    }
    const precoVenda = Number(quickProdPreco.replace(',', '.')) || 0;
    setSavingQuickProd(true);
    setQuickProdError(null);
    try {
      const novo = await comprasApi.criarProdutoRapido({
        nome,
        tipo: 'PRODUTO',
        categoria: 'Outros',
        preco_venda: precoVenda,
        custo_unitario: 0,
        quantidade_estoque: 0,
        estoque_minimo: 0,
        ativo: true,
      });
      setProdutos((prev) => [novo, ...prev]);
      setSelectedProdutoId(novo.id);
      setQuickProdNome('');
      setQuickProdPreco('0');
      setShowQuickProduct(false);
    } catch (err: any) {
      setQuickProdError(classifyCompraApiError(err).message);
    } finally {
      setSavingQuickProd(false);
    }
  };

  const handleEfetivarCompra = async () => {
    const nextState = startEfetivacao(state);
    setState(nextState);
    try {
      const payload = buildCompraManualPayload(nextState);
      const res = await comprasApi.criarCompraManual(payload);
      setState((prev) => completeEfetivacao(prev, res));
    } catch (err: any) {
      const classified = classifyCompraApiError(err);
      setState((prev) => failEfetivacao(prev, classified));
    }
  };

  if (state.rbacBlocked) {
    return (
      <View style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>Compra Manual Assistida</Text>
          <TouchableOpacity onPress={() => navegarPara('DASHBOARD')} style={styles.backBtn}>
            <Text style={styles.backBtnText}>Voltar</Text>
          </TouchableOpacity>
        </View>
        <View style={styles.card}>
          <Text style={styles.errorTitle}>Acesso Restrito (Perfil Operador)</Text>
          <Text style={styles.mutedText}>
            Perfis OPERATOR/OPERADOR não possuem permissão para enviar comprovantes ou registrar compras manuais.
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View>
          <Text style={styles.headerTitle}>Compra Manual Assistida</Text>
          <Text style={styles.headerStep}>Etapa: {state.step}</Text>
        </View>
        <TouchableOpacity
          onPress={() => {
            setState(discardDraft(user?.role));
            navegarPara('DASHBOARD');
          }}
          style={styles.backBtn}
        >
          <Text style={styles.backBtnText}>Voltar</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {state.errorMessage && (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{state.errorMessage}</Text>
          </View>
        )}

        {state.step === 'CAPTURAR' && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>1. Capturar Comprovante (Opcional)</Text>
            <Text style={styles.mutedText}>
              Envie foto (JPG, PNG, WEBP) ou PDF de até 10 MB. Metadados EXIF são removidos no servidor.
            </Text>

            {cameraOpen ? (
              <View style={styles.cameraBox}>
                <CameraView ref={cameraRef} style={styles.cameraView} facing="back" />
                <View style={styles.rowGap}>
                  <TouchableOpacity style={styles.primaryBtn} onPress={handleCapturePhoto}>
                    <Text style={styles.primaryBtnText}>Tirar Foto</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.secondaryBtn}
                    onPress={() => setCameraOpen(false)}
                  >
                    <Text style={styles.secondaryBtnText}>Cancelar Câmera</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <View style={styles.colGap}>
                <TouchableOpacity style={styles.primaryBtn} onPress={handleOpenCamera}>
                  <Text style={styles.primaryBtnText}>Fotografar com Câmera</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.secondaryBtn} onPress={handlePickDocument}>
                  <Text style={styles.secondaryBtnText}>Selecionar Galeria ou PDF</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.outlineBtn}
                  onPress={() => setState((prev) => skipAttachmentToReview(prev))}
                >
                  <Text style={styles.outlineBtnText}>Continuar sem Comprovante</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.nfeShortcutBtn}
                  onPress={() => navegarPara('NFC_SCANNER')}
                >
                  <Text style={styles.nfeShortcutText}>
                    Cupom possui QR Code NFC-e? Abrir Scanner NFC-e
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        )}

        {state.step === 'ENVIAR_ANEXO' && (
          <View style={styles.card}>
            <ActivityIndicator size="large" color="#059669" />
            <Text style={styles.loadingText}>Enviando e sanitizando comprovante...</Text>
          </View>
        )}

        {state.step === 'REVISAR_RELACIONAR' && (
          <View style={styles.colGap}>
            {state.draft.anexo_url && (
              <View style={styles.successBanner}>
                <Text style={styles.successText}>
                  Comprovante anexado: {state.draft.anexo_nome} ({state.draft.anexo_tipo})
                </Text>
              </View>
            )}

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>2. Fornecedor e Pagamento</Text>
              {loadingCatalogs && <ActivityIndicator color="#059669" />}

              {fornecedores.length > 0 && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
                  {fornecedores.slice(0, 8).map((f) => (
                    <TouchableOpacity
                      key={f.id}
                      style={styles.chip}
                      onPress={() =>
                        setState((prev) =>
                          updateDraft(prev, {
                            fornecedor_nome: f.nome,
                            fornecedor_cnpj_cpf: f.cnpj_cpf || '',
                            fornecedor_uf: f.uf || '',
                            fornecedor_cidade: f.cidade || '',
                          })
                        )
                      }
                    >
                      <Text style={styles.chipText}>{f.nome}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              )}

              <TextInput
                style={styles.input}
                placeholder="Nome do Fornecedor *"
                placeholderTextColor="#64748B"
                value={state.draft.fornecedor_nome}
                onChangeText={(v) => setState((prev) => updateDraft(prev, { fornecedor_nome: v }))}
              />
              <TextInput
                style={styles.input}
                placeholder="CNPJ/CPF (opcional)"
                placeholderTextColor="#64748B"
                value={state.draft.fornecedor_cnpj_cpf}
                onChangeText={(v) =>
                  setState((prev) => updateDraft(prev, { fornecedor_cnpj_cpf: v }))
                }
              />
              <TextInput
                style={styles.input}
                placeholder="Nº Recibo / Cupom (opcional)"
                placeholderTextColor="#64748B"
                value={state.draft.numero_documento}
                onChangeText={(v) =>
                  setState((prev) => updateDraft(prev, { numero_documento: v }))
                }
              />

              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
                {FORMAS_PAGAMENTO_COMPRA.map((fp: FormaPagamentoCompra) => (
                  <TouchableOpacity
                    key={fp}
                    style={[
                      styles.chip,
                      state.draft.forma_pagamento === fp && styles.chipSelected,
                    ]}
                    onPress={() =>
                      setState((prev) => updateDraft(prev, { forma_pagamento: fp }))
                    }
                  >
                    <Text style={styles.chipText}>{fp}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>

            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.sectionTitle}>3. Relacionar Produtos</Text>
                <TouchableOpacity onPress={() => setShowQuickProduct((v) => !v)}>
                  <Text style={styles.linkText}>
                    {showQuickProduct ? 'Fechar Cadastro' : '+ Novo Produto'}
                  </Text>
                </TouchableOpacity>
              </View>

              {showQuickProduct && (
                <View style={styles.subCard}>
                  <Text style={styles.subTitle}>Cadastro Rápido (POST /api/produtos)</Text>
                  {quickProdError && <Text style={styles.errorText}>{quickProdError}</Text>}
                  <TextInput
                    style={styles.input}
                    placeholder="Nome do novo produto *"
                    placeholderTextColor="#64748B"
                    value={quickProdNome}
                    onChangeText={setQuickProdNome}
                  />
                  <TextInput
                    style={styles.input}
                    placeholder="Preço de venda (R$)"
                    placeholderTextColor="#64748B"
                    keyboardType="decimal-pad"
                    value={quickProdPreco}
                    onChangeText={setQuickProdPreco}
                  />
                  <TouchableOpacity
                    style={styles.secondaryBtn}
                    disabled={savingQuickProd}
                    onPress={handleCreateQuickProduct}
                  >
                    <Text style={styles.secondaryBtnText}>
                      {savingQuickProd ? 'Salvando...' : 'Cadastrar Produto'}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}

              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
                {produtos.map((p) => (
                  <TouchableOpacity
                    key={p.id}
                    style={[
                      styles.chip,
                      selectedProdutoId === p.id && styles.chipSelected,
                    ]}
                    onPress={() => setSelectedProdutoId(p.id)}
                  >
                    <Text style={styles.chipText}>{p.nome}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              <View style={styles.rowGap}>
                <TextInput
                  style={[styles.input, styles.flex1]}
                  placeholder="Qtd"
                  placeholderTextColor="#64748B"
                  keyboardType="decimal-pad"
                  value={itemQtd}
                  onChangeText={setItemQtd}
                />
                <TextInput
                  style={[styles.input, styles.flex1]}
                  placeholder="UN"
                  placeholderTextColor="#64748B"
                  value={itemUnidade}
                  onChangeText={setItemUnidade}
                />
                <TextInput
                  style={[styles.input, styles.flex1]}
                  placeholder="Fator"
                  placeholderTextColor="#64748B"
                  keyboardType="decimal-pad"
                  value={itemFator}
                  onChangeText={setItemFator}
                />
                <TextInput
                  style={[styles.input, styles.flex1]}
                  placeholder="V. Unit"
                  placeholderTextColor="#64748B"
                  keyboardType="decimal-pad"
                  value={itemValorUnit}
                  onChangeText={setItemValorUnit}
                />
              </View>

              <TouchableOpacity
                style={styles.outlineBtn}
                onPress={() => setItemAtualizarCusto((v) => !v)}
              >
                <Text style={styles.outlineBtnText}>
                  Atualizar custo do produto: {itemAtualizarCusto ? 'SIM' : 'NÃO'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.secondaryBtn} onPress={handleAddItem}>
                <Text style={styles.secondaryBtnText}>Adicionar Item</Text>
              </TouchableOpacity>

              {state.draft.itens.map((it, idx) => (
                <View key={`${it.produto_id}-${idx}`} style={styles.itemRow}>
                  <View style={styles.flex1}>
                    <Text style={styles.itemTitle}>
                      {produtosById[it.produto_id]?.nome || `Produto #${it.produto_id}`}
                    </Text>
                    <Text style={styles.mutedText}>
                      {it.quantidade} {it.unidade} x {it.fator_conversao} | R$ {it.valor_total.toFixed(2)}
                    </Text>
                  </View>
                  <TouchableOpacity onPress={() => handleRemoveItem(idx)}>
                    <Text style={styles.removeText}>Remover</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </View>

            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => setState((prev) => goToImpactPreview(prev))}
            >
              <Text style={styles.primaryBtnText}>Pré-visualizar Impacto</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.dangerOutlineBtn}
              onPress={() => setState(discardDraft(user?.role))}
            >
              <Text style={styles.dangerOutlineText}>Descartar Rascunho</Text>
            </TouchableOpacity>
          </View>
        )}

        {state.step === 'PRE_VISUALIZAR_IMPACTO' && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>4. Pré-visualização de Impacto</Text>
            <Text style={styles.mutedText}>
              Fornecedor: {state.draft.fornecedor_nome} | Total: R${' '}
              {impact.valor_total_compra.toFixed(2)}
            </Text>

            {impact.itens.map((item) => (
              <View key={item.produto_id} style={styles.itemRow}>
                <View style={styles.flex1}>
                  <Text style={styles.itemTitle}>{item.produto_nome}</Text>
                  <Text style={styles.mutedText}>
                    Estoque: {item.estoque_atual} {'->'} {item.estoque_projetado} (+
                    {item.quantidade_entrada})
                  </Text>
                  <Text style={styles.mutedText}>
                    Custo: R$ {item.custo_atual.toFixed(2)} {'->'} R${' '}
                    {item.custo_projetado.toFixed(2)}
                  </Text>
                </View>
              </View>
            ))}

            <View style={styles.colGap}>
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={() => setState((prev) => enterConfirmStep(prev))}
              >
                <Text style={styles.primaryBtnText}>Avançar para Confirmação</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={() => setState((prev) => backToReview(prev))}
              >
                <Text style={styles.secondaryBtnText}>Voltar e Editar</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {(state.step === 'CONFIRMAR' || state.step === 'EFETIVAR') && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>5. Confirmar e Efetivar Compra</Text>
            <Text style={styles.mutedText}>
              Fornecedor: {state.draft.fornecedor_nome}
            </Text>
            <Text style={styles.mutedText}>
              Total ({impact.total_itens} itens): R$ {impact.valor_total_compra.toFixed(2)}
            </Text>
            <Text style={styles.idempText}>
              Chave de Idempotência: {state.idempotencyKey}
            </Text>

            <View style={styles.colGap}>
              <TouchableOpacity
                style={styles.primaryBtn}
                disabled={state.submitting}
                onPress={handleEfetivarCompra}
              >
                <Text style={styles.primaryBtnText}>
                  {state.submitting
                    ? 'Efetivando...'
                    : state.retryable
                    ? 'Tentar Novamente (Mesma Chave)'
                    : 'Confirmar e Efetivar'}
                </Text>
              </TouchableOpacity>

              {!state.submitting && (
                <TouchableOpacity
                  style={styles.secondaryBtn}
                  onPress={() => setState((prev) => backToReview(prev))}
                >
                  <Text style={styles.secondaryBtnText}>Voltar à Revisão</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        )}

        {state.step === 'CONCLUIDA' && state.result && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Compra Efetivada com Sucesso</Text>
            <Text style={styles.successText}>{state.result.mensagem}</Text>
            <Text style={styles.mutedText}>Compra ID: #{state.result.compra_id}</Text>
            <Text style={styles.mutedText}>Documento: {state.result.numero_documento}</Text>
            <Text style={styles.mutedText}>
              Total: R$ {state.result.valor_total.toFixed(2)} ({state.result.total_itens} itens)
            </Text>
            <View style={styles.colGap}>
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={() => setState(createInitialCompraManualState(user?.role))}
              >
                <Text style={styles.primaryBtnText}>Registrar Nova Compra</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={() => navegarPara('DASHBOARD')}
              >
                <Text style={styles.secondaryBtnText}>Voltar ao Dashboard</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0F172A' },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    backgroundColor: '#1E293B',
    borderBottomWidth: 1,
    borderBottomColor: '#334155',
  },
  headerTitle: { color: '#F8FAFC', fontSize: 18, fontWeight: '700' },
  headerStep: { color: '#34D399', fontSize: 12, marginTop: 2 },
  backBtn: { paddingHorizontal: 12, paddingVertical: 8, backgroundColor: '#334155', borderRadius: 8 },
  backBtnText: { color: '#E2E8F0', fontWeight: '600' },
  scrollContent: { padding: 16, gap: 12 },
  card: { backgroundColor: '#1E293B', borderRadius: 12, padding: 16, gap: 10 },
  subCard: { backgroundColor: '#0F172A', borderRadius: 8, padding: 12, gap: 8 },
  sectionTitle: { color: '#F8FAFC', fontSize: 16, fontWeight: '700' },
  subTitle: { color: '#CBD5E1', fontSize: 14, fontWeight: '600' },
  mutedText: { color: '#94A3B8', fontSize: 13 },
  idempText: { color: '#64748B', fontSize: 11 },
  input: {
    backgroundColor: '#0F172A',
    color: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  colGap: { gap: 10 },
  rowGap: { flexDirection: 'row', gap: 8 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  flex1: { flex: 1 },
  primaryBtn: { backgroundColor: '#059669', borderRadius: 8, padding: 14, alignItems: 'center' },
  primaryBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  secondaryBtn: { backgroundColor: '#334155', borderRadius: 8, padding: 12, alignItems: 'center' },
  secondaryBtnText: { color: '#F8FAFC', fontWeight: '600', fontSize: 14 },
  outlineBtn: {
    borderWidth: 1,
    borderColor: '#475569',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  outlineBtnText: { color: '#CBD5E1', fontWeight: '600', fontSize: 13 },
  dangerOutlineBtn: {
    borderWidth: 1,
    borderColor: '#EF4444',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  dangerOutlineText: { color: '#FCA5A5', fontWeight: '600', fontSize: 13 },
  nfeShortcutBtn: { padding: 10, alignItems: 'center' },
  nfeShortcutText: { color: '#38BDF8', fontSize: 13, fontWeight: '600' },
  chipRow: { flexDirection: 'row', marginVertical: 4 },
  chip: {
    backgroundColor: '#0F172A',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginRight: 8,
  },
  chipSelected: { borderColor: '#059669', backgroundColor: '#064E3B' },
  chipText: { color: '#E2E8F0', fontSize: 12 },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#334155',
    paddingTop: 8,
  },
  itemTitle: { color: '#F8FAFC', fontSize: 14, fontWeight: '600' },
  removeText: { color: '#FCA5A5', fontSize: 12, fontWeight: '600' },
  linkText: { color: '#34D399', fontSize: 13, fontWeight: '600' },
  errorBanner: { backgroundColor: '#7F1D1D', borderRadius: 8, padding: 12 },
  errorTitle: { color: '#FECACA', fontSize: 16, fontWeight: '700' },
  errorText: { color: '#FECACA', fontSize: 13 },
  successBanner: { backgroundColor: '#064E3B', borderRadius: 8, padding: 12 },
  successText: { color: '#A7F3D0', fontSize: 13 },
  loadingText: { color: '#CBD5E1', fontSize: 14, textAlign: 'center', marginTop: 8 },
  cameraBox: { gap: 10 },
  cameraView: { height: 260, borderRadius: 10, overflow: 'hidden' },
});
