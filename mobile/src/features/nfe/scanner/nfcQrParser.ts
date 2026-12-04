import type {
  NfceQrParseError,
  NfceQrParseResult,
  NfceQrParseSuccess,
  ParsedNfcKey,
  QrEmissionMode,
  QrVersion,
} from './types';

export const MODELO_55_ERROR_MESSAGE =
  'Este documento pertence a uma NF-e (modelo 55). Utilize o fluxo tradicional de importação XML.' as const;

/**
 * Tabela oficial de códigos IBGE das 27 Unidades Federativas do Brasil.
 * Utilizada na validação dos dois primeiros dígitos da Chave de Acesso.
 */
export const SEFAZ_UF_IBGE_MAP: Readonly<Record<string, string>> = Object.freeze({
  '11': 'RO',
  '12': 'AC',
  '13': 'AM',
  '14': 'RR',
  '15': 'PA',
  '16': 'AP',
  '17': 'TO',
  '21': 'MA',
  '22': 'PI',
  '23': 'CE',
  '24': 'RN',
  '25': 'PB',
  '26': 'PE',
  '27': 'AL',
  '28': 'SE',
  '29': 'BA',
  '31': 'MG',
  '32': 'ES',
  '33': 'RJ',
  '35': 'SP',
  '41': 'PR',
  '42': 'SC',
  '43': 'RS',
  '50': 'MS',
  '51': 'MT',
  '52': 'GO',
  '53': 'DF',
});

/**
 * Calcula o Dígito Verificador (DV) oficial de 44 dígitos da NF-e / NFC-e
 * utilizando o algoritmo oficial Módulo 11 da SEFAZ:
 * - Pesos de 2 a 9 da direita para a esquerda sobre os 43 primeiros dígitos.
 * - Resto = Soma % 11.
 * - Se Resto == 0 ou Resto == 1: DV = 0.
 * - Caso contrário: DV = 11 - Resto.
 */
export function calculateSefazModulo11(chave43: string): number {
  if (!/^[0-9]{43}$/.test(chave43)) {
    throw new Error('Chave para cálculo de DV deve conter exatamente 43 dígitos numéricos.');
  }

  const weights = [2, 3, 4, 5, 6, 7, 8, 9];
  let sum = 0;
  let weightIdx = 0;

  for (let i = chave43.length - 1; i >= 0; i--) {
    const digit = Number.parseInt(chave43[i], 10);
    sum += digit * weights[weightIdx % weights.length];
    weightIdx++;
  }

  const remainder = sum % 11;
  return remainder === 0 || remainder === 1 ? 0 : 11 - remainder;
}

export type ValidateNfcKeySuccess = {
  success: true;
  data: ParsedNfcKey;
};

export type ValidateNfcKeyResult = ValidateNfcKeySuccess | NfceQrParseError;

/**
 * Valida a chave de acesso e extrai seus segmentos semânticos.
 * Rejeita Modelo 55 com a mensagem oficial obrigatória e exige Modelo 65 (NFC-e).
 */
export function validateNfcKey(rawKey: string): ValidateNfcKeyResult {
  const chave = (rawKey ?? '').trim();

  if (!chave) {
    return {
      success: false,
      code: 'INVALID_KEY_LENGTH',
      message: 'Chave de acesso não informada.',
    };
  }

  if (!/^[0-9]+$/.test(chave)) {
    return {
      success: false,
      code: 'INVALID_KEY_CHARACTERS',
      message: 'Chave de acesso contém caracteres inválidos. Deve conter apenas dígitos numéricos ASCII.',
    };
  }

  if (chave.length !== 44) {
    return {
      success: false,
      code: 'INVALID_KEY_LENGTH',
      message: `Chave de acesso possui tamanho inválido (${chave.length} dígitos). Deve conter exatamente 44 dígitos.`,
    };
  }

  const codigoUf = chave.substring(0, 2);
  const ufSigla = SEFAZ_UF_IBGE_MAP[codigoUf];
  if (!ufSigla) {
    return {
      success: false,
      code: 'INVALID_UF',
      message: `Código de UF '${codigoUf}' é inválido perante a tabela oficial do IBGE/SEFAZ.`,
    };
  }

  const aamm = chave.substring(2, 6);
  const mes = Number.parseInt(aamm.substring(2, 4), 10);
  if (mes < 1 || mes > 12) {
    return {
      success: false,
      code: 'MALFORMED_STRUCTURE',
      message: `Mês de emissão na chave (${mes}) é inválido.`,
    };
  }

  const cnpjEmitente = chave.substring(6, 20);
  const modelo = chave.substring(20, 22);

  // Escopo fiscal estrito: Modelo 65 autorizado; Modelo 55 interrompe com mensagem oficial
  if (modelo === '55') {
    return {
      success: false,
      code: 'INVALID_MODEL_55',
      isModel55: true,
      message: MODELO_55_ERROR_MESSAGE,
    };
  }

  if (modelo !== '65') {
    return {
      success: false,
      code: 'INVALID_MODEL_OTHER',
      message: `Modelo fiscal '${modelo}' não é suportado pelo leitor de NFC-e (apenas modelo 65).`,
    };
  }

  const serie = chave.substring(22, 25);
  const numeroNota = chave.substring(25, 34);
  const tipoEmissao = chave.substring(34, 35);
  const codigoNumerico = chave.substring(35, 43);
  const digitoVerificador = chave.substring(43, 44);

  const dvCalculado = calculateSefazModulo11(chave.substring(0, 43));
  if (Number.parseInt(digitoVerificador, 10) !== dvCalculado) {
    return {
      success: false,
      code: 'INVALID_CHECK_DIGIT',
      message: `Dígito verificador inválido (informado: ${digitoVerificador}, calculado: ${dvCalculado}).`,
    };
  }

  return {
    success: true,
    data: {
      chaveAcesso: chave,
      codigoUf,
      uf: ufSigla,
      aamm,
      cnpjEmitente,
      modelo: '65',
      serie,
      numeroNota,
      tipoEmissao,
      codigoNumerico,
      digitoVerificador,
    },
  };
}

function safeDecodeURIComponent(value: string): { ok: true; value: string } | { ok: false } {
  try {
    return { ok: true, value: decodeURIComponent(value) };
  } catch {
    return { ok: false };
  }
}

function isValidQrV2CidToken(value: string): boolean {
  return /^[1-9][0-9]{0,5}$/.test(value);
}

function isValidQrV2Hash(value: string): boolean {
  return /^[0-9a-fA-F]{40}$/.test(value);
}

function isValidQrV2Day(value: string): boolean {
  return /^(0[1-9]|[12][0-9]|3[01])$/.test(value);
}

function isValidQrV2Value(value: string): boolean {
  // vNF é ASCII numérico (1 byte por caractere): máximo de 15 bytes = 15 caracteres
  return value.length <= 15 && /^(?:0|[1-9][0-9]*)\.[0-9]{2}$/.test(value);
}

function isValidQrV2DigValHex(value: string): boolean {
  return /^[0-9a-fA-F]{56}$/.test(value);
}

/**
 * Extrai parâmetros de consulta de uma URL com segurança sem dependências externas.
 */
function extractUrlQueryParams(url: string): {
  params: Record<string, string>;
  hasMalformedEncoding: boolean;
} {
  const queryIndex = url.indexOf('?');
  if (queryIndex === -1) {
    return { params: {}, hasMalformedEncoding: false };
  }

  const queryString = url.substring(queryIndex + 1);
  const pairs = queryString.split('&');
  const params: Record<string, string> = {};

  for (const pair of pairs) {
    if (!pair) continue;
    const eqIdx = pair.indexOf('=');
    if (eqIdx === -1) {
      const decodedKey = safeDecodeURIComponent(pair);
      if (!decodedKey.ok) {
        return { params: {}, hasMalformedEncoding: true };
      }
      params[decodedKey.value] = '';
    } else {
      const decodedKey = safeDecodeURIComponent(pair.substring(0, eqIdx));
      const decodedVal = safeDecodeURIComponent(pair.substring(eqIdx + 1));
      if (!decodedKey.ok || !decodedVal.ok) {
        return { params: {}, hasMalformedEncoding: true };
      }
      params[decodedKey.value] = decodedVal.value;
    }
  }

  return { params, hasMalformedEncoding: false };
}

/**
 * Parser isolado, seguro e determinístico de QR Code de NFC-e.
 * Reconhece e valida:
 * - QR v1: chNFe em query params com parâmetros obrigatórios (nVersao, tpAmb, vNF, cHashQRCode, etc.)
 * - QR v2 Online: ?p=chNFe|2|tpAmb|cIdToken|cHashQRCode (5 campos)
 * - QR v2 Offline: ?p=chNFe|2|tpAmb|dia|vNF|digValHex|cIdToken|cHashQRCode (8 campos)
 * - QR v3 Online: ?p=chNFe|3|tpAmb (3 campos)
 * - QR v3 Offline: ?p=chNFe|3|tpAmb|dia|vNF|tpIdDest|idDest|assinaturaRSA (8 campos)
 */
export function parseNfceQrCode(rawContent: string): NfceQrParseResult {
  if (typeof rawContent !== 'string') {
    return {
      success: false,
      code: 'EMPTY_QR',
      message: 'Conteúdo do QR Code está vazio.',
    };
  }

  const content = rawContent.trim();
  if (!content) {
    return {
      success: false,
      code: 'EMPTY_QR',
      message: 'Conteúdo do QR Code está vazio.',
    };
  }

  // Prevenção contra injeção ou conteúdos potencialmente maliciosos
  const lowerContent = content.toLowerCase();
  if (
    lowerContent.includes('<script') ||
    lowerContent.includes('javascript:') ||
    lowerContent.includes('onerror=') ||
    lowerContent.includes('select ') ||
    lowerContent.includes('drop ') ||
    lowerContent.includes('union ') ||
    content.includes('\0')
  ) {
    return {
      success: false,
      code: 'UNEXPECTED_CONTENT',
      message: 'Conteúdo inesperado ou inválido identificado no código lido.',
    };
  }

  // O QR Code oficial deve ser uma URL HTTP/HTTPS ou possuir parâmetros válidos de NFC-e
  const isUrl = /^https?:\/\//i.test(content);
  if (!isUrl && !content.includes('?p=') && !content.includes('&p=') && !content.includes('chNFe=')) {
    return {
      success: false,
      code: 'INVALID_QR',
      message: 'O código lido não corresponde a uma URL de consulta de NFC-e.',
    };
  }

  const parsedQuery = extractUrlQueryParams(content);
  if (parsedQuery.hasMalformedEncoding) {
    return {
      success: false,
      code: 'MALFORMED_STRUCTURE',
      message: 'QR Code contém codificação de URL (%) malformada.',
    };
  }
  const queryParams = parsedQuery.params;

  // ---------------------------------------------------------------------------
  // 1. Detecção do Parâmetro `p` (QR v2 e QR v3)
  // ---------------------------------------------------------------------------
  let pValue: string | undefined = queryParams['p'] ?? queryParams['P'];

  // Caso especial: URL malformada com ?p= sem query parser padrão
  if (pValue === undefined) {
    const pMatch = content.match(/[?&]p=([^&]+)/i);
    if (pMatch && pMatch[1]) {
      const decodedP = safeDecodeURIComponent(pMatch[1]);
      if (!decodedP.ok) {
        return {
          success: false,
          code: 'MALFORMED_STRUCTURE',
          message: 'QR Code contém codificação de URL (%) malformada.',
        };
      }
      pValue = decodedP.value;
    }
  }

  if (pValue !== undefined) {
    const rawFields = pValue.split('|');
    const fields = rawFields.map((f) => f.trim());

    if (fields.length < 3) {
      return {
        success: false,
        code: 'MALFORMED_STRUCTURE',
        message: 'Estrutura compacta (parâmetro p) possui menos campos do que o mínimo esperado.',
      };
    }

    const rawChave = fields[0];
    const versionStr = fields[1];

    // QR Code Versão 2 (Manual de Padrões Técnicos do DANFE-NFC-e e QR Code v5.0)
    if (versionStr === '2') {
      let mode: QrEmissionMode;
      let tpAmbField: string;

      if (fields.length === 5) {
        // v2 ONLINE: chNFe|2|tpAmb|cIdToken|cHashQRCode
        mode = 'online';
        tpAmbField = fields[2];
        const cIdToken = fields[3];
        const cHashQRCode = fields[4];

        if (!cIdToken || !cHashQRCode) {
          return {
            success: false,
            code: 'MISSING_REQUIRED_FIELD',
            message: 'Campos cIdToken ou cHashQRCode ausentes na NFC-e v2 online.',
          };
        }

        if (!isValidQrV2CidToken(cIdToken)) {
          return {
            success: false,
            code: 'MALFORMED_STRUCTURE',
            message: 'cIdToken inválido na NFC-e v2: deve conter de 1 a 6 dígitos numéricos sem zeros à esquerda.',
          };
        }

        if (!isValidQrV2Hash(cHashQRCode)) {
          return {
            success: false,
            code: 'MALFORMED_STRUCTURE',
            message: 'cHashQRCode inválido na NFC-e v2: deve conter exatamente 40 caracteres hexadecimais.',
          };
        }
      } else if (fields.length === 8) {
        // v2 OFFLINE: chNFe|2|tpAmb|dia|vNF|digValHex|cIdToken|cHashQRCode
        mode = 'offline';
        tpAmbField = fields[2];
        const dia = fields[3];
        const rawVnf = rawFields[4];
        const rawDigValHex = rawFields[5];
        const cIdToken = fields[6];
        const cHashQRCode = fields[7];

        if (!dia || !rawVnf || !rawDigValHex || !cIdToken || !cHashQRCode) {
          return {
            success: false,
            code: 'MISSING_REQUIRED_FIELD',
            message: 'Campos obrigatórios de contingência offline ausentes na NFC-e v2.',
          };
        }

        if (!isValidQrV2Day(dia)) {
          return {
            success: false,
            code: 'MALFORMED_STRUCTURE',
            message: 'Dia de emissão inválido na NFC-e v2 offline: esperado 2 dígitos entre 01 e 31.',
          };
        }

        if (!isValidQrV2Value(rawVnf)) {
          return {
            success: false,
            code: 'MALFORMED_STRUCTURE',
            message:
              'Valor total (vNF) inválido na NFC-e v2 offline: esperado até 15 bytes em formato decimal com ponto e 2 casas (ex: 120.00).',
          };
        }

        if (!isValidQrV2DigValHex(rawDigValHex)) {
          return {
            success: false,
            code: 'MALFORMED_STRUCTURE',
            message: 'digValHex inválido na NFC-e v2 offline: esperado exatamente 56 caracteres hexadecimais.',
          };
        }

        if (!isValidQrV2CidToken(cIdToken)) {
          return {
            success: false,
            code: 'MALFORMED_STRUCTURE',
            message: 'cIdToken inválido na NFC-e v2: deve conter de 1 a 6 dígitos numéricos sem zeros à esquerda.',
          };
        }

        if (!isValidQrV2Hash(cHashQRCode)) {
          return {
            success: false,
            code: 'MALFORMED_STRUCTURE',
            message: 'cHashQRCode inválido na NFC-e v2: deve conter exatamente 40 caracteres hexadecimais.',
          };
        }
      } else {
        return {
          success: false,
          code: 'MALFORMED_STRUCTURE',
          message: `Estrutura do QR Code v2 inválida: recebido ${fields.length} campos (esperado 5 campos para online ou 8 campos para offline).`,
        };
      }

      if (tpAmbField !== '1' && tpAmbField !== '2') {
        return {
          success: false,
          code: 'MALFORMED_STRUCTURE',
          message: `Tipo de ambiente inválido ('${tpAmbField}'). Esperado 1 (Produção) ou 2 (Homologação).`,
        };
      }

      // Validação da chave de acesso
      const keyValidation = validateNfcKey(rawChave);
      if (!keyValidation.success) {
        return keyValidation;
      }

      return {
        success: true,
        version: 'v2',
        mode,
        keyData: keyValidation.data,
        rawChave,
        tipoAmbiente: tpAmbField as '1' | '2',
        numeroCampos: fields.length,
      };
    }

    // QR Code Versão 3 (Manual v6.0 / NT 2025.001)
    if (versionStr === '3') {
      let mode: QrEmissionMode;
      let tpAmbField: string;

      if (fields.length === 3) {
        // v3 ONLINE: chNFe|3|tpAmb
        mode = 'online';
        tpAmbField = fields[2];
      } else if (fields.length === 8) {
        // v3 OFFLINE: chNFe|3|tpAmb|dia|vNF|tpIdDest|idDest|assinaturaRSA
        mode = 'offline';
        tpAmbField = fields[2];
        const dia = fields[3];
        const vNF = fields[4];
        const assinaturaRSA = fields[7];

        if (!dia || !vNF || !assinaturaRSA) {
          return {
            success: false,
            code: 'MISSING_REQUIRED_FIELD',
            message: 'Campos obrigatórios de contingência offline ausentes na NFC-e v3.',
          };
        }
      } else {
        return {
          success: false,
          code: 'MALFORMED_STRUCTURE',
          message: `Estrutura do QR Code v3 inválida: recebido ${fields.length} campos (esperado 3 campos para online ou 8 campos para offline).`,
        };
      }

      if (tpAmbField !== '1' && tpAmbField !== '2') {
        return {
          success: false,
          code: 'MALFORMED_STRUCTURE',
          message: `Tipo de ambiente inválido ('${tpAmbField}'). Esperado 1 (Produção) ou 2 (Homologação).`,
        };
      }

      // Validação da chave de acesso
      const keyValidation = validateNfcKey(rawChave);
      if (!keyValidation.success) {
        return keyValidation;
      }

      return {
        success: true,
        version: 'v3',
        mode,
        keyData: keyValidation.data,
        rawChave,
        tipoAmbiente: tpAmbField as '1' | '2',
        numeroCampos: fields.length,
      };
    }

    return {
      success: false,
      code: 'MALFORMED_STRUCTURE',
      message: `Versão '${versionStr}' não é suportada no padrão técnico do QR Code.`,
    };
  }

  // ---------------------------------------------------------------------------
  // 2. Detecção de Parâmetros Nomeados Legados (QR v1)
  // ---------------------------------------------------------------------------
  const rawChaveV1 = queryParams['chNFe'] ?? queryParams['chnfe'] ?? queryParams['CHNFE'];
  if (rawChaveV1) {
    const tpAmb = queryParams['tpAmb'] ?? queryParams['tpamb'];
    const nVersao = queryParams['nVersao'] ?? queryParams['nversao'];
    const vNF = queryParams['vNF'] ?? queryParams['vnf'];
    const cHashQRCode = queryParams['cHashQRCode'] ?? queryParams['chashqrcode'];

    if (!tpAmb || !nVersao || !vNF || !cHashQRCode) {
      return {
        success: false,
        code: 'MISSING_REQUIRED_FIELD',
        message: 'Parâmetros obrigatórios ausentes no padrão QR Code v1 legado (nVersao, tpAmb, vNF ou cHashQRCode).',
      };
    }

    if (tpAmb !== '1' && tpAmb !== '2') {
      return {
        success: false,
        code: 'MALFORMED_STRUCTURE',
        message: `Tipo de ambiente inválido ('${tpAmb}') no QR Code v1.`,
      };
    }

    // Valida a chave de acesso
    const keyValidation = validateNfcKey(rawChaveV1);
    if (!keyValidation.success) {
      return keyValidation;
    }

    // No v1, tipoEmissao 9 identifica contingência offline
    const isOffline = keyValidation.data.tipoEmissao === '9';

    return {
      success: true,
      version: 'v1',
      mode: isOffline ? 'offline' : 'online',
      keyData: keyValidation.data,
      rawChave: rawChaveV1,
      tipoAmbiente: tpAmb as '1' | '2',
      numeroCampos: Object.keys(queryParams).length,
    };
  }

  return {
    success: false,
    code: 'INVALID_QR',
    message: 'Nenhum formato de QR Code de NFC-e suportado (v1, v2 ou v3) foi identificado.',
  };
}
