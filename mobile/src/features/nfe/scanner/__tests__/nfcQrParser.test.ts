/// <reference types="node" />
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type * as NfcQrParserModule from '../nfcQrParser';

let nfcQrParser: typeof NfcQrParserModule;

const VALID_KEY_MOD65 = '35261012345678000190650010000001231123456788';
const VALID_KEY_MOD55 = '35261012345678000190550010000001231123456785';

describe('MOBILE-QR-03-A: Testes do Parser e Validador NFC-e', () => {
  before(async () => {
    nfcQrParser = (await import(
      new URL('../nfcQrParser.ts', import.meta.url).href
    )) as typeof NfcQrParserModule;
  });

  // 1. QR vazio
  it('1. QR vazio deve ser rejeitado', () => {
    const res1 = nfcQrParser.parseNfceQrCode('');
    assert.equal(res1.success, false);
    assert.equal(res1.code, 'EMPTY_QR');

    const res2 = nfcQrParser.parseNfceQrCode('   ');
    assert.equal(res2.success, false);
    assert.equal(res2.code, 'EMPTY_QR');
  });

  // 2. QR inválido
  it('2. QR inválido sem formato NFC-e deve ser rejeitado', () => {
    const res = nfcQrParser.parseNfceQrCode('conteudo_aleatorio_sem_url_ou_parametros');
    assert.equal(res.success, false);
    assert.equal(res.code, 'INVALID_QR');
  });

  // 3. QR v1
  it('3. QR v1 legado com parâmetros nomeados válidos deve ser aceito', () => {
    const v1Url = `https://www.sefaz.sp.gov.br/nfce/qrcode?chNFe=${VALID_KEY_MOD65}&nVersao=100&tpAmb=1&dhEmi=25&vNF=120.00&vICMS=0.00&digVal=abcd&cIdToken=000001&cHashQRCode=1234567890abcdef1234567890abcdef12345678`;
    const res = nfcQrParser.parseNfceQrCode(v1Url);
    assert.equal(res.success, true);
    if (res.success) {
      assert.equal(res.version, 'v1');
      assert.equal(res.keyData.chaveAcesso, VALID_KEY_MOD65);
      assert.equal(res.keyData.uf, 'SP');
      assert.equal(res.keyData.modelo, '65');
      assert.equal(res.tipoAmbiente, '1');
    }
  });

  // 4. QR v2 Online (5 campos)
  it('4. QR v2 online (5 campos) deve ser aceito', () => {
    const v2OnlineUrl = `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}|2|1|1|1234567890abcdef1234567890abcdef12345678`;
    const res = nfcQrParser.parseNfceQrCode(v2OnlineUrl);
    assert.equal(res.success, true);
    if (res.success) {
      assert.equal(res.version, 'v2');
      assert.equal(res.mode, 'online');
      assert.equal(res.numeroCampos, 5);
      assert.equal(res.keyData.chaveAcesso, VALID_KEY_MOD65);
      assert.equal(res.keyData.uf, 'SP');
    }
  });

  // 5. QR v2 Offline (8 campos)
  it('5. QR v2 offline (8 campos) deve ser aceito', () => {
    const digVal56 = '4142434445464748494a4b4c4d4e4f505152535455565758595a3132';
    const v2OfflineUrl = `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}|2|1|25|120.00|${digVal56}|1|1234567890abcdef1234567890abcdef12345678`;
    const res = nfcQrParser.parseNfceQrCode(v2OfflineUrl);
    assert.equal(res.success, true);
    if (res.success) {
      assert.equal(res.version, 'v2');
      assert.equal(res.mode, 'offline');
      assert.equal(res.numeroCampos, 8);
      assert.equal(res.keyData.chaveAcesso, VALID_KEY_MOD65);
    }
  });

  // 6. QR v3 Online (3 campos)
  it('6. QR v3 online (3 campos) conforme NT 2025.001 deve ser aceito', () => {
    const v3OnlineUrl = `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}|3|1`;
    const res = nfcQrParser.parseNfceQrCode(v3OnlineUrl);
    assert.equal(res.success, true);
    if (res.success) {
      assert.equal(res.version, 'v3');
      assert.equal(res.mode, 'online');
      assert.equal(res.numeroCampos, 3);
      assert.equal(res.keyData.chaveAcesso, VALID_KEY_MOD65);
    }
  });

  // 7. QR v3 Offline (8 campos)
  it('7. QR v3 offline (8 campos) com assinatura RSA deve ser aceito', () => {
    const v3OfflineUrl = `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}|3|1|25|120.00|1|12345678000190|base64SignatureRSA123`;
    const res = nfcQrParser.parseNfceQrCode(v3OfflineUrl);
    assert.equal(res.success, true);
    if (res.success) {
      assert.equal(res.version, 'v3');
      assert.equal(res.mode, 'offline');
      assert.equal(res.numeroCampos, 8);
      assert.equal(res.keyData.chaveAcesso, VALID_KEY_MOD65);
    }
  });

  // 8. Estrutura malformada
  it('8. Estrutura malformada com contagem incorreta de campos deve ser rejeitada', () => {
    // v2 com 6 campos (esperado 5 ou 8)
    const malformedV2 = `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}|2|1|campo4|campo5|campoExtra`;
    const resV2 = nfcQrParser.parseNfceQrCode(malformedV2);
    assert.equal(resV2.success, false);
    assert.equal(resV2.code, 'MALFORMED_STRUCTURE');

    // v3 com 4 campos (esperado 3 ou 8)
    const malformedV3 = `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}|3|1|campoExtra`;
    const resV3 = nfcQrParser.parseNfceQrCode(malformedV3);
    assert.equal(resV3.success, false);
    assert.equal(resV3.code, 'MALFORMED_STRUCTURE');
  });

  // 9. Campo obrigatório ausente
  it('9. Campo obrigatório ausente deve ser rejeitado', () => {
    // v2 online com cHashQRCode vazio
    const missingFieldV2 = `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}|2|1|1|`;
    const res = nfcQrParser.parseNfceQrCode(missingFieldV2);
    assert.equal(res.success, false);
    assert.equal(res.code, 'MISSING_REQUIRED_FIELD');
  });

  // 10. Chave inválida (tamanho / não numérico)
  it('10. Chave com tamanho ou caracteres inválidos deve ser rejeitada', () => {
    const shortKey = '3526101234567800019065001000000123112345678'; // 43 dígitos
    const resShort = nfcQrParser.validateNfcKey(shortKey);
    assert.equal(resShort.success, false);
    if (!resShort.success) {
      assert.equal(resShort.code, 'INVALID_KEY_LENGTH');
    }

    const alphaKey = '3526101234567800019065001000000123112345678A'; // com letra
    const resAlpha = nfcQrParser.validateNfcKey(alphaKey);
    assert.equal(resAlpha.success, false);
    if (!resAlpha.success) {
      assert.equal(resAlpha.code, 'INVALID_KEY_CHARACTERS');
    }
  });

  // 11. Chave com DV incorreto
  it('11. Chave com DV incorreto deve ser rejeitada', () => {
    // DV real é 8, alteramos para 0
    const wrongDvKey = '35261012345678000190650010000001231123456780';
    const res = nfcQrParser.validateNfcKey(wrongDvKey);
    assert.equal(res.success, false);
    if (!res.success) {
      assert.equal(res.code, 'INVALID_CHECK_DIGIT');
    }
  });

  // 12. Rejeição Modelo 55 (NF-e)
  it('12. Documento com modelo 55 deve ser rejeitado com mensagem obrigatória exata', () => {
    const res = nfcQrParser.validateNfcKey(VALID_KEY_MOD55);
    assert.equal(res.success, false);
    if (!res.success) {
      assert.equal(res.code, 'INVALID_MODEL_55');
      assert.equal(res.isModel55, true);
      assert.equal(res.message, nfcQrParser.MODELO_55_ERROR_MESSAGE);
    }

    // Teste no parser completo com URL
    const urlMod55 = `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD55}|2|1|1|1234567890abcdef1234567890abcdef12345678`;
    const parseRes = nfcQrParser.parseNfceQrCode(urlMod55);
    assert.equal(parseRes.success, false);
    assert.equal(parseRes.code, 'INVALID_MODEL_55');
    assert.equal(parseRes.message, nfcQrParser.MODELO_55_ERROR_MESSAGE);
  });

  // 13. Modelo 65 aceito
  it('13. Documento modelo 65 (NFC-e) válido é aceito com sucesso', () => {
    const res = nfcQrParser.validateNfcKey(VALID_KEY_MOD65);
    assert.equal(res.success, true);
    if (res.success) {
      assert.equal(res.data.modelo, '65');
      assert.equal(res.data.uf, 'SP');
      assert.equal(res.data.codigoUf, '35');
    }
  });

  // 14. UF inválida
  it('14. Chave com código de UF inexistente deve ser rejeitada', () => {
    // UF '00' não existe no IBGE
    const invalidUfKey = '00261012345678000190650010000001231123456788';
    const res = nfcQrParser.validateNfcKey(invalidUfKey);
    assert.equal(res.success, false);
    if (!res.success) {
      assert.equal(res.code, 'INVALID_UF');
    }
  });

  // 15. Conteúdo inesperado / potencialmente malicioso
  it('15. Conteúdo com scripts, SQL injection ou caracteres de controle deve ser bloqueado', () => {
    const malicious1 = 'https://sefaz.sp.gov.br/qrcode?<script>alert("xss")</script>';
    const res1 = nfcQrParser.parseNfceQrCode(malicious1);
    assert.equal(res1.success, false);
    assert.equal(res1.code, 'UNEXPECTED_CONTENT');

    const malicious2 = 'https://sefaz.sp.gov.br/qrcode?p=1|SELECT * FROM users|UNION';
    const res2 = nfcQrParser.parseNfceQrCode(malicious2);
    assert.equal(res2.success, false);
    assert.equal(res2.code, 'UNEXPECTED_CONTENT');
  });

  // 16. Módulo 11 SEFAZ determinístico
  it('16. Cálculo Módulo 11 oficial SEFAZ confere com regras oficiais', () => {
    const dv65 = nfcQrParser.calculateSefazModulo11(VALID_KEY_MOD65.substring(0, 43));
    assert.equal(dv65, 8);

    const dv55 = nfcQrParser.calculateSefazModulo11(VALID_KEY_MOD55.substring(0, 43));
    assert.equal(dv55, 5);
  });

  // 17. QR com % malformado (URIError protegido)
  it('17. QR com % malformado deve retornar erro controlado sem lançar URIError', () => {
    const malformedPercent = `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}%ZZ|2|1|1|1234567890abcdef1234567890abcdef12345678`;
    const res = nfcQrParser.parseNfceQrCode(malformedPercent);
    assert.equal(res.success, false);
    assert.equal(res.code, 'MALFORMED_STRUCTURE');
  });

  // 18. cIdToken inválido no QR v2
  it('18. cIdToken inválido (zero à esquerda, >6 dígitos ou não numérico) deve ser rejeitado', () => {
    const hash40 = '1234567890abcdef1234567890abcdef12345678';
    const leadingZero = nfcQrParser.parseNfceQrCode(
      `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}|2|1|000001|${hash40}`
    );
    assert.equal(leadingZero.success, false);
    assert.equal(leadingZero.code, 'MALFORMED_STRUCTURE');

    const tooLong = nfcQrParser.parseNfceQrCode(
      `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}|2|1|1234567|${hash40}`
    );
    assert.equal(tooLong.success, false);
    assert.equal(tooLong.code, 'MALFORMED_STRUCTURE');

    const nonNumeric = nfcQrParser.parseNfceQrCode(
      `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}|2|1|12A|${hash40}`
    );
    assert.equal(nonNumeric.success, false);
    assert.equal(nonNumeric.code, 'MALFORMED_STRUCTURE');
  });

  // 19. cHashQRCode inválido no QR v2
  it('19. cHashQRCode inválido (tamanho != 40 ou não hexadecimal) deve ser rejeitado', () => {
    const shortHash = nfcQrParser.parseNfceQrCode(
      `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}|2|1|1|123456`
    );
    assert.equal(shortHash.success, false);
    assert.equal(shortHash.code, 'MALFORMED_STRUCTURE');

    const nonHexHash = nfcQrParser.parseNfceQrCode(
      `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}|2|1|1|zzzz567890abcdef1234567890abcdef12345678`
    );
    assert.equal(nonHexHash.success, false);
    assert.equal(nonHexHash.code, 'MALFORMED_STRUCTURE');
  });

  // 20. dia inválido no QR v2 offline
  it('20. QR v2 offline com dia inválido deve ser rejeitado', () => {
    const digVal56 = '4142434445464748494a4b4c4d4e4f505152535455565758595a3132';
    const hash40 = '1234567890abcdef1234567890abcdef12345678';
    const day00 = nfcQrParser.parseNfceQrCode(
      `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}|2|1|00|120.00|${digVal56}|1|${hash40}`
    );
    assert.equal(day00.success, false);
    assert.equal(day00.code, 'MALFORMED_STRUCTURE');

    const day32 = nfcQrParser.parseNfceQrCode(
      `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}|2|1|32|120.00|${digVal56}|1|${hash40}`
    );
    assert.equal(day32.success, false);
    assert.equal(day32.code, 'MALFORMED_STRUCTURE');
  });

  // 21. vNF inválido no QR v2 offline
  it('21. QR v2 offline com vNF inválido (vírgula ou texto) deve ser rejeitado', () => {
    const digVal56 = '4142434445464748494a4b4c4d4e4f505152535455565758595a3132';
    const hash40 = '1234567890abcdef1234567890abcdef12345678';
    const commaVnf = nfcQrParser.parseNfceQrCode(
      `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}|2|1|25|120,00|${digVal56}|1|${hash40}`
    );
    assert.equal(commaVnf.success, false);
    assert.equal(commaVnf.code, 'MALFORMED_STRUCTURE');
  });

  // 22. digValHex inválido no QR v2 offline
  it('22. QR v2 offline com digValHex inválido deve ser rejeitado', () => {
    const hash40 = '1234567890abcdef1234567890abcdef12345678';
    const badDigVal = nfcQrParser.parseNfceQrCode(
      `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}|2|1|25|120.00|41424344|1|${hash40}`
    );
    assert.equal(badDigVal.success, false);
    assert.equal(badDigVal.code, 'MALFORMED_STRUCTURE');
  });

  // 23. QR v3 offline sem destinatário
  it('23. QR v3 offline sem destinatário (tpIdDest e idDest vazios) deve ser aceito conforme NT 2025.001', () => {
    const v3OfflineNoDest = `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}|3|1|25|120.00|||base64SignatureRSA123`;
    const res = nfcQrParser.parseNfceQrCode(v3OfflineNoDest);
    assert.equal(res.success, true);
    if (res.success) {
      assert.equal(res.version, 'v3');
      assert.equal(res.mode, 'offline');
      assert.equal(res.numeroCampos, 8);
    }
  });

  // 24. digValHex: casos válidos (56 hex minúsculos, maiúsculos e mistos)
  it('24. digValHex válido com exatamente 56 caracteres hexadecimais (minúsculo, maiúsculo e misto) deve ser aceito', () => {
    const hash40 = '1234567890abcdef1234567890abcdef12345678';
    const validDigVals = [
      'a'.repeat(56),
      'A'.repeat(56),
      '4142434445464748494a4b4c4d4e4f505152535455565758595A3132',
    ];

    for (const digVal of validDigVals) {
      const res = nfcQrParser.parseNfceQrCode(
        `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}|2|1|25|120.00|${digVal}|1|${hash40}`
      );
      assert.equal(res.success, true, `Esperado sucesso para digValHex=${digVal}`);
    }
  });

  // 25. digValHex: casos inválidos (40, 55, 57, não-hex, vazio, espaços)
  it('25. digValHex inválido (40, 55, 57 chars, não-hex, vazio ou espaços) deve ser rejeitado', () => {
    const hash40 = '1234567890abcdef1234567890abcdef12345678';
    const invalidDigVals: Array<{ val: string; expectedCode: 'MALFORMED_STRUCTURE' | 'MISSING_REQUIRED_FIELD' }> = [
      { val: 'a'.repeat(40), expectedCode: 'MALFORMED_STRUCTURE' },
      { val: 'a'.repeat(55), expectedCode: 'MALFORMED_STRUCTURE' },
      { val: 'a'.repeat(57), expectedCode: 'MALFORMED_STRUCTURE' },
      { val: 'g'.repeat(56), expectedCode: 'MALFORMED_STRUCTURE' },
      { val: '', expectedCode: 'MISSING_REQUIRED_FIELD' },
      { val: ` ${'a'.repeat(56)}`, expectedCode: 'MALFORMED_STRUCTURE' },
      { val: `${'a'.repeat(56)} `, expectedCode: 'MALFORMED_STRUCTURE' },
      { val: `${'a'.repeat(28)} ${'a'.repeat(27)}`, expectedCode: 'MALFORMED_STRUCTURE' },
    ];

    for (const item of invalidDigVals) {
      const res = nfcQrParser.parseNfceQrCode(
        `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}|2|1|25|120.00|${item.val}|1|${hash40}`
      );
      assert.equal(res.success, false, `Esperada rejeição para digValHex='${item.val}'`);
      assert.equal(res.code, item.expectedCode);
    }
  });

  // 26. vNF: casos válidos (2 casas decimais, máximo 15 bytes, menores valores válidos)
  it('26. vNF válido (2 casas decimais, até 15 bytes) deve ser aceito', () => {
    const digVal56 = '4142434445464748494a4b4c4d4e4f505152535455565758595a3132';
    const hash40 = '1234567890abcdef1234567890abcdef12345678';
    const validValues = ['0.00', '0.01', '1.50', '120.00', '999999999999.99'];

    for (const vnf of validValues) {
      const res = nfcQrParser.parseNfceQrCode(
        `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}|2|1|25|${vnf}|${digVal56}|1|${hash40}`
      );
      assert.equal(res.success, true, `Esperado sucesso para vNF=${vnf}`);
    }
  });

  // 27. vNF: casos inválidos (>15 bytes, 0/1/3 casas, milhar, vírgula, negativo, científica, vazio, espaços)
  it('27. vNF inválido (>15 bytes, casas incorretas, milhar, vírgula, negativo, notação científica, vazio, espaços) deve ser rejeitado', () => {
    const digVal56 = '4142434445464748494a4b4c4d4e4f505152535455565758595a3132';
    const hash40 = '1234567890abcdef1234567890abcdef12345678';
    const invalidValues: Array<{ val: string; expectedCode: 'MALFORMED_STRUCTURE' | 'MISSING_REQUIRED_FIELD' }> = [
      { val: '1000000000000.00', expectedCode: 'MALFORMED_STRUCTURE' }, // 16 bytes
      { val: '120', expectedCode: 'MALFORMED_STRUCTURE' }, // sem casas decimais
      { val: '120.0', expectedCode: 'MALFORMED_STRUCTURE' }, // 1 casa decimal
      { val: '120.000', expectedCode: 'MALFORMED_STRUCTURE' }, // 3 casas decimais
      { val: '1,200.00', expectedCode: 'MALFORMED_STRUCTURE' }, // separador de milhar
      { val: '1.200.00', expectedCode: 'MALFORMED_STRUCTURE' }, // separador de milhar ponto
      { val: '120,00', expectedCode: 'MALFORMED_STRUCTURE' }, // vírgula decimal
      { val: '-120.00', expectedCode: 'MALFORMED_STRUCTURE' }, // negativo
      { val: '1.2e+2', expectedCode: 'MALFORMED_STRUCTURE' }, // notação científica
      { val: '1e2', expectedCode: 'MALFORMED_STRUCTURE' }, // notação científica
      { val: '', expectedCode: 'MISSING_REQUIRED_FIELD' }, // vazio
      { val: ' 120.00', expectedCode: 'MALFORMED_STRUCTURE' }, // espaço inicial
      { val: '120.00 ', expectedCode: 'MALFORMED_STRUCTURE' }, // espaço final
      { val: '120 .00', expectedCode: 'MALFORMED_STRUCTURE' }, // espaço interno
    ];

    for (const item of invalidValues) {
      const res = nfcQrParser.parseNfceQrCode(
        `https://www.sefaz.sp.gov.br/nfce/qrcode?p=${VALID_KEY_MOD65}|2|1|25|${item.val}|${digVal56}|1|${hash40}`
      );
      assert.equal(res.success, false, `Esperada rejeição para vNF='${item.val}'`);
      assert.equal(res.code, item.expectedCode);
    }
  });
});
