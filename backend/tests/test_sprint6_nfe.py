import pytest
from fastapi.testclient import TestClient
from app.main import app
from app.services.nfe_parser import parse_nfe_xml, NfeParserError

client = TestClient(app)

SAMPLE_NFE_XML = """<?xml version="1.0" encoding="UTF-8"?>
<nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">
  <NFe>
    <infNFe Id="NFe35261012345678000190550010000001231000001234" versao="4.00">
      <ide>
        <cUF>35</cUF>
        <cNF>00000123</cNF>
        <natOp>VENDA DE MERCADORIA</natOp>
        <mod>55</mod>
        <serie>1</serie>
        <nNF>123</nNF>
        <dhEmi>2026-10-25T14:30:00-03:00</dhEmi>
        <tpNF>1</tpNF>
      </ide>
      <emit>
        <CNPJ>12345678000190</CNPJ>
        <xNome>Distribuidora de Bebidas Brasil LTDA</xNome>
        <xFant>Bebidas Brasil</xFant>
        <enderEmit>
          <xLgr>Rua dos Fornecedores</xLgr>
          <nro>1000</nro>
          <UF>SP</UF>
        </enderEmit>
        <IE>123456789</IE>
      </emit>
      <dest>
        <CNPJ>12345678000199</CNPJ>
        <xNome>MEI Lanchonete do Pastel</xNome>
      </dest>
      <det nItem="1">
        <prod>
          <cProd>CX-COCA-12</cProd>
          <cEAN>7891234567890</cEAN>
          <xProd>COCA COLA LATA 350ML CX 12</xProd>
          <NCM>22021000</NCM>
          <CFOP>5102</CFOP>
          <uCom>CX</uCom>
          <qCom>5.0000</qCom>
          <vUnCom>48.0000</vUnCom>
          <vProd>240.00</vProd>
        </prod>
      </det>
      <det nItem="2">
        <prod>
          <cProd>BISCOITO-1</cProd>
          <cEAN>SEM GTIN</cEAN>
          <xProd>BISCOITO WAFER CHOCOLATE 140G</xProd>
          <NCM>19053200</NCM>
          <CFOP>5102</CFOP>
          <uCom>UN</uCom>
          <qCom>10.0000</qCom>
          <vUnCom>3.5000</vUnCom>
          <vProd>35.00</vProd>
        </prod>
      </det>
      <total>
        <ICMSTot>
          <vBC>0.00</vBC>
          <vICMS>0.00</vICMS>
          <vProd>275.00</vProd>
          <vNF>275.00</vNF>
        </ICMSTot>
      </total>
    </infNFe>
  </NFe>
</nfeProc>"""


@pytest.fixture(scope="session")
def auth_headers():
    import uuid
    from app.database import SessionLocal
    from app.models.user import User, UserRole
    from app.models.empresa import Empresa
    from app.models.produto import Produto
    from app.security import hash_password
    from tests.conftest import assert_isolated_test_database

    assert_isolated_test_database()

    uid = uuid.uuid4().hex[:10]
    cnpj_sprint6 = f"{uuid.uuid4().int % 10**14:014d}"
    cpf_sprint6 = f"{uuid.uuid4().int % 10**11:011d}"
    admin_email = f"sprint6_admin_{uid}@example.com"
    admin_pass = "SenhaTesteSprint6!123"

    db = SessionLocal()
    try:
        empresa = Empresa(
            nome_empresarial=f"EMPRESA SPRINT6 TESTE {uid} LTDA MEI",
            nome_fantasia=f"Empresa Sprint6 Teste {uid}",
            cnpj=cnpj_sprint6,
            cpf_proprietario=cpf_sprint6,
            email=f"sprint6_{uid}@example.com",
            ativo=True,
        )
        db.add(empresa)
        db.commit()
        db.refresh(empresa)

        admin_u = User(
            empresa_id=empresa.id,
            nome="Administrador Teste",
            email=admin_email,
            hashed_password=hash_password(admin_pass),
            role=UserRole.ADMIN,
            must_change_password=False,
            ativo=True,
        )
        db.add(admin_u)
        db.commit()

        p1 = Produto(
            empresa_id=empresa.id,
            nome="COCA COLA LATA 350ML",
            preco_venda=5.0,
            custo_unitario=3.0,
            quantidade_estoque=10.0,
            ativo=True,
        )
        p2 = Produto(
            empresa_id=empresa.id,
            nome="BISCOITO WAFER CHOCOLATE 140G",
            preco_venda=4.0,
            custo_unitario=2.0,
            quantidade_estoque=10.0,
            ativo=True,
        )
        db.add_all([p1, p2])
        db.commit()
        empresa_id_criada = empresa.id
    finally:
        db.close()

    response = client.post(
        "/api/auth/login",
        json={"email": admin_email, "password": admin_pass},
    )
    assert response.status_code == 200, f"Login failed: {response.text}"
    token = response.json()["access_token"]
    return {
        "Authorization": f"Bearer {token}",
        "X-Empresa-ID": str(empresa_id_criada),
    }


def test_1_nfe_parser_sucesso():
    """Valida o parser isolado de XML de NF-e v4.00 com namespace SEFAZ."""
    parsed = parse_nfe_xml(SAMPLE_NFE_XML)
    assert parsed["chave_acesso"] == "35261012345678000190550010000001231000001234"
    assert parsed["numero_nota"] == "123"
    assert parsed["serie"] == "1"
    assert parsed["valor_total"] == 275.00
    assert parsed["fornecedor"]["cnpj"] == "12345678000190"
    assert parsed["fornecedor"]["nome"] == "Distribuidora de Bebidas Brasil LTDA"
    assert parsed["fornecedor"]["nome_fantasia"] == "Bebidas Brasil"
    assert parsed["fornecedor"]["uf"] == "SP"

    # Itens
    itens = parsed["itens"]
    assert len(itens) == 2

    item1 = itens[0]
    assert item1["numero_item"] == 1
    assert item1["codigo_fornecedor"] == "CX-COCA-12"
    assert item1["unidade_comercial"] == "CX"
    assert item1["quantidade_comercial"] == 5.0
    assert item1["valor_unitario"] == 48.0
    assert item1["valor_total"] == 240.0
    assert item1["ean"] == "7891234567890"

    item2 = itens[1]
    assert item2["numero_item"] == 2
    assert item2["codigo_fornecedor"] == "BISCOITO-1"
    assert item2["unidade_comercial"] == "UN"
    assert item2["quantidade_comercial"] == 10.0
    assert item2["ean"] is None  # 'SEM GTIN' deve ser sanitizado para None


def test_2_nfe_parser_xml_invalido():
    """Valida que XMLs inválidos ou não-NFe levantam erro apropriado."""
    with pytest.raises(NfeParserError):
        parse_nfe_xml("<invalid>xml</invalid>")

    with pytest.raises(NfeParserError):
        parse_nfe_xml("não é um xml")


def test_3_api_preview_xml(auth_headers):
    """Testa o endpoint de pré-visualização de NF-e via upload/texto."""
    res = client.post(
        "/api/nfe/preview-xml",
        data={"xml_text": SAMPLE_NFE_XML},
        headers=auth_headers,
    )
    assert res.status_code == 200, res.text
    data = res.json()

    assert data["chave_acesso"] == "35261012345678000190550010000001231000001234"
    assert data["numero_nota"] == "123"
    assert data["total_itens"] == 2
    assert len(data["itens"]) == 2
    assert data["fornecedor"]["cnpj"] == "12345678000190"


def test_4_crud_vinculo_e_conversao_fator(auth_headers):
    """
    Testa o fluxo completo de De-Para e Fator de Conversão:
    1. Vincula CX-COCA-12 ao produto 1 com fator de conversão 12.0
    2. Consulta os vínculos
    3. Roda o preview novamente e confirma que o item foi identificado como VINCULADO
       com quantidade calculada em 60 unidades e custo R$ 4,00.
    """
    # 1. Obtém lista de produtos existentes para vincular
    res_prod = client.get("/api/produtos?apenas_ativos=true", headers=auth_headers)
    assert res_prod.status_code == 200
    produtos = res_prod.json()
    assert len(produtos) > 0
    prod_alvo = produtos[0]

    # 2. Cria vínculo com fator de conversão 12.0 (1 caixa = 12 unidades)
    payload_vinculo = {
        "fornecedor_cnpj": "12345678000190",
        "fornecedor_nome": "Distribuidora de Bebidas Brasil LTDA",
        "codigo_fornecedor": "CX-COCA-12",
        "descricao_fornecedor": "COCA COLA LATA 350ML CX 12",
        "ean_fornecedor": "7891234567890",
        "produto_id": prod_alvo["id"],
        "fator_conversao": 12.0
    }
    res_create = client.post("/api/nfe/vinculos", json=payload_vinculo, headers=auth_headers)
    assert res_create.status_code == 201, res_create.text
    vinculo_criado = res_create.json()
    assert vinculo_criado["codigo_fornecedor"] == "CX-COCA-12"
    assert vinculo_criado["fator_conversao"] == 12.0
    assert vinculo_criado["produto_nome"] == prod_alvo["nome"]
    vinculo_id = vinculo_criado["id"]

    # 3. Lista vínculos
    res_list = client.get("/api/nfe/vinculos", headers=auth_headers)
    assert res_list.status_code == 200
    lista_vinculos = res_list.json()
    assert any(v["id"] == vinculo_id for v in lista_vinculos)

    # 4. Roda novamente o preview de XML e valida conversão de unidades
    res_preview = client.post(
        "/api/nfe/preview-xml",
        data={"xml_text": SAMPLE_NFE_XML},
        headers=auth_headers,
    )
    assert res_preview.status_code == 200
    preview_data = res_preview.json()

    # O primeiro item deve agora estar VINCULADO
    item1 = preview_data["itens"][0]
    assert item1["codigo_fornecedor"] == "CX-COCA-12"
    assert item1["status_vinculo"] == "VINCULADO"
    assert item1["produto_id_vinculado"] == prod_alvo["id"]
    assert item1["fator_conversao"] == 12.0
    # 5 caixas * 12 unidades = 60 unidades no estoque
    assert item1["quantidade_estoque_entrada"] == 60.0
    # R$ 48,00 / 12 = R$ 4,00 custo unitário
    assert item1["custo_unitario_calculado"] == 4.0

    # 5. Exclui o vínculo criado para limpeza
    res_del = client.delete(f"/api/nfe/vinculos/{vinculo_id}", headers=auth_headers)
    assert res_del.status_code == 204


def test_5_importar_nfe_sucesso(auth_headers):
    """
    Valida a efetivação completa da importação de XML NF-e (Sprint 6 Fase 2):
    1. Executa POST /api/nfe/importar com dois itens.
    2. Valida incremento do estoque físico (com fator de conversão).
    3. Valida atualização do custo unitário.
    4. Valida criação do registro de movimentação de estoque (Tipo: ENTRADA, Motivo: Importação XML NF-e).
    5. Valida inserção na tabela de histórico de NF-e importadas.
    """
    res_prod = client.get("/api/produtos?apenas_ativos=true", headers=auth_headers)
    assert res_prod.status_code == 200
    produtos = res_prod.json()
    assert len(produtos) >= 2, "Requer pelo menos 2 produtos cadastrados para teste"
    prod1 = produtos[0]
    prod2 = produtos[1]

    qtd_ant_1 = prod1.get("quantidade_estoque", 0.0) or 0.0
    qtd_ant_2 = prod2.get("quantidade_estoque", 0.0) or 0.0

    chave_teste = "35261012345678000190550010000001231000001234"

    # Limpeza prévia filtrada estritamente pela empresa isolada do teste
    from app.database import SessionLocal
    from app.models.nfe import NfeImportada
    empresa_id_teste = int(auth_headers["X-Empresa-ID"])
    db = SessionLocal()
    try:
        previas = (
            db.query(NfeImportada)
            .filter(
                NfeImportada.empresa_id == empresa_id_teste,
                NfeImportada.chave_acesso == chave_teste,
            )
            .all()
        )
        for p in previas:
            db.delete(p)
        db.commit()
    finally:
        db.close()

    # 0. Realiza preview do XML para obter preview_id e xml_sha256
    res_prev = client.post(
        "/api/nfe/preview-xml",
        data={"xml_text": SAMPLE_NFE_XML},
        headers=auth_headers,
    )
    assert res_prev.status_code == 200, res_prev.text
    prev_data = res_prev.json()
    assert prev_data["preview_id"] is not None
    assert prev_data["xml_sha256"] is not None

    payload_import = {
        "preview_id": prev_data["preview_id"],
        "xml_sha256": prev_data["xml_sha256"],
        "itens": [
            {
                "numero_item": 1,
                "produto_id": prod1["id"],
                "fator_conversao": 12.0,  # 5 cx * 12 = 60 unidades, custo = 48 / 12 = 4.00
                "atualizar_custo": True,
                "atualizar_vinculo": True,
            },
            {
                "numero_item": 2,
                "produto_id": prod2["id"],
                "fator_conversao": 1.0,   # 10 * 1 = 10 unidades, custo = 3.50
                "atualizar_custo": True,
                "atualizar_vinculo": True,
            }
        ],
        "observacao": "Importação oficial de estoque via XML - Sprint 6 Fase 2"
    }

    res_import = client.post("/api/nfe/importar", json=payload_import, headers=auth_headers)
    assert res_import.status_code == 201, res_import.text
    import_res = res_import.json()
    assert import_res["sucesso"] is True
    assert import_res["total_itens_processados"] == 2
    assert import_res["chave_acesso"] == chave_teste

    # 1. Verifica produto 1 atualizado (estoque +60, custo = 4.0)
    res_p1 = client.get(f"/api/produtos/{prod1['id']}", headers=auth_headers)
    assert res_p1.status_code == 200
    p1 = res_p1.json()
    assert p1["quantidade_estoque"] == round(qtd_ant_1 + 60.0, 4)
    assert p1["custo_unitario"] == 4.00

    # 2. Verifica produto 2 atualizado (estoque +10, custo = 3.5)
    res_p2 = client.get(f"/api/produtos/{prod2['id']}", headers=auth_headers)
    assert res_p2.status_code == 200
    p2 = res_p2.json()
    assert p2["quantidade_estoque"] == round(qtd_ant_2 + 10.0, 4)
    assert p2["custo_unitario"] == 3.50

    # 3. Verifica movimentações de estoque registradas
    res_mov = client.get("/api/estoque/movimentacoes", headers=auth_headers)
    assert res_mov.status_code == 200
    movs = res_mov.json()
    nfe_movs = [m for m in movs if m.get("motivo") == "Importação XML NF-e"]
    assert len(nfe_movs) >= 2

    # Valida requisitos da movimentação: Tipo ENTRADA, Fornecedor e Chave na observação
    sample_mov = nfe_movs[0]
    assert sample_mov["tipo"] == "ENTRADA"
    assert "Distribuidora de Bebidas Brasil LTDA" in sample_mov["observacao"]
    assert chave_teste in sample_mov["observacao"]
    assert "NF-e: 123" in sample_mov["observacao"]


def test_6_impedir_importacao_duplicada(auth_headers):
    """Valida o impedimento de importação em duplicidade da mesma nota fiscal (mesma chave de acesso)."""
    res_prod = client.get("/api/produtos?apenas_ativos=true", headers=auth_headers)
    assert res_prod.status_code == 200
    prod_alvo = res_prod.json()[0]

    # Preview da mesma nota já importada retorna preview_id=None e ja_importada=True
    res_prev = client.post(
        "/api/nfe/preview-xml",
        data={"xml_text": SAMPLE_NFE_XML},
        headers=auth_headers,
    )
    assert res_prev.status_code == 200
    assert res_prev.json()["ja_importada"] is True
    assert res_prev.json()["preview_id"] is None

    # Tentativa de reutilizar o preview anterior ou novo payload na mesma chave é bloqueada com 409
    import hashlib
    import uuid
    from datetime import datetime, timedelta
    from app.database import SessionLocal
    from app.models.nfe import NfePreview
    from app.services.storage_service import storage_service

    empresa_id_teste = int(auth_headers["X-Empresa-ID"])
    xml_bytes = SAMPLE_NFE_XML.encode("utf-8")
    sha = hashlib.sha256(xml_bytes).hexdigest()
    preview_id_dup = str(uuid.uuid4())
    storage_path = storage_service.save_nfe_staging_xml(empresa_id_teste, preview_id_dup, xml_bytes)
    db = SessionLocal()
    try:
        user_row = db.query(NfePreview).filter(NfePreview.empresa_id == empresa_id_teste).first()
        usuario_id = user_row.usuario_id if user_row else 1
        db.add(
            NfePreview(
                id=preview_id_dup,
                empresa_id=empresa_id_teste,
                usuario_id=usuario_id,
                chave_acesso="35261012345678000190550010000001231000001234",
                xml_sha256=sha,
                storage_path=storage_path,
                total_itens=2,
                status="PENDENTE",
                expires_at=datetime.utcnow() + timedelta(hours=2),
            )
        )
        db.commit()
    finally:
        db.close()

    payload_duplicado = {
        "preview_id": preview_id_dup,
        "xml_sha256": sha,
        "itens": [
            {"numero_item": 1, "produto_id": prod_alvo["id"], "fator_conversao": 1.0},
            {"numero_item": 2, "produto_id": prod_alvo["id"], "fator_conversao": 1.0},
        ],
    }

    res = client.post("/api/nfe/importar", json=payload_duplicado, headers=auth_headers)
    assert res.status_code == 409
    assert "já foi importada anteriormente" in res.json()["detail"]


def test_7_historico_nfe_e_detalhes(auth_headers):
    """Valida a consulta ao histórico de notas importadas e seus detalhes com itens."""
    res_hist = client.get("/api/nfe/historico", headers=auth_headers)
    assert res_hist.status_code == 200, res_hist.text
    historico = res_hist.json()
    assert len(historico) > 0

    chave_teste = "35261012345678000190550010000001231000001234"
    nota = next((n for n in historico if n["chave_acesso"] == chave_teste), None)
    assert nota is not None
    assert nota["numero_nota"] == "123"
    assert nota["fornecedor_nome"] == "Distribuidora de Bebidas Brasil LTDA"
    assert nota["total_itens"] == 2

    # Consulta detalhes da nota com seus itens
    res_det = client.get(f"/api/nfe/historico/{nota['id']}", headers=auth_headers)
    assert res_det.status_code == 200
    detalhes = res_det.json()
    assert detalhes["id"] == nota["id"]
    assert len(detalhes["itens"]) == 2

    item_coca = next((it for it in detalhes["itens"] if it["codigo_fornecedor"] == "CX-COCA-12"), None)
    assert item_coca is not None
    assert item_coca["fator_conversao"] == 12.0
    assert item_coca["quantidade_entrada"] == 60.0
    assert item_coca["custo_unitario_calculado"] == 4.0


def test_8_preview_detecta_nota_ja_importada(auth_headers):
    """Valida que o preview identifica visualmente quando uma nota fiscal já foi importada."""
    res_prev = client.post(
        "/api/nfe/preview-xml",
        data={"xml_text": SAMPLE_NFE_XML},
        headers=auth_headers,
    )
    assert res_prev.status_code == 200
    prev_data = res_prev.json()
    assert prev_data["ja_importada"] is True
    assert prev_data["data_importacao_previa"] is not None
