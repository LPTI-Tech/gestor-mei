import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useAuth } from '../contexts/AuthContext';

export const TrocaSenhaScreen: React.FC = () => {
  const { trocarSenha, logout } = useAuth();
  const [senhaAtual, setSenhaAtual] = useState('');
  const [novaSenha, setNovaSenha] = useState('');
  const [confirmacao, setConfirmacao] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Validação em tempo real dos critérios de senha (Sprint SEC-01)
  const hasMinLength = novaSenha.length >= 8;
  const hasUpperCase = /[A-Z]/.test(novaSenha);
  const hasLowerCase = /[a-z]/.test(novaSenha);
  const hasNumber = /[0-9]/.test(novaSenha);
  const isDifferent = novaSenha.length > 0 && novaSenha !== senhaAtual;
  const isMatching = novaSenha.length > 0 && novaSenha === confirmacao;

  const isFormValid =
    hasMinLength &&
    hasUpperCase &&
    hasLowerCase &&
    hasNumber &&
    isDifferent &&
    isMatching &&
    senhaAtual.length > 0;

  const handleSubmit = async () => {
    if (!isFormValid) {
      setErrorMessage('Por favor, atenda a todos os requisitos de segurança da senha.');
      return;
    }

    setLoading(true);
    setErrorMessage(null);

    try {
      await trocarSenha({
        senha_atual: senhaAtual,
        nova_senha: novaSenha,
        confirmacao_nova_senha: confirmacao,
      });
    } catch (err: any) {
      const detail = err.response?.data?.detail;
      setErrorMessage(
        typeof detail === 'string'
          ? detail
          : 'Falha ao atualizar a senha. Verifique os dados informados.'
      );
    } finally {
      setLoading(false);
    }
  };

  const renderRule = (label: string, met: boolean) => (
    <View style={styles.ruleItem}>
      <Text style={[styles.ruleIndicator, met ? styles.ruleSuccess : styles.rulePending]}>
        {met ? '✓' : '○'}
      </Text>
      <Text style={[styles.ruleText, met && styles.ruleTextSuccess]}>{label}</Text>
    </View>
  );

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.container}
    >
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>SEC-01</Text>
          </View>
          <Text style={styles.title}>Primeiro Acesso — Troca de Senha</Text>
          <Text style={styles.subtitle}>
            Por segurança, é obrigatório definir sua senha pessoal definitiva antes de acessar a plataforma.
          </Text>
        </View>

        <View style={styles.formCard}>
          {errorMessage && (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>{errorMessage}</Text>
            </View>
          )}

          <View style={styles.inputGroup}>
            <Text style={styles.label}>Senha Atual (Provisória)</Text>
            <TextInput
              style={styles.input}
              placeholder="Digite a senha recebida"
              placeholderTextColor="#64748B"
              secureTextEntry
              value={senhaAtual}
              onChangeText={setSenhaAtual}
              editable={!loading}
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>Nova Senha Definitiva</Text>
            <TextInput
              style={styles.input}
              placeholder="Mínimo 8 caracteres (A-Z, a-z, 0-9)"
              placeholderTextColor="#64748B"
              secureTextEntry
              value={novaSenha}
              onChangeText={setNovaSenha}
              editable={!loading}
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>Confirmação da Nova Senha</Text>
            <TextInput
              style={styles.input}
              placeholder="Repita a nova senha"
              placeholderTextColor="#64748B"
              secureTextEntry
              value={confirmacao}
              onChangeText={setConfirmacao}
              editable={!loading}
            />
          </View>

          <View style={styles.rulesCard}>
            <Text style={styles.rulesTitle}>Critérios de Segurança:</Text>
            {renderRule('Mínimo de 8 caracteres', hasMinLength)}
            {renderRule('Pelo menos uma letra maiúscula', hasUpperCase)}
            {renderRule('Pelo menos uma letra minúscula', hasLowerCase)}
            {renderRule('Pelo menos um número', hasNumber)}
            {renderRule('Diferente da senha atual', isDifferent)}
            {renderRule('Confirmação idêntica', isMatching)}
          </View>

          <TouchableOpacity
            style={[styles.submitButton, (!isFormValid || loading) && styles.submitButtonDisabled]}
            onPress={handleSubmit}
            disabled={!isFormValid || loading}
            activeOpacity={0.8}
          >
            {loading ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.submitButtonText}>Salvar Nova Senha e Acessar</Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity style={styles.logoutButton} onPress={logout} disabled={loading}>
            <Text style={styles.logoutButtonText}>Voltar ao Login (Cancelar)</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F172A',
  },
  scrollContent: {
    flexGrow: 1,
    padding: 20,
    justifyContent: 'center',
  },
  header: {
    alignItems: 'center',
    marginBottom: 20,
  },
  badge: {
    backgroundColor: '#D97706',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 8,
    marginBottom: 10,
  },
  badgeText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 12,
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    color: '#F8FAFC',
    textAlign: 'center',
    marginBottom: 6,
  },
  subtitle: {
    fontSize: 13,
    color: '#94A3B8',
    textAlign: 'center',
    lineHeight: 18,
  },
  formCard: {
    backgroundColor: '#1E293B',
    borderRadius: 18,
    padding: 20,
    borderWidth: 1,
    borderColor: '#334155',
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
  inputGroup: {
    marginBottom: 14,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: '#CBD5E1',
    marginBottom: 6,
  },
  input: {
    backgroundColor: '#0F172A',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    color: '#F8FAFC',
  },
  rulesCard: {
    backgroundColor: '#0F172A',
    borderRadius: 12,
    padding: 14,
    marginVertical: 12,
    borderWidth: 1,
    borderColor: '#334155',
  },
  rulesTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#94A3B8',
    marginBottom: 8,
    textTransform: 'uppercase',
  },
  ruleItem: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  ruleIndicator: {
    width: 16,
    fontSize: 13,
    fontWeight: '700',
    marginRight: 6,
  },
  ruleSuccess: {
    color: '#10B981',
  },
  rulePending: {
    color: '#64748B',
  },
  ruleText: {
    fontSize: 12,
    color: '#64748B',
  },
  ruleTextSuccess: {
    color: '#E2E8F0',
    fontWeight: '500',
  },
  submitButton: {
    backgroundColor: '#059669',
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 8,
  },
  submitButtonDisabled: {
    opacity: 0.5,
  },
  submitButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  logoutButton: {
    marginTop: 14,
    alignItems: 'center',
    paddingVertical: 8,
  },
  logoutButtonText: {
    color: '#94A3B8',
    fontSize: 13,
    fontWeight: '600',
  },
});
