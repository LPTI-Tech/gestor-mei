import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView } from 'react-native';
import { useAuth } from '../contexts/AuthContext';

export const PerfilScreen: React.FC = () => {
  const { user, empresa, canSwitchEmpresa, navegarPara, logout } = useAuth();

  return (
    <View style={styles.container}>
      <View style={styles.topBar}>
        <TouchableOpacity style={styles.backButton} onPress={() => navegarPara('DASHBOARD')}>
          <Text style={styles.backButtonText}>← Voltar</Text>
        </TouchableOpacity>
        <Text style={styles.topBarTitle}>Perfil do Usuário</Text>
        <View style={{ width: 60 }} />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Card do Usuário */}
        <View style={styles.card}>
          <View style={styles.avatarCircle}>
            <Text style={styles.avatarText}>
              {user?.nome ? user.nome.charAt(0).toUpperCase() : 'U'}
            </Text>
          </View>
          <Text style={styles.userName}>{user?.nome || 'Usuário Gestor MEI'}</Text>
          <Text style={styles.userEmail}>{user?.email}</Text>

          <View style={styles.badgeRow}>
            <View style={styles.roleBadge}>
              <Text style={styles.roleBadgeText}>PERFIL: {user?.role}</Text>
            </View>
            <View style={styles.activeBadge}>
              <Text style={styles.activeBadgeText}>
                {user?.ativo ? 'CONTA ATIVA' : 'INATIVO'}
              </Text>
            </View>
          </View>

          <View style={styles.divider} />

          <View style={styles.fieldRow}>
            <Text style={styles.fieldLabel}>ID de Usuário:</Text>
            <Text style={styles.fieldValue}>#{user?.id}</Text>
          </View>

          <View style={styles.fieldRow}>
            <Text style={styles.fieldLabel}>Último Acesso:</Text>
            <Text style={styles.fieldValue}>
              {user?.ultimo_acesso ? user.ultimo_acesso.replace('T', ' ').slice(0, 19) : 'Hoje'}
            </Text>
          </View>
        </View>

        {/* Card da Empresa Vinculada */}
        <Text style={styles.sectionHeader}>EMPRESA VINCULADA</Text>
        <View style={styles.card}>
          <Text style={styles.empresaTitle}>
            {empresa?.nome_fantasia || empresa?.nome_empresarial || 'Empresa não selecionada'}
          </Text>
          <Text style={styles.empresaCnpj}>CNPJ: {empresa?.cnpj || 'N/A'}</Text>

          <View style={styles.divider} />

          {empresa?.nome_empresarial ? (
            <View style={styles.fieldRow}>
              <Text style={styles.fieldLabel}>Razão Social:</Text>
              <Text style={styles.fieldValue}>{empresa.nome_empresarial}</Text>
            </View>
          ) : null}

          {empresa?.telefone ? (
            <View style={styles.fieldRow}>
              <Text style={styles.fieldLabel}>Telefone:</Text>
              <Text style={styles.fieldValue}>{empresa.telefone}</Text>
            </View>
          ) : null}

          {empresa?.endereco ? (
            <View style={styles.fieldRow}>
              <Text style={styles.fieldLabel}>Endereço:</Text>
              <Text style={styles.fieldValue}>{empresa.endereco}</Text>
            </View>
          ) : null}

          <View style={styles.fieldRow}>
            <Text style={styles.fieldLabel}>Limite MEI Anual:</Text>
            <Text style={styles.fieldValue}>
              R$ {empresa?.limite_mei_anual?.toFixed(2).replace('.', ',') || '81.000,00'}
            </Text>
          </View>
        </View>

        {/* Troca de Empresa exclusiva para MASTER e CONSULTOR */}
        {canSwitchEmpresa && (
          <TouchableOpacity
            style={styles.switchCompanyButton}
            onPress={() => navegarPara('SELECAO_EMPRESA')}
            activeOpacity={0.8}
          >
            <Text style={styles.switchCompanyButtonText}>Trocar Empresa Ativa</Text>
          </TouchableOpacity>
        )}

        {/* Botão de Logout */}
        <TouchableOpacity style={styles.logoutButton} onPress={logout} activeOpacity={0.8}>
          <Text style={styles.logoutButtonText}>Sair da Conta (Logout)</Text>
        </TouchableOpacity>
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
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#334155',
  },
  backButton: {
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  backButtonText: {
    color: '#059669',
    fontSize: 14,
    fontWeight: '700',
  },
  topBarTitle: {
    color: '#F8FAFC',
    fontSize: 16,
    fontWeight: '800',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  card: {
    backgroundColor: '#1E293B',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: '#334155',
    marginBottom: 20,
  },
  avatarCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#059669',
    justifyContent: 'center',
    alignItems: 'center',
    alignSelf: 'center',
    marginBottom: 12,
  },
  avatarText: {
    color: '#FFFFFF',
    fontSize: 24,
    fontWeight: '800',
  },
  userName: {
    fontSize: 18,
    fontWeight: '800',
    color: '#F8FAFC',
    textAlign: 'center',
  },
  userEmail: {
    fontSize: 13,
    color: '#94A3B8',
    textAlign: 'center',
    marginTop: 2,
    marginBottom: 12,
  },
  badgeRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 14,
  },
  roleBadge: {
    backgroundColor: '#0369A1',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
  },
  roleBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  activeBadge: {
    backgroundColor: '#065F46',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
  },
  activeBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  divider: {
    height: 1,
    backgroundColor: '#334155',
    marginVertical: 12,
  },
  fieldRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  fieldLabel: {
    fontSize: 12,
    color: '#94A3B8',
  },
  fieldValue: {
    fontSize: 12,
    fontWeight: '600',
    color: '#F1F5F9',
  },
  sectionHeader: {
    fontSize: 12,
    fontWeight: '700',
    color: '#64748B',
    letterSpacing: 1,
    marginBottom: 8,
  },
  empresaTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#F8FAFC',
  },
  empresaCnpj: {
    fontSize: 12,
    color: '#94A3B8',
    marginTop: 2,
  },
  switchCompanyButton: {
    backgroundColor: '#334155',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 8,
    marginBottom: 8,
  },
  switchCompanyButtonText: {
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '700',
  },
  logoutButton: {
    backgroundColor: '#7F1D1D',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 8,
  },
  logoutButtonText: {
    color: '#FEE2E2',
    fontSize: 14,
    fontWeight: '700',
  },
});
