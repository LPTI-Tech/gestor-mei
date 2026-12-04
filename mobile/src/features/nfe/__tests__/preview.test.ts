/// <reference types="node" />
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type * as XmlValidationModule from '../preview/xmlValidation';
import type * as EndpointsModule from '../contracts/endpoints';
import type * as LimitsModule from '../contracts/limits';
import type * as HttpPolicyModule from '../../../services/httpPolicy';
import type * as NavigationPolicyModule from '../../../services/navigationPolicy';
import type { NfePreview } from '../types/nfe-preview';
import type { User } from '../../../types';

let xmlValidation: typeof XmlValidationModule;
let endpoints: typeof EndpointsModule;
let limits: typeof LimitsModule;
let httpPolicy: typeof HttpPolicyModule;
let navigationPolicy: typeof NavigationPolicyModule;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const featureRoot = path.resolve(__dirname, '..');

function makeSamplePreview(overrides: Partial<NfePreview> = {}): NfePreview {
  return {
    chave_acesso: '35261112345678000190550010000001231000001234',
    numero_nota: '123',
    serie: '1',
    data_emissao: '2026-11-27T10:00:00-03:00',
    valor_total: 250.5,
    fornecedor: {
      cnpj: '12345678000190',
      nome: 'Distribuidora Exemplo Ltda',
      nome_fantasia: 'Distribuidora Exemplo',
      uf: 'SP',
      ie: '123456789012',
    },
    destinatario_cnpj: '98765432000100',
    destinatario_valido: true,
    ja_importada: false,
    data_importacao_previa: null,
    total_itens: 1,
    itens_vinculados: 1,
    itens_pendentes: 0,
    itens: [
      {
        numero_item: 1,
        codigo_fornecedor: 'FORN-001',
        descricao_fornecedor: 'Caixa de Café 500g',
        ean: '7891000100103',
        ncm: '09012100',
        cfop: '5102',
        unidade_comercial: 'CX',
        quantidade_comercial: 10,
        valor_unitario: 25.05,
        valor_total: 250.5,
        produto_id_vinculado: 45,
        produto_nome_vinculado: 'Café Torrado 500g',
        fator_conversao: 1.0,
        status_vinculo: 'VINCULADO',
        quantidade_estoque_entrada: 10,
        custo_unitario_calculado: 25.05,
      },
    ],
    ...overrides,
  };
}

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 10,
    nome: 'Usuário Teste',
    email: 'teste@gestormei.com.br',
    role: 'OWNER',
    ativo: true,
    empresa_id: 1,
    created_at: '2026-11-27T00:00:00Z',
    must_change_password: false,
    ...overrides,
  };
}

describe('MOBILE-NFE-06-A: Seleção, Validação Local, Upload Multipart e Preview XML', () => {
  before(async () => {
    xmlValidation = (await import(
      new URL('../preview/xmlValidation.ts', import.meta.url).href
    )) as typeof XmlValidationModule;
    endpoints = (await import(
      new URL('../contracts/endpoints.ts', import.meta.url).href
    )) as typeof EndpointsModule;
    limits = (await import(
      new URL('../contracts/limits.ts', import.meta.url).href
    )) as typeof LimitsModule;
    httpPolicy = (await import(
      new URL('../../../services/httpPolicy.ts', import.meta.url).href
    )) as typeof HttpPolicyModule;
    navigationPolicy = (await import(
      new URL('../../../services/navigationPolicy.ts', import.meta.url).href
    )) as typeof NavigationPolicyModule;
  });

  it('1. Seleção de arquivo .xml válido (incluindo maiúsculo) é aceita localmente', () => {
    const lower = xmlValidation.validateSelectedXmlFile(
      { name: 'nota_fiscal.xml', uri: 'content://docs/1', size: 1024, mimeType: 'application/xml' },
      { maxSizeBytes: limits.NFE_MAX_XML_SIZE_BYTES, allowedExtensions: limits.NFE_ALLOWED_XML_EXTENSIONS }
    );
    assert.equal(lower.valid, true);
    if (lower.valid) {
      assert.equal(lower.sizeValidatedLocally, true);
      assert.equal(lower.file.name, 'nota_fiscal.xml');
      assert.equal(lower.file.size, 1024);
    }

    const upper = xmlValidation.validateSelectedXmlFile(
      { name: 'NFE_3526.XML', uri: 'file:///tmp/NFE_3526.XML', size: 2048 },
      { maxSizeBytes: limits.NFE_MAX_XML_SIZE_BYTES }
    );
    assert.equal(upper.valid, true);
  });

  it('2. Arquivo com extensão diferente de .xml é rejeitado localmente mesmo com MIME XML', () => {
    for (const invalidName of ['documento.pdf', 'planilha.txt', 'foto.jpg', 'arquivo_sem_extensao', 'nota.xml.exe', '.xml']) {
      const res = xmlValidation.validateSelectedXmlFile({
        name: invalidName,
        uri: 'content://docs/invalid',
        size: 512,
        mimeType: 'application/xml',
      });
      assert.equal(res.valid, false, `Esperava rejeição para ${invalidName}`);
      if (!res.valid) {
        assert.equal(res.code, 'INVALID_EXTENSION');
      }
    }
  });

  it('3. Arquivo maior que 5 MB (5.242.881 bytes) é rejeitado localmente sem disparo de envio', () => {
    const tooLarge = xmlValidation.validateSelectedXmlFile(
      {
        name: 'grande.xml',
        uri: 'content://docs/large',
        size: limits.NFE_MAX_XML_SIZE_BYTES + 1,
      },
      { maxSizeBytes: limits.NFE_MAX_XML_SIZE_BYTES }
    );
    assert.equal(tooLarge.valid, false);
    if (!tooLarge.valid) {
      assert.equal(tooLarge.code, 'FILE_TOO_LARGE');
      assert.match(tooLarge.message, /5 MB/);
    }
  });

  it('4. Arquivo exatamente igual a 5 MB (5.242.880 bytes) é aceito localmente', () => {
    const exactLimit = xmlValidation.validateSelectedXmlFile(
      {
        name: 'limite.xml',
        uri: 'content://docs/exact',
        size: limits.NFE_MAX_XML_SIZE_BYTES,
      },
      { maxSizeBytes: limits.NFE_MAX_XML_SIZE_BYTES }
    );
    assert.equal(exactLimit.valid, true);
    if (exactLimit.valid) {
      assert.equal(exactLimit.sizeValidatedLocally, true);
      assert.equal(exactLimit.file.size, 5 * 1024 * 1024);
    }
  });

  it('5. size ausente (undefined/null) não bloqueia, não inventa tamanho e não trata como 0', () => {
    const withoutSize = xmlValidation.validateSelectedXmlFile({
      name: 'android_content.xml',
      uri: 'content://com.android.providers.downloads/document/99',
      size: undefined,
    });
    assert.equal(withoutSize.valid, true);
    if (withoutSize.valid) {
      assert.equal(withoutSize.sizeValidatedLocally, false);
      assert.equal(withoutSize.file.size, undefined);
      assert.notEqual(withoutSize.file.size, 0);
    }

    assert.equal(xmlValidation.formatFileSize(undefined), 'Tamanho não informado pelo dispositivo');
    assert.equal(xmlValidation.formatFileSize(null), 'Tamanho não informado pelo dispositivo');
  });

  it('6. Cancelamento no seletor não gera erro e não altera o estado atual', () => {
    const initial = xmlValidation.createInitialPreviewState();
    const afterCancelIdle = xmlValidation.applyPickerCancelState(initial);
    assert.equal(afterCancelIdle, initial);
    assert.equal(afterCancelIdle.status, 'idle');
    assert.equal(afterCancelIdle.errorMessage, null);

    const withSelected = xmlValidation.applySelectedFileValidation(initial, {
      valid: true,
      sizeValidatedLocally: true,
      file: { name: 'anterior.xml', uri: 'file:///anterior.xml', size: 300 },
    });
    const afterCancelSelected = xmlValidation.applyPickerCancelState(withSelected);
    assert.equal(afterCancelSelected, withSelected);
    assert.equal(afterCancelSelected.selectedFile?.name, 'anterior.xml');
    assert.equal(afterCancelSelected.errorMessage, null);
  });

  it('7. FormData é montado corretamente com campo file (nunca xml_text) para Native e Web', () => {
    const nativeEntries: Array<[string, unknown]> = [];
    const fakeNativeFormData = {
      append(name: string, value: unknown) {
        nativeEntries.push([name, value]);
      },
    };

    xmlValidation.buildPreviewFormData(
      {
        name: 'nota.xml',
        uri: 'content://docs/nota.xml',
        mimeType: '',
      },
      {
        fieldName: endpoints.NFE_PREVIEW_FORM_FIELDS.FILE,
        platform: 'android',
        fallbackMimeType: limits.NFE_XML_MEDIA_TYPE,
        createFormData: () => fakeNativeFormData,
      }
    );

    assert.equal(nativeEntries.length, 1);
    assert.equal(nativeEntries[0][0], 'file');
    assert.deepEqual(nativeEntries[0][1], {
      uri: 'content://docs/nota.xml',
      name: 'nota.xml',
      type: 'application/xml',
    });

    const webEntries: Array<[string, unknown]> = [];
    const fakeWebBlob = { name: 'web_nota.xml', size: 420 };
    xmlValidation.buildPreviewFormData(
      {
        name: 'web_nota.xml',
        uri: 'blob:https://app.local/123',
        file: fakeWebBlob,
      },
      {
        fieldName: endpoints.NFE_PREVIEW_FORM_FIELDS.FILE,
        platform: 'web',
        createFormData: () => ({
          append(name: string, value: unknown) {
            webEntries.push([name, value]);
          },
        }),
      }
    );

    assert.equal(webEntries.length, 1);
    assert.equal(webEntries[0][0], 'file');
    assert.equal(webEntries[0][1], fakeWebBlob);

    assert.throws(
      () =>
        xmlValidation.buildPreviewFormData(
          { name: 'sem_file.xml', uri: 'blob:empty' },
          { platform: 'web' }
        ),
      /navegador/
    );
  });

  it('8. Cliente HTTP preserva Authorization, envia X-Empresa-ID apenas para multiempresa e não força Content-Type application/json em FormData', () => {
    const formData = xmlValidation.buildPreviewFormData(
      { name: 'nota.xml', uri: 'file:///nota.xml', mimeType: limits.NFE_XML_MEDIA_TYPE },
      { fieldName: endpoints.NFE_PREVIEW_FORM_FIELDS.FILE, platform: 'ios' }
    );

    assert.equal(httpPolicy.isFormDataPayload(formData), true);

    const consultorHeaders = httpPolicy.applyRequestHeaders(
      {
        method: 'POST',
        url: endpoints.NFE_ENDPOINTS.PREVIEW_XML,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        } as Record<string, string | undefined>,
        data: formData,
      },
      { token: 'jwt-consultor', userRole: 'CONSULTOR', activeEmpresaId: 88 }
    );

    assert.equal(consultorHeaders.headers['Content-Type'], undefined);
    assert.equal(consultorHeaders.headers['Authorization'], 'Bearer jwt-consultor');
    assert.equal(consultorHeaders.headers['X-Empresa-ID'], '88');

    const ownerHeaders = httpPolicy.applyRequestHeaders(
      {
        method: 'POST',
        url: endpoints.NFE_ENDPOINTS.PREVIEW_XML,
        headers: { 'Content-Type': 'application/json', 'X-Empresa-ID': '999' } as Record<string, string | undefined>,
        data: formData,
      },
      { token: 'jwt-owner', userRole: 'OWNER', activeEmpresaId: 1 }
    );
    assert.equal(ownerHeaders.headers['Content-Type'], undefined);
    assert.equal(ownerHeaders.headers['Authorization'], 'Bearer jwt-owner');
    assert.equal(ownerHeaders.headers['X-Empresa-ID'], undefined);
  });

  it('9. Implementação chama exclusivamente POST /api/nfe/preview-xml, sem endpoints de importação/vínculo/histórico e sem persistência em disco', () => {
    const previewApiSource = fs.readFileSync(
      path.join(featureRoot, 'preview', 'previewApi.ts'),
      'utf8'
    );
    const screenSource = fs.readFileSync(
      path.join(featureRoot, 'screens', 'NfePreviewScreen.tsx'),
      'utf8'
    );

    assert.match(previewApiSource, /NFE_ENDPOINTS\.PREVIEW_XML/);
    assert.match(previewApiSource, /NFE_PREVIEW_FORM_FIELDS\.FILE/);
    assert.doesNotMatch(previewApiSource, /IMPORTAR|HISTORICO|VINCULOS|DOWNLOAD_XML|XML_TEXT|axios\.create|AsyncStorage|SecureStore/);
    assert.doesNotMatch(screenSource, /IMPORTAR|HISTORICO|VINCULOS|DOWNLOAD_XML|AsyncStorage|SecureStore|axios\.create/);
  });

  it('10. Estado loading bloqueia envios duplicados concorrentes', async () => {
    let state = xmlValidation.applySelectedFileValidation(
      xmlValidation.createInitialPreviewState(),
      {
        valid: true,
        sizeValidatedLocally: true,
        file: { name: 'a.xml', uri: 'file:///a.xml', size: 100 },
      }
    );

    const firstStart = xmlValidation.startPreviewRequestState(state);
    assert.equal(firstStart.allowed, true);
    state = firstStart.nextState;
    assert.equal(state.status, 'loading');

    const secondStart = xmlValidation.startPreviewRequestState(state);
    assert.equal(secondStart.allowed, false);

    let callCount = 0;
    let releaseUpload: ((value: NfePreview) => void) | undefined;
    const coordinator = xmlValidation.createPreviewUploadCoordinator(async () => {
      callCount += 1;
      return await new Promise<NfePreview>((resolve) => {
        releaseUpload = resolve;
      });
    });

    const p1 = coordinator.run({ name: 'a.xml', uri: 'file:///a.xml', size: 100 });
    const p2 = coordinator.run({ name: 'a.xml', uri: 'file:///a.xml', size: 100 });

    assert.equal(callCount, 1);
    const secondOutcome = await p2;
    assert.deepEqual(secondOutcome, { ignored: true, reason: 'IN_FLIGHT' });

    releaseUpload?.(makeSamplePreview());
    const firstOutcome = await p1;
    assert.equal(firstOutcome.ignored, false);
    assert.equal(callCount, 1);
  });

  it('11. Seleção de novo arquivo descarta preview anterior, erro anterior e resposta tardia em memória', async () => {
    const initial = xmlValidation.createInitialPreviewState();
    const withSuccess = xmlValidation.applyPreviewSuccessState(
      {
        ...initial,
        status: 'selected',
        selectedFile: { name: 'nota1.xml', uri: 'file:///nota1.xml', size: 200 },
      },
      makeSamplePreview({ numero_nota: '111' })
    );
    assert.equal(withSuccess.preview?.numero_nota, '111');

    const afterNewSelection = xmlValidation.applySelectedFileValidation(withSuccess, {
      valid: true,
      sizeValidatedLocally: true,
      file: { name: 'nota2.xml', uri: 'file:///nota2.xml', size: 300 },
    });
    assert.equal(afterNewSelection.status, 'selected');
    assert.equal(afterNewSelection.preview, null);
    assert.equal(afterNewSelection.errorMessage, null);
    assert.equal(afterNewSelection.selectedFile?.name, 'nota2.xml');

    const withError = xmlValidation.applyPreviewErrorState(afterNewSelection, 'Falha anterior');
    assert.equal(withError.errorMessage, 'Falha anterior');

    const afterValidAgain = xmlValidation.applySelectedFileValidation(withError, {
      valid: true,
      sizeValidatedLocally: false,
      file: { name: 'nota3.xml', uri: 'content://nota3.xml' },
    });
    assert.equal(afterValidAgain.errorMessage, null);
    assert.equal(afterValidAgain.preview, null);

    let finishOldRequest: ((value: NfePreview) => void) | undefined;
    const coordinator = xmlValidation.createPreviewUploadCoordinator(async () => {
      return await new Promise<NfePreview>((resolve) => {
        finishOldRequest = resolve;
      });
    });

    const stalePromise = coordinator.run({ name: 'velha.xml', uri: 'file:///velha.xml' });
    coordinator.invalidate();
    finishOldRequest?.(makeSamplePreview({ numero_nota: '999' }));
    const staleOutcome = await stalePromise;
    assert.deepEqual(staleOutcome, { ignored: true, reason: 'STALE_REQUEST' });
  });

  it('12. Preview bem-sucedido com ja_importada = false exibe o aviso permanente obrigatório', () => {
    const notice = xmlValidation.getPreviewNoticeViewModel(
      makeSamplePreview({ ja_importada: false, data_importacao_previa: null })
    );
    assert.equal(
      notice.permanentNotice,
      'Esta NF-e está em modo de visualização. Ela ainda não foi importada para o Gestor MEI por esta operação.'
    );
    assert.equal(notice.showAlreadyImportedWarning, false);
  });

  it('13. Preview bem-sucedido com ja_importada = true mantém o aviso permanente visível e exibe o alerta de importação prévia', () => {
    const notice = xmlValidation.getPreviewNoticeViewModel(
      makeSamplePreview({
        ja_importada: true,
        data_importacao_previa: '2026-11-20T14:30:00',
        destinatario_valido: false,
      })
    );
    assert.equal(
      notice.permanentNotice,
      'Esta NF-e está em modo de visualização. Ela ainda não foi importada para o Gestor MEI por esta operação.'
    );
    assert.equal(notice.showAlreadyImportedWarning, true);
    assert.equal(notice.priorImportDate, '2026-11-20T14:30:00');
    assert.equal(notice.recipientWarning, true);
  });

  it('14. Campos opcionais/nulos do payload e status_vinculo desconhecido não quebram exibição', () => {
    const nullablePreview = makeSamplePreview({
      destinatario_cnpj: null,
      data_importacao_previa: null,
      fornecedor: {
        cnpj: '12345678000190',
        nome: 'Fornecedor Sem Opcionais',
        nome_fantasia: null,
        uf: null,
        ie: null,
      },
      itens: [
        {
          numero_item: 1,
          codigo_fornecedor: '001',
          descricao_fornecedor: 'Produto Avulso',
          ean: null,
          ncm: null,
          cfop: null,
          unidade_comercial: 'UN',
          quantidade_comercial: 2,
          valor_unitario: 10,
          valor_total: 20,
          produto_id_vinculado: null,
          produto_nome_vinculado: null,
          fator_conversao: 1,
          status_vinculo: 'SUGESTAO',
          quantidade_estoque_entrada: 2,
          custo_unitario_calculado: 10,
        },
      ],
    });

    const notice = xmlValidation.getPreviewNoticeViewModel(nullablePreview);
    assert.equal(notice.priorImportDate, null);
    assert.equal(xmlValidation.getStatusVinculoLabel('VINCULADO'), 'Vinculado');
    assert.equal(xmlValidation.getStatusVinculoLabel('SUGESTAO'), 'Sugestão');
    assert.equal(xmlValidation.getStatusVinculoLabel('PENDENTE'), 'Pendente');
    assert.equal(xmlValidation.getStatusVinculoLabel('NOVO_STATUS_BACKEND'), 'NOVO_STATUS_BACKEND');
    assert.equal(xmlValidation.getStatusVinculoLabel(undefined), 'Não informado');
  });

  it('15. Erro HTTP 400 (XML inválido/malformado/XXE) exibe detail do servidor sem retry', () => {
    const msg = xmlValidation.formatPreviewApiError({
      response: {
        status: 400,
        data: { detail: 'XML inválido: declaração DOCTYPE/ENTITY não permitida.' },
      },
    });
    assert.equal(msg, 'XML inválido: declaração DOCTYPE/ENTITY não permitida.');
  });

  it('16. Erro HTTP 413 (limite de tamanho no backend) retorna mensagem clara', () => {
    const msgFromBackend = xmlValidation.formatPreviewApiError({
      response: {
        status: 413,
        data: { detail: 'Arquivo XML excede o tamanho máximo permitido (5 MB).' },
      },
    });
    assert.equal(msgFromBackend, 'Arquivo XML excede o tamanho máximo permitido (5 MB).');

    const msgFallback = xmlValidation.formatPreviewApiError({
      response: { status: 413, data: {} },
    });
    assert.match(msgFallback, /5 MB/);
  });

  it('17. Erro HTTP 422 trata detail array do FastAPI e detail string com segurança', () => {
    const arrayMsg = xmlValidation.formatPreviewApiError({
      response: {
        status: 422,
        data: {
          detail: [
            { loc: ['body', 'file'], msg: 'Field required', type: 'missing' },
            { loc: ['body', 'extra'], msg: 'Invalid part', type: 'value_error' },
          ],
        },
      },
    });
    assert.equal(arrayMsg, 'Field required; Invalid part');

    const stringMsg = xmlValidation.formatPreviewApiError({
      response: {
        status: 422,
        data: { detail: 'Envie um arquivo XML ou texto XML.' },
      },
    });
    assert.equal(stringMsg, 'Envie um arquivo XML ou texto XML.');
  });

  it('18. Erros HTTP 401 e 403 são tratados adequadamente', () => {
    const err401 = xmlValidation.formatPreviewApiError({
      response: { status: 401, data: { detail: 'Token inválido ou expirado.' } },
    });
    assert.equal(err401, 'Token inválido ou expirado.');

    const err403Op = xmlValidation.formatPreviewApiError({
      response: { status: 403, data: { detail: httpPolicy.FORBIDDEN_DETAIL_OPERATOR } },
    });
    assert.equal(err403Op, 'Acesso não autorizado para o perfil OPERADOR.');

    const err403Pwd = xmlValidation.formatPreviewApiError({
      response: { status: 403, data: { detail: httpPolicy.FORBIDDEN_DETAIL_PASSWORD_CHANGE } },
    });
    assert.equal(err403Pwd, 'PASSWORD_CHANGE_REQUIRED');
  });

  it('19. Erro HTTP 429 lê Retry-After ou aplica fallback de 60s sem retry automático', () => {
    const withRetryAfter = xmlValidation.formatPreviewApiError({
      response: {
        status: 429,
        headers: { 'Retry-After': '45' },
        data: { error: 'rate_limit_exceeded' },
      },
    });
    assert.match(withRetryAfter, /45 segundos/);

    const withFallback = xmlValidation.formatPreviewApiError({
      response: {
        status: 429,
        headers: {},
        data: { error: 'rate_limit_exceeded' },
      },
    });
    assert.match(withFallback, /60 segundos/);
  });

  it('20. Erros de rede/timeout/URI e bloqueio de navegação fiscal para OPERATOR/OPERADOR', () => {
    const timeoutMsg = xmlValidation.formatPreviewApiError({ code: 'ECONNABORTED', message: 'timeout of 15000ms exceeded' });
    assert.match(timeoutMsg, /Tempo limite esgotado/);

    const networkMsg = xmlValidation.formatPreviewApiError({ isAxiosError: true, request: {} });
    assert.match(networkMsg, /Erro de conexão com o servidor/);

    const uriMsg = xmlValidation.formatPreviewApiError(new Error('URI do arquivo XML indisponível para envio.'));
    assert.equal(uriMsg, 'URI do arquivo XML indisponível para envio.');

    // Política de navegação para NFE_PREVIEW
    assert.equal(navigationPolicy.FISCAL_SCREENS.has('NFE_PREVIEW'), true);
    assert.equal(navigationPolicy.isScreenAllowedForRole('NFE_PREVIEW', 'OPERATOR'), false);
    assert.equal(navigationPolicy.isScreenAllowedForRole('NFE_PREVIEW', 'OPERADOR'), false);
    assert.equal(navigationPolicy.isScreenAllowedForRole('NFE_PREVIEW', 'OWNER'), true);
    assert.equal(navigationPolicy.isScreenAllowedForRole('NFE_PREVIEW', 'ADMIN'), true);
    assert.equal(navigationPolicy.isScreenAllowedForRole('NFE_PREVIEW', 'MASTER'), true);
    assert.equal(navigationPolicy.isScreenAllowedForRole('NFE_PREVIEW', 'CONSULTOR'), true);

    assert.equal(
      navigationPolicy.resolveGuardScreen('NFE_PREVIEW', makeUser({ role: 'OPERATOR' }), 1),
      'DASHBOARD'
    );
    assert.equal(
      navigationPolicy.resolveGuardScreen('NFE_PREVIEW', makeUser({ role: 'MASTER', empresa_id: null }), null),
      'SELECAO_EMPRESA'
    );
    assert.equal(
      navigationPolicy.resolveGuardScreen('NFE_PREVIEW', makeUser({ role: 'CONSULTOR', empresa_id: null }), 12),
      'NFE_PREVIEW'
    );
  });
});
