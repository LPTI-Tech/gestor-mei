/// <reference types="node" />
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type * as EndpointsModule from '../contracts/endpoints';
import type * as LimitsModule from '../contracts/limits';

let endpoints: typeof EndpointsModule;
let limits: typeof LimitsModule;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const featureRoot = path.resolve(__dirname, '..');

describe('MOBILE-NFE-05-A: Contratos Estáticos e Integridade Estrutural NF-e', () => {
  before(async () => {
    endpoints = (await import(
      new URL('../contracts/endpoints.ts', import.meta.url).href
    )) as typeof EndpointsModule;
    limits = (await import(
      new URL('../contracts/limits.ts', import.meta.url).href
    )) as typeof LimitsModule;
  });

  it('1. Endpoints NF-e correspondem exatamente às rotas backend em /api/nfe/*', () => {
    assert.equal(endpoints.NFE_ENDPOINTS.PREVIEW_XML, '/api/nfe/preview-xml');
    assert.equal(endpoints.NFE_ENDPOINTS.IMPORTAR, '/api/nfe/importar');
    assert.equal(endpoints.NFE_ENDPOINTS.HISTORICO, '/api/nfe/historico');
    assert.equal(endpoints.NFE_ENDPOINTS.HISTORICO_DETALHE(42), '/api/nfe/historico/42');
    assert.equal(endpoints.NFE_ENDPOINTS.VINCULOS, '/api/nfe/vinculos');
    assert.equal(endpoints.NFE_ENDPOINTS.VINCULO_DETALHE(7), '/api/nfe/vinculos/7');
    assert.equal(
      endpoints.NFE_ENDPOINTS.DOWNLOAD_XML(' 35261012345678000190550010000001231000001234 '),
      '/api/nfe/35261012345678000190550010000001231000001234/download-xml'
    );

    assert.deepEqual(endpoints.NFE_PREVIEW_FORM_FIELDS, {
      FILE: 'file',
      XML_TEXT: 'xml_text',
    });
  });

  it('2. Limites e constantes contratuais possuem valores consistentes com o backend', () => {
    assert.equal(limits.NFE_MAX_XML_SIZE_MB, 5);
    assert.equal(limits.NFE_MAX_XML_SIZE_BYTES, 5 * 1024 * 1024);
    assert.equal(
      limits.NFE_MAX_XML_SIZE_BYTES / (1024 * 1024),
      limits.NFE_MAX_XML_SIZE_MB
    );
    assert.deepEqual([...limits.NFE_ALLOWED_XML_EXTENSIONS], ['.xml']);
    assert.equal(limits.NFE_XML_MEDIA_TYPE, 'application/xml');
    assert.equal(limits.NFE_PREVIEW_RATE_LIMIT, '30/minute');
    assert.equal(limits.NFE_DEFAULT_FATOR_CONVERSAO, 1.0);
  });

  it('3. Estados de vínculo De-Para correspondem aos valores documentados no backend', () => {
    assert.deepEqual(limits.NFE_STATUS_VINCULO, {
      VINCULADO: 'VINCULADO',
      SUGESTAO: 'SUGESTAO',
      PENDENTE: 'PENDENTE',
    });
  });

  it('4. Estrutura mínima respeitada: sem barrel exports, sem nfeService.ts, sem comunicação HTTP e sem duplicação de ApiError', () => {
    assert.equal(fs.existsSync(path.join(featureRoot, 'index.ts')), false);
    assert.equal(fs.existsSync(path.join(featureRoot, 'types', 'index.ts')), false);
    assert.equal(fs.existsSync(path.join(featureRoot, 'contracts', 'index.ts')), false);
    assert.equal(fs.existsSync(path.join(featureRoot, 'nfeService.ts')), false);
    assert.equal(fs.existsSync(path.join(featureRoot, 'services')), false);

    const dirs = ['contracts', 'types'] as const;
    const forbiddenPatterns = [
      /\baxios\b/,
      /\bFormData\b/,
      /\bfrom\s+['"][^'"]*services\/api['"]/,
      /\bimport\s*\([^)]*services\/api/,
      /\binterface\s+(ApiError|ApiErrorResponse|NfeApiError|BaseApiError|RequestError)\b/,
      /\btype\s+(ApiError|ApiErrorResponse|NfeApiError|BaseApiError|RequestError)\b/,
    ];

    for (const dir of dirs) {
      const fullDir = path.join(featureRoot, dir);
      const files = fs.readdirSync(fullDir).filter((f: string) => f.endsWith('.ts'));
      assert.ok(files.length > 0, `Diretório ${dir} não pode estar vazio`);

      for (const file of files) {
        const content = fs.readFileSync(path.join(fullDir, file), 'utf8');
        for (const pattern of forbiddenPatterns) {
          assert.equal(
            pattern.test(content),
            false,
            `Padrão proibido ${pattern} encontrado em ${dir}/${file}`
          );
        }
      }
    }
  });
});
