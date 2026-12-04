import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  FlatList,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { useAuth } from '../contexts/AuthContext';
import { empresaService } from '../services/empresaService';
import { extractApiErrorMessage } from '../services/api';
import { ItemEmpresaSelecao, mapClienteConsultorToItem } from '../services/navigationPolicy';

export const SelecaoEmpresaScreen: React.FC = () => {
  const {
    user,
    empresa,
    activeEmpresaId,
    securityNotice,
    clearSecurityNotice,
    selecionarEmpresa,
    navegarPara,
    logout,
  } = useAuth();
  const [empresas, setEmpresas] = useState<ItemEmpresaSelecao[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    carregarEmpresas();
  }, [user]);

  const carregarEmpresas = async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      if (user?.role === 'CONSULTOR') {
        const list = await empresaService.getClientesConsultor();
        setEmpresas(list.map(mapClienteConsultorToItem));
      } else if (user?.role === 'MASTER') {
        const list = await empresaService.getTodasEmpresasMaster();
        setEmpresas(
          list.map((e) => ({
            id: e.id,
            nome: e.nome_fantasia || e.nome_empresarial,
            cnpj: e.cnpj,
            subtitulo: e.email,
          }))
        );
      } else {
        setEmpresas([]);
      }
    } catch (err: any) {
      setErrorMessage(
        extractApiErrorMessage(err, 'Não foi possível carregar a lista de empresas.')
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSelect = async (empresaId: number) => {
    setErrorMessage(null);
    clearSecurityNotice();
    try {
      await selecionarEmpresa(empresaId);
    } catch (err: any) {
      setErrorMessage(extractApiErrorMessage(err, 'Falha ao definir empresa de contexto.'));
    }
  };

  const renderItem = ({ item }: { item: ItemEmpresaSelecao }) => {
    const isSelected = activeEmpresaId === item.id;
    return (
      <TouchableOpacity
        style={[styles.empresaCard, isSelected && styles.empresaCardSelected]}
        onPress={() => handleSelect(item.id)}
        activeOpacity={0.8}
      >
        <View style={styles.cardInfo}>
          <Text style={styles.empresaNome}>{item.nome}</Text>
          {item.cnpj ? <Text style={styles.empresaCnpj}>CNPJ: {item.cnpj}</Text> : null}
          {item.subtitulo ? <Text style={styles.empresaSub}>{item.subtitulo}</Text> : null}
        </View>
        <View style={[styles.selectBadge, isSelected && styles.selectBadgeActive]}>
          <Text style={[styles.selectBadgeText, isSelected && styles.selectBadgeTextActive]}>
            {isSelected ? 'Ativa' : 'Selecionar'}
          </Text>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Seleção de Empresa</Text>
        <Text style={styles.subtitle}>
          Selecione a empresa que deseja operar no momento (Header X-Empresa-ID)
        </Text>
      </View>

      {(errorMessage || securityNotice) && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{errorMessage || securityNotice}</Text>
        </View>
      )}

      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#059669" />
          <Text style={styles.loadingText}>Buscando empresas autorizadas...</Text>
        </View>
      ) : empresas.length === 0 ? (
        <View style={styles.centerContainer}>
          <Text style={styles.emptyText}>Nenhuma empresa vinculada localizada.</Text>
        </View>
      ) : (
        <FlatList
          data={empresas}
          keyExtractor={(item) => String(item.id)}
          renderItem={renderItem}
          contentContainerStyle={styles.listContent}
        />
      )}

      {activeEmpresaId && empresa ? (
        <TouchableOpacity
          style={styles.logoutButton}
          onPress={() => navegarPara('DASHBOARD')}
        >
          <Text style={[styles.logoutButtonText, { color: '#38BDF8' }]}>
            Voltar ao Dashboard
          </Text>
        </TouchableOpacity>
      ) : null}

      <TouchableOpacity style={styles.logoutButton} onPress={logout}>
        <Text style={styles.logoutButtonText}>Desconectar da Conta</Text>
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F172A',
    padding: 16,
    paddingTop: 44,
  },
  header: {
    marginBottom: 20,
    alignItems: 'center',
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    color: '#F8FAFC',
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 13,
    color: '#94A3B8',
    textAlign: 'center',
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
  centerContainer: {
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
  emptyText: {
    fontSize: 14,
    color: '#64748B',
  },
  listContent: {
    paddingBottom: 16,
  },
  empresaCard: {
    backgroundColor: '#1E293B',
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: '#334155',
  },
  empresaCardSelected: {
    borderColor: '#059669',
    backgroundColor: '#0F291E',
  },
  cardInfo: {
    flex: 1,
    marginRight: 12,
  },
  empresaNome: {
    fontSize: 15,
    fontWeight: '700',
    color: '#F1F5F9',
    marginBottom: 2,
  },
  empresaCnpj: {
    fontSize: 12,
    color: '#94A3B8',
  },
  empresaSub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  selectBadge: {
    backgroundColor: '#334155',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  selectBadgeActive: {
    backgroundColor: '#059669',
  },
  selectBadgeText: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '600',
  },
  selectBadgeTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  logoutButton: {
    marginTop: 8,
    paddingVertical: 12,
    alignItems: 'center',
  },
  logoutButtonText: {
    color: '#EF4444',
    fontSize: 13,
    fontWeight: '600',
  },
});
