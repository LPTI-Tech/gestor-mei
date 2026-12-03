"""
Suíte de Testes de RBAC do Módulo de NF-e (Etapa NFE-RBAC-03).
Valida rigorosamente:
- TESTE 1: Bloqueio de OPERATOR (HTTP 403 em todas as 8 rotas com mensagem oficial)
- TESTE 2: Acesso permitido para OWNER
- TESTE 3: Acesso permitido para ADMIN (comportamento real do enum UserRole)
- TESTE 4: CONSULTOR com vínculo permitido e sem vínculo rejeitado pelo mecanismo multiempresa
- TESTE 5: Acesso permitido para MASTER com header X-Empresa-ID
- TESTE 6: Enforcement de SEC-01 (must_change_password=True retorna 403 PASSWORD_CHANGE_REQUIRED e não é mascarado por OPERATOR)
- TESTE 7: Não autenticado retorna HTTP 401
"""

import uuid
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.database import SessionLocal
from app.models.empresa import Empresa
from app.models.user import User, UserRole
from app.models.empresa_consultor import EmpresaConsultor
from app.models.produto import Produto
from app.security import create_access_token, hash_password
from tests.conftest import assert_isolated_test_database

client = TestClient(app)

SAMPLE_XML_CONTENT = """<?xml version="1.0" encoding="UTF-8"?>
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
        <xNome>Distribuidora RBAC Teste LTDA</xNome>
        <xFant>Distribuidora RBAC</xFant>
        <enderEmit>
          <xLgr>Rua Teste</xLgr>
          <nro>100</nro>
          <UF>SP</UF>
        </enderEmit>
      </emit>
      <dest>
        <CNPJ>12345678000199</CNPJ>
        <xNome>MEI Teste RBAC</xNome>
      </dest>
      <det nItem="1">
        <prod>
          <cProd>PROD-TESTE-1</cProd>
          <cEAN>SEM GTIN</cEAN>
          <xProd>PRODUTO TESTE RBAC</xProd>
          <NCM>22021000</NCM>
          <CFOP>5102</CFOP>
          <uCom>UN</uCom>
          <qCom>1.0000</qCom>
          <vUnCom>10.0000</vUnCom>
          <vProd>10.00</vProd>
        </prod>
      </det>
      <total>
        <ICMSTot>
          <vBC>0.00</vBC>
          <vICMS>0.00</vICMS>
          <vProd>10.00</vProd>
          <vNF>10.00</vNF>
        </ICMSTot>
      </total>
    </infNFe>
  </NFe>
</nfeProc>"""


@pytest.fixture(scope="module")
def nfe_rbac_context():
    """Cria contexto isolado com Empresa e usuários fictícios exclusivos de todos os perfis."""
    assert_isolated_test_database()

    db = SessionLocal()
    uid = uuid.uuid4().hex[:10]
    cnpj_rbac = f"{uuid.uuid4().int % 10**14:014d}"
    cpf_rbac = f"{uuid.uuid4().int % 10**11:011d}"

    # 1. Cria Empresa de Teste exclusiva com CNPJ/CPF/e-mail fictícios via UUID
    empresa = Empresa(
        nome_empresarial=f"EMPRESA RBAC NFE TESTE {uid} LTDA",
        nome_fantasia=f"RBAC NFe Teste {uid}",
        cnpj=cnpj_rbac,
        cpf_proprietario=cpf_rbac,
        email=f"rbac_{uid}@example.com",
        ativo=True
    )
    db.add(empresa)
    db.commit()
    db.refresh(empresa)

    # 1.1 Cria produto base exclusivo para esta empresa de teste
    prod = Produto(
        empresa_id=empresa.id,
        nome="Produto Base RBAC",
        preco_venda=20.0,
        custo_unitario=10.0,
        quantidade_estoque=5.0,
        ativo=True
    )
    db.add(prod)
    db.commit()
    db.refresh(prod)

    # Função auxiliar para criar usuário exclusivo da execução
    def create_test_user(email, role, must_change=False, emp_id=None):
        u = User(
            email=email,
            hashed_password=hash_password("senhaTeste123"),
            nome=f"Usuario {role}",
            role=role,
            ativo=True,
            must_change_password=must_change,
            empresa_id=emp_id
        )
        db.add(u)
        db.commit()
        db.refresh(u)
        return u

    operator_user = create_test_user(f"nfe_op_{uid}@example.com", UserRole.OPERATOR, False, empresa.id)
    owner_user = create_test_user(f"nfe_owner_{uid}@example.com", UserRole.OWNER, False, empresa.id)
    admin_user = create_test_user(f"nfe_admin_{uid}@example.com", UserRole.ADMIN, False, empresa.id)
    consultor_vinculado = create_test_user(f"nfe_cons_vinc_{uid}@example.com", UserRole.CONSULTOR, False, empresa.id)
    consultor_nao_vinculado = create_test_user(f"nfe_cons_sem_{uid}@example.com", UserRole.CONSULTOR, False, None)
    master_user = create_test_user(f"nfe_master_{uid}@example.com", UserRole.MASTER, False, None)
    sec01_user = create_test_user(f"nfe_sec01_{uid}@example.com", UserRole.OPERATOR, True, empresa.id)
    sec01_owner = create_test_user(f"nfe_sec01_owner_{uid}@example.com", UserRole.OWNER, True, empresa.id)

    # Vínculo ativo para consultor vinculado
    vinc = db.query(EmpresaConsultor).filter(
        EmpresaConsultor.empresa_id == empresa.id,
        EmpresaConsultor.user_id == consultor_vinculado.id
    ).first()
    if not vinc:
        vinc = EmpresaConsultor(
            empresa_id=empresa.id,
            user_id=consultor_vinculado.id,
            ativo=True
        )
        db.add(vinc)
        db.commit()

    def make_header(user, emp_id_header=None):
        role_val = user.role.value if hasattr(user.role, "value") else str(user.role)
        token = create_access_token(data={
            "sub": user.email,
            "user_id": user.id,
            "role": role_val,
            "empresa_id": user.empresa_id
        })
        h = {"Authorization": f"Bearer {token}"}
        if emp_id_header is not None:
            h["X-Empresa-ID"] = str(emp_id_header)
        elif user.empresa_id:
            h["X-Empresa-ID"] = str(user.empresa_id)
        return h

    ctx = {
        "empresa": empresa,
        "produto": prod,
        "header_operator": make_header(operator_user),
        "header_owner": make_header(owner_user),
        "header_admin": make_header(admin_user),
        "header_consultor_vinc": make_header(consultor_vinculado, empresa.id),
        "header_consultor_sem_vinc": make_header(consultor_nao_vinculado, empresa.id),
        "header_master": make_header(master_user, empresa.id),
        "header_sec01_operator": make_header(sec01_user),
        "header_sec01_owner": make_header(sec01_owner),
    }
    db.close()
    return ctx


# ==============================================================================
# TESTE 1 — OPERATOR (Bloqueio HTTP 403 nas 8 rotas de NF-e com mensagem oficial)
# ==============================================================================

def test_1_operator_bloqueado_em_todas_as_8_rotas(nfe_rbac_context):
    """
    Garante que usuário OPERATOR receba HTTP 403 com a mensagem exata
    'Acesso não autorizado para o perfil OPERADOR.' em todas as 8 rotas de NF-e.
    """
    headers = nfe_rbac_context["header_operator"]
    msg_esperada = "Acesso não autorizado para o perfil OPERADOR."

    # Rota 1: POST /api/nfe/preview-xml
    res1 = client.post(
        "/api/nfe/preview-xml",
        data={"xml_text": SAMPLE_XML_CONTENT},
        headers=headers
    )
    assert res1.status_code == 403, f"Rota 1 falhou: {res1.text}"
    assert res1.json().get("detail") == msg_esperada

    # Rota 2: POST /api/nfe/importar
    res2 = client.post(
        "/api/nfe/importar",
        json={
            "chave_acesso": "35261012345678000190550010000001231000001234",
            "numero_nota": "123",
            "serie": "1",
            "valor_total": 10.0,
            "itens": []
        },
        headers=headers
    )
    assert res2.status_code == 403, f"Rota 2 falhou: {res2.text}"
    assert res2.json().get("detail") == msg_esperada

    # Rota 3: GET /api/nfe/historico
    res3 = client.get("/api/nfe/historico", headers=headers)
    assert res3.status_code == 403, f"Rota 3 falhou: {res3.text}"
    assert res3.json().get("detail") == msg_esperada

    # Rota 4: GET /api/nfe/historico/{nfe_id}
    res4 = client.get("/api/nfe/historico/1", headers=headers)
    assert res4.status_code == 403, f"Rota 4 falhou: {res4.text}"
    assert res4.json().get("detail") == msg_esperada

    # Rota 5: GET /api/nfe/vinculos
    res5 = client.get("/api/nfe/vinculos", headers=headers)
    assert res5.status_code == 403, f"Rota 5 falhou: {res5.text}"
    assert res5.json().get("detail") == msg_esperada

    # Rota 6: POST /api/nfe/vinculos
    res6 = client.post(
        "/api/nfe/vinculos",
        json={
            "fornecedor_cnpj": "12345678000190",
            "codigo_fornecedor": "PROD-1",
            "produto_id": 1,
            "fator_conversao": 1.0
        },
        headers=headers
    )
    assert res6.status_code == 403, f"Rota 6 falhou: {res6.text}"
    assert res6.json().get("detail") == msg_esperada

    # Rota 7: DELETE /api/nfe/vinculos/{vinculo_id}
    res7 = client.delete("/api/nfe/vinculos/1", headers=headers)
    assert res7.status_code == 403, f"Rota 7 falhou: {res7.text}"
    assert res7.json().get("detail") == msg_esperada

    # Rota 8: GET /api/nfe/{chave_acesso}/download-xml
    res8 = client.get(
        "/api/nfe/35261012345678000190550010000001231000001234/download-xml",
        headers=headers
    )
    assert res8.status_code == 403, f"Rota 8 falhou: {res8.text}"
    assert res8.json().get("detail") == msg_esperada


# ==============================================================================
# TESTE 2 — OWNER (Acesso Permitido)
# ==============================================================================

def test_2_owner_acesso_permitido(nfe_rbac_context):
    """Garante que OWNER acesse endpoints sem bloqueio RBAC."""
    headers = nfe_rbac_context["header_owner"]

    # Consulta de histórico
    res_hist = client.get("/api/nfe/historico", headers=headers)
    assert res_hist.status_code == 200

    # Consulta de vínculos De-Para
    res_vinc = client.get("/api/nfe/vinculos", headers=headers)
    assert res_vinc.status_code == 200

    # Preview XML
    res_prev = client.post(
        "/api/nfe/preview-xml",
        data={"xml_text": SAMPLE_XML_CONTENT},
        headers=headers
    )
    assert res_prev.status_code == 200
    assert res_prev.json().get("chave_acesso") == "35261012345678000190550010000001231000001234"


# ==============================================================================
# TESTE 3 — ADMIN (Comportamento Real do Enum UserRole)
# ==============================================================================

def test_3_admin_acesso_permitido(nfe_rbac_context):
    """Comprova que perfil ADMIN (alias de OWNER) tem acesso permitido."""
    headers = nfe_rbac_context["header_admin"]

    res_hist = client.get("/api/nfe/historico", headers=headers)
    assert res_hist.status_code == 200

    res_prev = client.post(
        "/api/nfe/preview-xml",
        data={"xml_text": SAMPLE_XML_CONTENT},
        headers=headers
    )
    assert res_prev.status_code == 200


# ==============================================================================
# TESTE 4 — CONSULTOR (Com Vínculo vs Sem Vínculo)
# ==============================================================================

def test_4_consultor_com_e_sem_vinculo(nfe_rbac_context):
    """
    Valida:
    - CONSULTOR com vínculo ativo -> HTTP 200 permitido
    - CONSULTOR sem vínculo ativo -> HTTP 403 rejeição padrão multiempresa
    """
    # 1. Com vínculo ativo
    headers_vinc = nfe_rbac_context["header_consultor_vinc"]
    res_ok = client.get("/api/nfe/historico", headers=headers_vinc)
    assert res_ok.status_code == 200

    # 2. Sem vínculo ativo
    headers_sem = nfe_rbac_context["header_consultor_sem_vinc"]
    res_bloq = client.get("/api/nfe/historico", headers=headers_sem)
    assert res_bloq.status_code == 403
    assert "Consultor não possui autorização para acessar esta empresa" in res_bloq.json().get("detail", "")


# ==============================================================================
# TESTE 5 — MASTER (Acesso Permitido mantendo seleção correta da empresa)
# ==============================================================================

def test_5_master_acesso_permitido(nfe_rbac_context):
    """Valida acesso do perfil MASTER informando X-Empresa-ID."""
    headers = nfe_rbac_context["header_master"]

    res = client.get("/api/nfe/historico", headers=headers)
    assert res.status_code == 200

    res_vinc = client.get("/api/nfe/vinculos", headers=headers)
    assert res_vinc.status_code == 200


# ==============================================================================
# TESTE 6 — SEC-01 (must_change_password=True retorna 403 PASSWORD_CHANGE_REQUIRED)
# ==============================================================================

def test_6_sec01_troca_obrigatoria_senha_nao_mascarada(nfe_rbac_context):
    """
    OBRIGATÓRIO: Garante que usuário com must_change_password=True receba
    HTTP 403 'PASSWORD_CHANGE_REQUIRED' e comprove que o bloqueio de OPERATOR
    não mascara a SEC-01 (a troca de senha é avaliada previamente).
    """
    # 1. OWNER com must_change_password=True
    headers_owner_sec01 = nfe_rbac_context["header_sec01_owner"]
    res_owner = client.get("/api/nfe/historico", headers=headers_owner_sec01)
    assert res_owner.status_code == 403
    assert res_owner.json().get("detail") == "PASSWORD_CHANGE_REQUIRED"

    # 2. OPERATOR com must_change_password=True (deve disparar SEC-01 antes do RBAC)
    headers_op_sec01 = nfe_rbac_context["header_sec01_operator"]
    res_op = client.get("/api/nfe/historico", headers=headers_op_sec01)
    assert res_op.status_code == 403
    assert res_op.json().get("detail") == "PASSWORD_CHANGE_REQUIRED", (
        f"SEC-01 foi mascarada por outra validação: {res_op.json()}"
    )


# ==============================================================================
# TESTE 7 — NÃO AUTENTICADO (Requisição sem JWT retorna HTTP 401)
# ==============================================================================

def test_7_requisicao_sem_jwt_retorna_401():
    """Garante preservação integral do JWT (sem token retorna HTTP 401)."""
    res1 = client.get("/api/nfe/historico")
    assert res1.status_code == 401
    assert "Autenticação necessária" in res1.json().get("detail", "")

    res2 = client.post("/api/nfe/preview-xml", data={"xml_text": SAMPLE_XML_CONTENT})
    assert res2.status_code == 401
