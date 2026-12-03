"""
Suíte Complementar de Segurança Fiscal & Storage (SEC-NFE-01).

Cobertura com dados 100% fictícios:
- RBAC complementar (MASTER sem X-Empresa-ID -> 400; OWNER em download-xml legítimo -> 200)
- IDOR / BOLA cross-tenant (Empresa B não acessa XML, histórico ou vínculos da Empresa A)
- Validação sintática de chave NF-e (44 dígitos numéricos) e remoção de fallback global
- Path Traversal completo em LocalStorageProvider (incluindo symlinks) e CloudflareR2Provider
- Regressão em runtime dos consumidores de storage_service.py (comprovantes, logos, produtos)
"""

import os
import uuid
import tempfile
from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from sqlalchemy.engine.url import make_url

from app.main import app
from app.database import SessionLocal
from app.models.empresa import Empresa
from app.models.user import User, UserRole
from app.models.produto import Produto
from app.models.nfe import NfeImportada, ProdutoVinculoXML
from app.security import create_access_token, hash_password
from app.services.storage_service import (
    LocalStorageProvider,
    CloudflareR2Provider,
    StorageService,
    storage_service,
)
from tests.conftest import assert_isolated_test_database, validate_isolated_test_database

client = TestClient(app)

CHAVE_A = "35261111111111000101550010000009011000009011"
XML_CONTEUDO_A = b"""<?xml version="1.0" encoding="UTF-8"?>
<nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">
  <NFe>
    <infNFe Id="NFe35261111111111000101550010000009011000009011" versao="4.00">
      <ide><nNF>901</nNF></ide>
    </infNFe>
  </NFe>
</nfeProc>"""


def _make_auth_header(user: User, emp_id_header=None) -> dict:
    role_val = user.role.value if hasattr(user.role, "value") else str(user.role)
    token = create_access_token(
        data={
            "sub": user.email,
            "user_id": user.id,
            "role": role_val,
            "empresa_id": user.empresa_id,
        }
    )
    headers = {"Authorization": f"Bearer {token}"}
    if emp_id_header is not None:
        headers["X-Empresa-ID"] = str(emp_id_header)
    return headers


@pytest.fixture(scope="module")
def multi_tenant_sec_context():
    """Cria Empresa A, Empresa B, proprietários, MASTER, produtos, NF-e e vínculo fictícios."""
    assert_isolated_test_database()
    db = SessionLocal()
    uid = uuid.uuid4().hex[:10]
    cnpj_a = f"{uuid.uuid4().int % 10**14:014d}"
    cpf_a = f"{uuid.uuid4().int % 10**11:011d}"
    cnpj_b = f"{uuid.uuid4().int % 10**14:014d}"
    cpf_b = f"{uuid.uuid4().int % 10**11:011d}"

    empresa_a = Empresa(
        nome_empresarial=f"EMPRESA FICTICIA ALFA {uid} LTDA",
        nome_fantasia="Alfa Comercio Teste",
        cnpj=cnpj_a,
        cpf_proprietario=cpf_a,
        email=f"alfa_{uid}@example.com",
        ativo=True,
    )
    empresa_b = Empresa(
        nome_empresarial=f"EMPRESA FICTICIA BETA {uid} LTDA",
        nome_fantasia="Beta Comercio Teste",
        cnpj=cnpj_b,
        cpf_proprietario=cpf_b,
        email=f"beta_{uid}@example.com",
        ativo=True,
    )
    db.add_all([empresa_a, empresa_b])
    db.commit()
    db.refresh(empresa_a)
    db.refresh(empresa_b)

    owner_a = User(
        email=f"sec_owner_a_{uid}@example.com",
        hashed_password=hash_password("SenhaFicticiaA1!"),
        nome="Proprietario Alfa Teste",
        role=UserRole.OWNER,
        ativo=True,
        must_change_password=False,
        empresa_id=empresa_a.id,
    )
    owner_b = User(
        email=f"sec_owner_b_{uid}@example.com",
        hashed_password=hash_password("SenhaFicticiaB1!"),
        nome="Proprietario Beta Teste",
        role=UserRole.OWNER,
        ativo=True,
        must_change_password=False,
        empresa_id=empresa_b.id,
    )
    master_u = User(
        email=f"sec_master_{uid}@example.com",
        hashed_password=hash_password("SenhaFicticiaM1!"),
        nome="Administrador Plataforma Teste",
        role=UserRole.MASTER,
        ativo=True,
        must_change_password=False,
        empresa_id=None,
    )
    db.add_all([owner_a, owner_b, master_u])
    db.commit()
    db.refresh(owner_a)
    db.refresh(owner_b)
    db.refresh(master_u)

    prod_a = Produto(
        empresa_id=empresa_a.id,
        nome="Produto Ficticio Alfa",
        preco_venda=25.0,
        custo_unitario=12.0,
        quantidade_estoque=10.0,
        ativo=True,
    )
    db.add(prod_a)
    db.commit()
    db.refresh(prod_a)

    nfe_a = NfeImportada(
        empresa_id=empresa_a.id,
        chave_acesso=CHAVE_A,
        numero_nota="901",
        serie="1",
        data_emissao="2026-11-01",
        valor_total=120.0,
        fornecedor_cnpj="33333333000103",
        fornecedor_nome="Fornecedor Ficticio Gama",
        fornecedor_uf="SP",
        total_itens=1,
        usuario_id=owner_a.id,
        origem="XML_NFE",
    )
    db.add(nfe_a)
    db.commit()
    db.refresh(nfe_a)

    vinculo_a = ProdutoVinculoXML(
        empresa_id=empresa_a.id,
        fornecedor_cnpj="33333333000103",
        fornecedor_nome="Fornecedor Ficticio Gama",
        codigo_fornecedor=f"FORN-A-{uid}",
        descricao_fornecedor="Item Ficticio Alfa",
        produto_id=prod_a.id,
        fator_conversao=1.0,
    )
    db.add(vinculo_a)
    db.commit()
    db.refresh(vinculo_a)

    ctx = {
        "empresa_a_id": empresa_a.id,
        "empresa_b_id": empresa_b.id,
        "produto_a_id": prod_a.id,
        "nfe_a_id": nfe_a.id,
        "vinculo_a_id": vinculo_a.id,
        "header_owner_a": _make_auth_header(owner_a, empresa_a.id),
        "header_owner_b": _make_auth_header(owner_b, empresa_b.id),
        "header_master_sem_empresa": _make_auth_header(master_u, None),
    }
    db.close()
    return ctx


# ==============================================================================
# A) RBAC COMPLEMENTAR E DOWNLOAD LEGÍTIMO
# ==============================================================================

def test_rbac_master_sem_x_empresa_id_retorna_400(multi_tenant_sec_context):
    res = client.get(
        "/api/nfe/historico",
        headers=multi_tenant_sec_context["header_master_sem_empresa"],
    )
    assert res.status_code == 400
    assert "X-Empresa-ID" in res.json().get("detail", "")


def test_owner_download_xml_legitimo_retorna_200(multi_tenant_sec_context, tmp_path, monkeypatch):
    monkeypatch.setattr(storage_service, "r2_provider", None)
    monkeypatch.setattr(storage_service, "local_provider", LocalStorageProvider(base_dir=str(tmp_path)))

    emp_a_id = multi_tenant_sec_context["empresa_a_id"]
    storage_service.archive_nfe_xml(emp_a_id, CHAVE_A, XML_CONTEUDO_A)

    res = client.get(
        f"/api/nfe/{CHAVE_A}/download-xml",
        headers=multi_tenant_sec_context["header_owner_a"],
    )
    assert res.status_code == 200
    assert res.content == XML_CONTEUDO_A
    assert f"filename={CHAVE_A}.xml" in res.headers.get("content-disposition", "")


# ==============================================================================
# B) IDOR / BOLA CROSS-TENANT (EMPRESA A vs EMPRESA B)
# ==============================================================================

def test_idor_empresa_b_nao_baixa_xml_empresa_a(multi_tenant_sec_context, tmp_path, monkeypatch):
    monkeypatch.setattr(storage_service, "r2_provider", None)
    monkeypatch.setattr(storage_service, "local_provider", LocalStorageProvider(base_dir=str(tmp_path)))

    emp_a_id = multi_tenant_sec_context["empresa_a_id"]
    storage_service.archive_nfe_xml(emp_a_id, CHAVE_A, XML_CONTEUDO_A)

    res = client.get(
        f"/api/nfe/{CHAVE_A}/download-xml",
        headers=multi_tenant_sec_context["header_owner_b"],
    )
    assert res.status_code == 404
    assert res.json().get("detail") == "Documento XML não encontrado."


def test_idor_empresa_b_nao_acessa_historico_empresa_a(multi_tenant_sec_context):
    nfe_a_id = multi_tenant_sec_context["nfe_a_id"]
    res = client.get(
        f"/api/nfe/historico/{nfe_a_id}",
        headers=multi_tenant_sec_context["header_owner_b"],
    )
    assert res.status_code == 404


def test_idor_empresa_b_nao_deleta_vinculo_empresa_a(multi_tenant_sec_context):
    vinculo_a_id = multi_tenant_sec_context["vinculo_a_id"]
    res = client.delete(
        f"/api/nfe/vinculos/{vinculo_a_id}",
        headers=multi_tenant_sec_context["header_owner_b"],
    )
    assert res.status_code == 404


def test_idor_empresa_b_nao_cria_vinculo_com_produto_empresa_a(multi_tenant_sec_context):
    res = client.post(
        "/api/nfe/vinculos",
        json={
            "fornecedor_cnpj": "33333333000103",
            "codigo_fornecedor": "FORN-IDOR-1",
            "produto_id": multi_tenant_sec_context["produto_a_id"],
            "fator_conversao": 1.0,
        },
        headers=multi_tenant_sec_context["header_owner_b"],
    )
    assert res.status_code == 404


# ==============================================================================
# C) VALIDAÇÃO SINTÁTICA DE CHAVE NF-e E REMOÇÃO DE FALLBACK GLOBAL
# ==============================================================================

@pytest.mark.parametrize(
    "chave_invalida",
    [
        "123",
        "A" * 44,
        "../etc/passwd",
        "3526111111111100010155001000000901100000901X",
        "1234%005678",
        "sub/dir/arquivo",
    ],
)
def test_download_xml_rejeita_chave_invalida_sem_ler_disco(
    multi_tenant_sec_context, monkeypatch, chave_invalida
):
    chamado = {"storage": False}

    def _fail_if_called(*args, **kwargs):
        chamado["storage"] = True
        raise AssertionError("get_nfe_xml_stream não deveria ser chamado para chave inválida.")

    monkeypatch.setattr(storage_service, "get_nfe_xml_stream", _fail_if_called)

    res = client.get(
        f"/api/nfe/{chave_invalida}/download-xml",
        headers=multi_tenant_sec_context["header_owner_a"],
    )
    assert res.status_code in (400, 404)
    assert chamado["storage"] is False


def test_storage_remove_fallback_global_chave_xml(tmp_path):
    svc = StorageService(local_base_dir=str(tmp_path))
    svc.r2_provider = None

    # Arquivo solto na raiz uploads/{chave}.xml (sem empresa_id) não pode ser retornado
    raiz_xml = tmp_path / f"{CHAVE_A}.xml"
    raiz_xml.write_bytes(XML_CONTEUDO_A)
    assert svc.get_nfe_xml_stream(1, CHAVE_A) is None

    # Caminho flat particionado por empresa nfe/{empresa_id}_{chave}.xml funciona
    flat_dir = tmp_path / "nfe"
    flat_dir.mkdir(parents=True, exist_ok=True)
    (flat_dir / f"1_{CHAVE_A}.xml").write_bytes(XML_CONTEUDO_A)
    res_flat = svc.get_nfe_xml_stream(1, CHAVE_A)
    assert res_flat is not None
    stream_flat, _, _, provider_flat = res_flat
    try:
        assert stream_flat.read() == XML_CONTEUDO_A
        assert provider_flat == "Local Storage"
    finally:
        stream_flat.close()

    # Caminho particionado empresas/{empresa_id}/nfe/{chave}.xml tem prioridade e funciona
    tenant_conteudo = b"<nfeProc>TENANT_EXATO</nfeProc>"
    tenant_dir = tmp_path / "empresas" / "2" / "nfe"
    tenant_dir.mkdir(parents=True, exist_ok=True)
    (tenant_dir / f"{CHAVE_A}.xml").write_bytes(tenant_conteudo)
    res_tenant = svc.get_nfe_xml_stream(2, CHAVE_A)
    assert res_tenant is not None
    stream_tenant, _, _, _ = res_tenant
    try:
        assert stream_tenant.read() == tenant_conteudo
    finally:
        stream_tenant.close()


# ==============================================================================
# D) PATH TRAVERSAL COMPLETO (LocalStorageProvider e CloudflareR2Provider)
# ==============================================================================

@pytest.mark.parametrize(
    "caminho_malicioso",
    [
        "../segredo.txt",
        "sub/../../segredo.txt",
        "pasta\\arquivo.txt",
        "/etc/passwd",
        "C:/windows/win.ini",
        "arq\x00.xml",
        "arq\n.xml",
        "",
    ],
)
def test_local_storage_rejeita_path_traversal(tmp_path, caminho_malicioso):
    provider = LocalStorageProvider(base_dir=str(tmp_path))
    with pytest.raises(ValueError):
        provider._normalize_path(caminho_malicioso)
    with pytest.raises(ValueError):
        provider._get_full_path(caminho_malicioso)


def test_local_storage_rejeita_symlink_para_fora_de_base_dir(tmp_path):
    outside_file = tmp_path / "fora_segredo.txt"
    outside_file.write_text("CONFIDENCIAL", encoding="utf-8")

    uploads_dir = tmp_path / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)
    provider = LocalStorageProvider(base_dir=str(uploads_dir))

    link_path = uploads_dir / "link_escape.txt"
    try:
        os.symlink(outside_file, link_path)
    except OSError as exc:
        pytest.skip(f"Symlink não permitido no ambiente Windows: {type(exc).__name__}: {exc}")

    with pytest.raises(ValueError):
        provider._get_full_path("link_escape.txt")
    with pytest.raises(ValueError):
        provider.get_file_stream("link_escape.txt")


@pytest.mark.parametrize(
    "chave_maliciosa",
    [
        "",
        "../x",
        "a/../../b",
        "a\\b",
        "/abs/path",
        "C:/x",
        "a\x00b",
        "a\nb",
        "uploads/.",
    ],
)
def test_r2_normalize_key_rejeita_chaves_maliciosas(chave_maliciosa):
    r2 = CloudflareR2Provider.__new__(CloudflareR2Provider)
    with pytest.raises(ValueError):
        r2._normalize_key(chave_maliciosa)


@pytest.mark.parametrize(
    "chave_valida, esperado",
    [
        (f"empresas/1/nfe/{CHAVE_A}.xml", f"empresas/1/nfe/{CHAVE_A}.xml"),
        ("comprovantes/emp_1_abc.pdf", "comprovantes/emp_1_abc.pdf"),
        ("empresas/1/logo/logo_1.webp", "empresas/1/logo/logo_1.webp"),
        ("empresas/1/produtos/prod_1_123.webp", "empresas/1/produtos/prod_1_123.webp"),
        ("uploads/produtos/prod_1_123.webp", "produtos/prod_1_123.webp"),
    ],
)
def test_r2_normalize_key_aceita_chaves_dos_consumidores(chave_valida, esperado):
    r2 = CloudflareR2Provider.__new__(CloudflareR2Provider)
    assert r2._normalize_key(chave_valida) == esperado


# ==============================================================================
# E) REGRESSÃO EM RUNTIME DOS DEMAIS CONSUMIDORES DE storage_service.py
# ==============================================================================

def test_regressao_consumidores_storage_service(tmp_path):
    svc = StorageService(local_base_dir=str(tmp_path))
    svc.r2_provider = None

    # 1. Comprovantes (compras.py)
    comp_bytes = b"%PDF-1.4 COMPROVANTE TESTE"
    svc.save_comprovante(comp_bytes, "emp_10_recibo.pdf", empresa_id=10, content_type="application/pdf")
    comp_res = svc.get_comprovante_stream("emp_10_recibo.pdf", empresa_id=10)
    assert comp_res is not None
    comp_stream, comp_ct, comp_size, comp_prov = comp_res
    try:
        assert comp_stream.read() == comp_bytes
        assert comp_ct == "application/pdf"
        assert comp_size == len(comp_bytes)
        assert comp_prov == "Local Storage"
    finally:
        comp_stream.close()

    # 2. Logotipo de empresa (empresas.py)
    logo_bytes = b"RIFFWEBP_LOGO_TESTE"
    svc.save_company_logo(logo_bytes, empresa_id=10, content_type="image/webp")
    logo_res = svc.get_company_logo_stream(empresa_id=10)
    assert logo_res is not None
    logo_stream, logo_ct, _, _ = logo_res
    try:
        assert logo_stream.read() == logo_bytes
        assert logo_ct == "image/webp"
    finally:
        logo_stream.close()
    assert svc.delete_company_logo(empresa_id=10) is True
    assert svc.get_company_logo_stream(empresa_id=10) is None

    # 3. Imagem de produto (produtos.py)
    prod_bytes = b"RIFFWEBP_PRODUTO_TESTE"
    svc.save_product_image(prod_bytes, "prod_99_12345.webp", empresa_id=10, produto_id=99, content_type="image/webp")
    prod_res = svc.get_product_image_stream("prod_99_12345.webp", empresa_id=10)
    assert prod_res is not None
    prod_stream, prod_ct, _, _ = prod_res
    try:
        assert prod_stream.read() == prod_bytes
        assert prod_ct == "image/webp"
    finally:
        prod_stream.close()
    assert svc.delete_product_image("prod_99_12345.webp", empresa_id=10) is True
    assert svc.get_product_image_stream("prod_99_12345.webp", empresa_id=10) is None


# ==============================================================================
# F) GUARDA DE ISOLAMENTO DE BANCO DE TESTES (validate_isolated_test_database)
# ==============================================================================

def test_guard_rejeita_postgresql_e_neon():
    with pytest.raises(RuntimeError):
        validate_isolated_test_database(
            make_url("postgresql://user:pass@ep-fake.neon.tech/neondb"),
            environment="development",
        )


def test_guard_rejeita_ambiente_production_mesmo_com_sqlite_temp():
    db_temp = Path(tempfile.gettempdir()) / "teste_iso_prod_bloqueado.db"
    url_temp = make_url(f"sqlite:///{db_temp.as_posix()}")
    with pytest.raises(RuntimeError):
        validate_isolated_test_database(url_temp, environment="production")


def test_guard_rejeita_gestor_mei_db_e_banco_no_repositorio():
    db_gestor_temp = Path(tempfile.gettempdir()) / "gestor_mei.db"
    with pytest.raises(RuntimeError):
        validate_isolated_test_database(
            make_url(f"sqlite:///{db_gestor_temp.as_posix()}"),
            environment="development",
        )

    repo_root = Path(__file__).resolve().parents[2]
    db_no_repo = repo_root / "backend" / "banco_nao_autorizado.db"
    with pytest.raises(RuntimeError):
        validate_isolated_test_database(
            make_url(f"sqlite:///{db_no_repo.as_posix()}"),
            environment="development",
            repo_root=repo_root,
        )


def test_guard_aceita_memory_e_sqlite_em_temp():
    validate_isolated_test_database(
        make_url("sqlite:///:memory:"),
        environment="development",
    )
    db_temp_ok = Path(tempfile.gettempdir()) / "teste_iso_permitido.db"
    validate_isolated_test_database(
        make_url(f"sqlite:///{db_temp_ok.as_posix()}"),
        environment="development",
    )


def test_guard_rejeita_is_production_flag_mesmo_com_environment_development():
    db_temp = Path(tempfile.gettempdir()) / "teste_iso_flag_prod.db"
    with pytest.raises(RuntimeError):
        validate_isolated_test_database(
            make_url(f"sqlite:///{db_temp.as_posix()}"),
            environment="development",
            is_production_flag=True,
        )


def test_guard_rejeita_settings_env_production_mesmo_com_environment_development():
    db_temp = Path(tempfile.gettempdir()) / "teste_iso_settings_prod.db"
    with pytest.raises(RuntimeError):
        validate_isolated_test_database(
            make_url(f"sqlite:///{db_temp.as_posix()}"),
            environment="development",
            settings_env="production",
        )


def test_guard_rejeita_os_environ_production_mesmo_com_environment_development(monkeypatch):
    db_temp = Path(tempfile.gettempdir()) / "teste_iso_os_env_prod.db"
    monkeypatch.setenv("ENVIRONMENT", "production")
    with pytest.raises(RuntimeError):
        validate_isolated_test_database(
            make_url(f"sqlite:///{db_temp.as_posix()}"),
            environment="development",
        )


def test_setup_database_aborta_antes_de_create_all_e_seed_quando_is_production_true(monkeypatch):
    import tests.conftest as conftest_mod
    from _pytest.outcomes import Exit as PytestExit

    monkeypatch.setenv("ENVIRONMENT", "development")
    monkeypatch.setattr(type(conftest_mod.settings), "is_production", property(lambda self: True))

    calls = {"create_all": 0, "seed_database": 0}

    def _spy_create_all(*args, **kwargs):
        calls["create_all"] += 1

    def _spy_seed(*args, **kwargs):
        calls["seed_database"] += 1

    monkeypatch.setattr(conftest_mod.Base.metadata, "create_all", _spy_create_all)
    monkeypatch.setattr(conftest_mod, "seed_database", _spy_seed)

    with pytest.raises(PytestExit) as exc_info:
        conftest_mod.run_setup_database_for_tests()

    assert exc_info.value.returncode == 2
    assert calls["create_all"] == 0
    assert calls["seed_database"] == 0
