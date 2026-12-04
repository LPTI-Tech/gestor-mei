/**
 * Extrator e Validador de Chave de Acesso em Documentos XML de NFC-e / NF-e.
 * Utilizado na conciliação local obrigatória entre a chave lida no QR Code
 * e a chave declarada no arquivo XML selecionado pelo usuário.
 */

export const MISMATCH_ERROR_MESSAGE =
  'O arquivo XML selecionado não corresponde ao cupom fiscal escaneado.' as const;

export interface XmlKeyExtractionResult {
  extracted: boolean;
  xmlKey?: string;
  errorMessage?: string;
}

export interface QrXmlConciliationResult {
  conciliated: boolean;
  qrKey: string;
  xmlKey?: string;
  errorMessage?: string;
}

export const XML_IDENTIFIER_DIVERGENCE_MESSAGE =
  'Foi encontrada divergência entre os identificadores fiscais do XML. Selecione outro arquivo.' as const;

/**
 * Extrai a chave de acesso de 44 dígitos contida no conteúdo textual do XML fiscal.
 * Busca na tag <infNFe Id="NFe..."> e na tag <chNFe>...</chNFe> (com ou sem namespace).
 * Se ambas existirem e divergirem entre si, bloqueia a extração.
 */
export function extractKeyFromXmlContent(xmlContent: string): XmlKeyExtractionResult {
  if (typeof xmlContent !== 'string' || !xmlContent.trim()) {
    return {
      extracted: false,
      errorMessage: 'Conteúdo do arquivo XML está vazio ou inacessível.',
    };
  }

  // 1. Busca por atributo Id="NFe[44 digitos]" na tag infNFe (com ou sem prefixo de namespace)
  const infNfeMatch = xmlContent.match(/infNFe[^>]*Id=["'](?:NFe)?([0-9]{44})["']/i);
  const infNfeKey = infNfeMatch?.[1]?.trim();

  // 2. Busca por tag <chNFe>[44 digitos]</chNFe> ou <nfe:chNFe>[44 digitos]</nfe:chNFe>
  const chNfeMatch = xmlContent.match(
    /<(?:[a-zA-Z0-9_-]+:)?chNFe>\s*([0-9]{44})\s*<\/(?:[a-zA-Z0-9_-]+:)?chNFe>/i
  );
  const chNfeKey = chNfeMatch?.[1]?.trim();

  if (infNfeKey && chNfeKey && infNfeKey !== chNfeKey) {
    return {
      extracted: false,
      errorMessage: XML_IDENTIFIER_DIVERGENCE_MESSAGE,
    };
  }

  if (infNfeKey) {
    return {
      extracted: true,
      xmlKey: infNfeKey,
    };
  }

  if (chNfeKey) {
    return {
      extracted: true,
      xmlKey: chNfeKey,
    };
  }

  return {
    extracted: false,
    errorMessage: 'Não foi possível localizar a chave de acesso de 44 dígitos no arquivo XML selecionado.',
  };
}

/**
 * Executa a conciliação operacional local: CHAVE_QR === CHAVE_XML.
 * Se iguais: prossegue.
 * Se diferentes: bloqueia exibindo a mensagem oficial obrigatória.
 */
export function conciliateQrWithXmlKey(
  qrKey: string,
  xmlKey: string
): QrXmlConciliationResult {
  const cleanQr = (qrKey ?? '').trim();
  const cleanXml = (xmlKey ?? '').trim();

  if (!cleanQr || !cleanXml) {
    return {
      conciliated: false,
      qrKey: cleanQr,
      xmlKey: cleanXml,
      errorMessage: MISMATCH_ERROR_MESSAGE,
    };
  }

  if (cleanQr === cleanXml) {
    return {
      conciliated: true,
      qrKey: cleanQr,
      xmlKey: cleanXml,
    };
  }

  return {
    conciliated: false,
    qrKey: cleanQr,
    xmlKey: cleanXml,
    errorMessage: MISMATCH_ERROR_MESSAGE,
  };
}

/**
 * Lê o conteúdo textual de um arquivo selecionado em formato string.
 */
export async function readXmlTextFromFile(file: { uri: string; file?: unknown }): Promise<string> {
  if (file.file && typeof (file.file as any).text === 'function') {
    return await (file.file as Blob).text();
  }
  const response = await fetch(file.uri);
  return await response.text();
}

