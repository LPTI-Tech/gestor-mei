/// <reference types="node" />
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type * as XmlKeyExtractorModule from '../xmlKeyExtractor';

let xmlKeyExtractor: typeof XmlKeyExtractorModule;

const SAMPLE_XML_INF_NFE = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">
  <NFe>
    <infNFe Id="NFe35261012345678000190650010000001231123456788" versao="4.00">
      <ide><nNF>123</nNF></ide>
    </infNFe>
  </NFe>
</nfeProc>`;

const SAMPLE_XML_CH_NFE = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">
  <protNFe>
    <infProt>
      <chNFe>35261012345678000190650010000001231123456788</chNFe>
    </infProt>
  </protNFe>
</nfeProc>`;

describe('MOBILE-QR-03-A: Testes do Extrator de Chave XML e Conciliação', () => {
  before(async () => {
    xmlKeyExtractor = (await import(
      new URL('../xmlKeyExtractor.ts', import.meta.url).href
    )) as typeof XmlKeyExtractorModule;
  });

  it('1. Extrai chave de acesso com sucesso da tag infNFe Id', () => {
    const res = xmlKeyExtractor.extractKeyFromXmlContent(SAMPLE_XML_INF_NFE);
    assert.equal(res.extracted, true);
    assert.equal(res.xmlKey, '35261012345678000190650010000001231123456788');
  });

  it('2. Extrai chave de acesso com sucesso da tag chNFe', () => {
    const res = xmlKeyExtractor.extractKeyFromXmlContent(SAMPLE_XML_CH_NFE);
    assert.equal(res.extracted, true);
    assert.equal(res.xmlKey, '35261012345678000190650010000001231123456788');
  });

  it('3. Falha ao extrair quando XML não possui chave de acesso de 44 dígitos', () => {
    const res = xmlKeyExtractor.extractKeyFromXmlContent('<xml><outro>sem_chave</outro></xml>');
    assert.equal(res.extracted, false);
    assert.ok(res.errorMessage);
  });

  it('4. Falha ao extrair quando conteúdo é vazio', () => {
    const res = xmlKeyExtractor.extractKeyFromXmlContent('');
    assert.equal(res.extracted, false);
    assert.ok(res.errorMessage);
  });

  it('5. Conciliação QR x XML bem-sucedida quando as chaves são idênticas', () => {
    const qrKey = '35261012345678000190650010000001231123456788';
    const xmlKey = '35261012345678000190650010000001231123456788';
    const res = xmlKeyExtractor.conciliateQrWithXmlKey(qrKey, xmlKey);
    assert.equal(res.conciliated, true);
    assert.equal(res.qrKey, qrKey);
    assert.equal(res.xmlKey, xmlKey);
    assert.equal(res.errorMessage, undefined);
  });

  it('6. Conciliação QR x XML bloqueia e exibe mensagem oficial quando as chaves divergem', () => {
    const qrKey = '35261012345678000190650010000001231123456788';
    const xmlKey = '35261012345678000190650010000001231123456780'; // chave diferente
    const res = xmlKeyExtractor.conciliateQrWithXmlKey(qrKey, xmlKey);
    assert.equal(res.conciliated, false);
    assert.equal(res.errorMessage, xmlKeyExtractor.MISMATCH_ERROR_MESSAGE);
    assert.equal(
      res.errorMessage,
      'O arquivo XML selecionado não corresponde ao cupom fiscal escaneado.'
    );
  });

  it('7. Extrai chave de acesso com sucesso da tag <nfe:chNFe> com prefixo de namespace', () => {
    const namespacedXml = `<?xml version="1.0" encoding="UTF-8"?>
<nfe:nfeProc versao="4.00" xmlns:nfe="http://www.portalfiscal.inf.br/nfe">
  <nfe:protNFe>
    <nfe:infProt>
      <nfe:chNFe>35261012345678000190650010000001231123456788</nfe:chNFe>
    </nfe:infProt>
  </nfe:protNFe>
</nfe:nfeProc>`;
    const res = xmlKeyExtractor.extractKeyFromXmlContent(namespacedXml);
    assert.equal(res.extracted, true);
    assert.equal(res.xmlKey, '35261012345678000190650010000001231123456788');
  });

  it('8. Bloqueia extração quando infNFe Id e chNFe divergem no mesmo XML', () => {
    const conflictingXml = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">
  <NFe>
    <infNFe Id="NFe35261012345678000190650010000001231123456788" versao="4.00" />
  </NFe>
  <protNFe>
    <infProt>
      <chNFe>35261012345678000190650010000009991123456781</chNFe>
    </infProt>
  </protNFe>
</nfeProc>`;
    const res = xmlKeyExtractor.extractKeyFromXmlContent(conflictingXml);
    assert.equal(res.extracted, false);
    assert.equal(res.errorMessage, xmlKeyExtractor.XML_IDENTIFIER_DIVERGENCE_MESSAGE);
  });
});
