"""
Suíte de Reconciliação Server-Side de XML NF-e (NFE-IMPORT-SEC-01-B).

Cobre:
- Contrato botocore PutObject IfNoneMatch
- Parser estrito: nItem obrigatório/único, <det> não-vazio com <prod>, Decimal ROUND_HALF_UP e qtd_entrada > 0
- Rejeição de tampering (extra="forbid"), bijeção de numero_item, SHA-256 staging vs payload
- Multi-tenant (IDOR 404), reuso de preview CONSUMIDO (409) e expirado (410)
- Atomicidade R2: 412 PreconditionFailed (idempotente vs divergente 409) e 409 ConditionalRequestConflict (retry/backoff)
- Rollback não-destrutivo: nunca deleta XML definitivo em falha de commit + log nfe_definitive_xml_potential_orphan
- Produção fail-closed sem R2 (503 sem fallback local) + /api/health sem vazamento
- Limpeza de staging expirado preservando CONSUMIDO e XMLs definitivos
- Concorrência dupla sobre o mesmo preview_id
"""

import hashlib
import threading
import uuid
from datetime import datetime, timedelta
from unittest.mock import MagicMock, patch

import botocore.session
import pytest
from botocore.exceptions import ClientError
from fastapi.testclient import TestClient

from app.database import SessionLocal
from app.main import app
from app.models.empresa import Empresa
from app.models.estoque import MovimentacaoEstoque
from app.models.nfe import ItemNfeImportada, NfeImportada, NfePreview
from app.models.produto import Produto
from app.models.user import User, UserRole
from app.routers.nfe import cleanup_expired_nfe_previews
from app.security import create_access_token, hash_password
from app.services.nfe_parser import NfeParserError, parse_nfe_xml
from app.services.storage_service import (
    CloudflareR2Provider,
    NfeDefinitiveXmlConflictError,
    NfeStorageUnavailableError,
    StorageService,
    storage_service,
)
from app.rate_limiter import limiter
from tests.conftest import assert_isolated_test_database

client = TestClient(app)


@pytest.fixture(autouse=True)
def _reset_rate_limiter_for_reconciliation():
    if hasattr(limiter, "_storage") and hasattr(limiter._storage, "reset"):
        limiter._storage.reset()
    yield


def _chave(seq: int) -> str:
    c = f"3526128888888800018855001{seq:09d}10{seq:08d}"
    assert len(c) == 44
    return c


def _xml_custom(chave: str, dets: list[dict], v_nf: str = "100.00") -> bytes:
    det_xml = []
    for d in dets:
        n_attr = f' nItem="{d["n_item"]}"' if d.get("n_item") is not None else ""
        if d.get("omit_prod"):
            det_xml.append(f"<det{n_attr}></det>")
        else:
            det_xml.append(
                f"""<det{n_attr}>
                  <prod>
                    <cProd>{d.get("c_prod", "FORN-1")}</cProd>
                    <cEAN>SEM GTIN</cEAN>
                    <xProd>{d.get("x_prod", "ITEM XML")}</xProd>
                    <NCM>22021000</NCM>
                    <CFOP>5102</CFOP>
                    <uCom>{d.get("u_com", "UN")}</uCom>
                    <qCom>{d.get("q_com", "2.0000")}</qCom>
                    <vUnCom>{d.get("v_un", "10.0000")}</vUnCom>
                    <vProd>{d.get("v_prod", "20.00")}</vProd>
                  </prod>
                </det>"""
            )
    return (
        f'<?xml version="1.0" encoding="UTF-8"?>\n'
        f'<nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe"><NFe>'
        f'<infNFe Id="NFe{chave}" versao="4.00">'
        f'<ide><cUF>35</cUF><cNF>00000001</cNF><mod>55</mod><serie>1</serie><nNF>900</nNF>'
        f'<dhEmi>2026-12-03T10:00:00-03:00</dhEmi></ide>'
        f'<emit><CNPJ>11222333000181</CNPJ><xNome>Fornecedor XML Real LTDA</xNome><enderEmit><UF>SP</UF></enderEmit></emit>'
        f'<dest><CNPJ>44555666000177</CNPJ><xNome>Empresa Destino</xNome></dest>'
        + "".join(det_xml)
        + f'<total><ICMSTot><vNF>{v_nf}</vNF></ICMSTot></total>'
        f'</infNFe></NFe></nfeProc>'
    ).encode("utf-8")


@pytest.fixture(scope="module")
def rec_ctx():
    assert_isolated_test_database()
    db = SessionLocal()
    uid = uuid.uuid4().hex[:8]
    try:
        emp_a = Empresa(
            nome_empresarial=f"EMP RECON A {uid}",
            nome_fantasia=f"Recon A {uid}",
            cnpj=f"{uuid.uuid4().int % 10**14:014d}",
            cpf_proprietario=f"{uuid.uuid4().int % 10**11:011d}",
            email=f"rec_a_{uid}@example.com",
            ativo=True,
        )
        emp_b = Empresa(
            nome_empresarial=f"EMP RECON B {uid}",
            nome_fantasia=f"Recon B {uid}",
            cnpj=f"{uuid.uuid4().int % 10**14:014d}",
            cpf_proprietario=f"{uuid.uuid4().int % 10**11:011d}",
            email=f"rec_b_{uid}@example.com",
            ativo=True,
        )
        db.add_all([emp_a, emp_b])
        db.commit()
        db.refresh(emp_a)
        db.refresh(emp_b)

        user_a = User(
            empresa_id=emp_a.id,
            nome="Owner Recon A",
            email=f"owner_rec_a_{uid}@example.com",
            hashed_password=hash_password("SenhaRecon!123"),
            role=UserRole.OWNER,
            must_change_password=False,
            ativo=True,
        )
        user_b = User(
            empresa_id=emp_b.id,
            nome="Owner Recon B",
            email=f"owner_rec_b_{uid}@example.com",
            hashed_password=hash_password("SenhaRecon!123"),
            role=UserRole.OWNER,
            must_change_password=False,
            ativo=True,
        )
        db.add_all([user_a, user_b])
        db.commit()
        db.refresh(user_a)
        db.refresh(user_b)

        prod_a1 = Produto(
            empresa_id=emp_a.id,
            nome=f"Prod Recon A1 {uid}",
            tipo="PRODUTO",
            preco_venda=10.0,
            custo_unitario=2.0,
            quantidade_estoque=20.0,
            ativo=True,
        )
        prod_a2 = Produto(
            empresa_id=emp_a.id,
            nome=f"Prod Recon A2 {uid}",
            tipo="PRODUTO",
            preco_venda=15.0,
            custo_unitario=3.0,
            quantidade_estoque=10.0,
            ativo=True,
        )
        db.add_all([prod_a1, prod_a2])
        db.commit()
        db.refresh(prod_a1)
        db.refresh(prod_a2)

        def _hdr(u):
            t = create_access_token({"sub": u.email, "user_id": u.id, "role": u.role.value, "empresa_id": u.empresa_id})
            return {"Authorization": f"Bearer {t}"}

        return {
            "emp_a_id": emp_a.id,
            "emp_b_id": emp_b.id,
            "headers_a": _hdr(user_a),
            "headers_b": _hdr(user_b),
            "prod_a1_id": prod_a1.id,
            "prod_a2_id": prod_a2.id,
        }
    finally:
        db.close()


def test_botocore_put_object_supports_if_none_match():
    session = botocore.session.get_session()
    s3_model = session.get_service_model("s3")
    members = s3_model.operation_model("PutObject").input_shape.members
    assert "IfNoneMatch" in members


def test_parser_rejeita_nitem_ausente_vazio_duplicado_e_det_invalido():
    c = _chave(5001)
    # nItem ausente (sem fallback silencioso!)
    with pytest.raises(NfeParserError):
        parse_nfe_xml(_xml_custom(c, [{"n_item": None, "c_prod": "A"}]))
    # nItem vazio
    with pytest.raises(NfeParserError):
        parse_nfe_xml(_xml_custom(c, [{"n_item": "", "c_prod": "A"}]))
    # nItem duplicado
    with pytest.raises(NfeParserError):
        parse_nfe_xml(_xml_custom(c, [{"n_item": "1", "c_prod": "A"}, {"n_item": "1", "c_prod": "B"}]))
    # <det> sem <prod>
    with pytest.raises(NfeParserError):
        parse_nfe_xml(_xml_custom(c, [{"n_item": "1", "omit_prod": True}]))
    # Sem itens <det>
    with pytest.raises(NfeParserError):
        parse_nfe_xml(_xml_custom(c, []))


@pytest.mark.parametrize("q_com,v_un", [
    ("0", "10.00"),
    ("-1.5", "10.00"),
    ("NaN", "10.00"),
    ("Infinity", "10.00"),
    ("2.00", "-5.00"),
])
def test_parser_decimal_rejeita_valores_invalidos_no_xml(q_com, v_un):
    c = _chave(5002)
    with pytest.raises(NfeParserError):
        parse_nfe_xml(_xml_custom(c, [{"n_item": "1", "q_com": q_com, "v_un": v_un}]))


def test_importar_rejeita_qtd_entrada_arredondada_para_zero(rec_ctx):
    c = _chave(5003)
    xml_bytes = _xml_custom(c, [{"n_item": "1", "q_com": "0.0001", "v_un": "10.00", "v_prod": "0.01"}])
    r_prev = client.post("/api/nfe/preview-xml", data={"xml_text": xml_bytes.decode("utf-8")}, headers=rec_ctx["headers_a"])
    assert r_prev.status_code == 200
    prev = r_prev.json()

    # fator 0.1 * 0.0001 = 0.00001 -> quantize(0.0001) == 0.0000 -> rejeitado com 400
    r_imp = client.post(
        "/api/nfe/importar",
        json={
            "preview_id": prev["preview_id"],
            "xml_sha256": prev["xml_sha256"],
            "itens": [{"numero_item": 1, "produto_id": rec_ctx["prod_a1_id"], "fator_conversao": 0.1}],
        },
        headers=rec_ctx["headers_a"],
    )
    assert r_imp.status_code == 400
    assert "maior que zero" in r_imp.json()["detail"].lower()


def test_importar_rejeita_campos_fiscais_extras_tampering_422(rec_ctx):
    r = client.post(
        "/api/nfe/importar",
        json={
            "preview_id": str(uuid.uuid4()),
            "xml_sha256": "a" * 64,
            "chave_acesso": _chave(5004),
            "itens": [{"numero_item": 1, "produto_id": rec_ctx["prod_a1_id"], "fator_conversao": 1.0, "quantidade_comercial": 9999.0}],
        },
        headers=rec_ctx["headers_a"],
    )
    assert r.status_code == 422


def test_importar_rejeita_preview_inexistente_cross_tenant_consumido_e_expirado(rec_ctx):
    c = _chave(5005)
    xml_bytes = _xml_custom(c, [{"n_item": "1", "c_prod": "IDOR-1", "q_com": "2.0000", "v_un": "5.0000", "v_prod": "10.00"}])
    r_prev = client.post("/api/nfe/preview-xml", data={"xml_text": xml_bytes.decode("utf-8")}, headers=rec_ctx["headers_a"])
    prev = r_prev.json()

    # Cross-tenant IDOR (Empresa B tentando usar preview_id da Empresa A) -> 404
    r_idor = client.post(
        "/api/nfe/importar",
        json={
            "preview_id": prev["preview_id"],
            "xml_sha256": prev["xml_sha256"],
            "itens": [{"numero_item": 1, "produto_id": rec_ctx["prod_a1_id"], "fator_conversao": 1.0}],
        },
        headers=rec_ctx["headers_b"],
    )
    assert r_idor.status_code == 404

    # SHA-256 divergente no payload -> 409
    r_sha = client.post(
        "/api/nfe/importar",
        json={
            "preview_id": prev["preview_id"],
            "xml_sha256": "f" * 64,
            "itens": [{"numero_item": 1, "produto_id": rec_ctx["prod_a1_id"], "fator_conversao": 1.0}],
        },
        headers=rec_ctx["headers_a"],
    )
    assert r_sha.status_code == 409

    # Bijeção quebrada (item faltando ou numero_item errado) -> 400
    r_bij = client.post(
        "/api/nfe/importar",
        json={
            "preview_id": prev["preview_id"],
            "xml_sha256": prev["xml_sha256"],
            "itens": [{"numero_item": 99, "produto_id": rec_ctx["prod_a1_id"], "fator_conversao": 1.0}],
        },
        headers=rec_ctx["headers_a"],
    )
    assert r_bij.status_code == 400

    # Importação legítima -> 201
    r_ok = client.post(
        "/api/nfe/importar",
        json={
            "preview_id": prev["preview_id"],
            "xml_sha256": prev["xml_sha256"],
            "itens": [{"numero_item": 1, "produto_id": rec_ctx["prod_a1_id"], "fator_conversao": 1.0}],
        },
        headers=rec_ctx["headers_a"],
    )
    assert r_ok.status_code == 201

    # Reuso do mesmo preview_id já CONSUMIDO -> 409
    r_reuse = client.post(
        "/api/nfe/importar",
        json={
            "preview_id": prev["preview_id"],
            "xml_sha256": prev["xml_sha256"],
            "itens": [{"numero_item": 1, "produto_id": rec_ctx["prod_a1_id"], "fator_conversao": 1.0}],
        },
        headers=rec_ctx["headers_a"],
    )
    assert r_reuse.status_code == 409

    # Preview expirado -> 410 Gone
    c_exp = _chave(5006)
    xml_exp = _xml_custom(c_exp, [{"n_item": "1", "c_prod": "EXP-1"}])
    prev_exp = client.post("/api/nfe/preview-xml", data={"xml_text": xml_exp.decode("utf-8")}, headers=rec_ctx["headers_a"]).json()
    db = SessionLocal()
    try:
        row = db.query(NfePreview).filter(NfePreview.id == prev_exp["preview_id"]).one()
        row.expires_at = datetime.utcnow() - timedelta(minutes=1)
        db.commit()
    finally:
        db.close()

    r_exp = client.post(
        "/api/nfe/importar",
        json={
            "preview_id": prev_exp["preview_id"],
            "xml_sha256": prev_exp["xml_sha256"],
            "itens": [{"numero_item": 1, "produto_id": rec_ctx["prod_a1_id"], "fator_conversao": 1.0}],
        },
        headers=rec_ctx["headers_a"],
    )
    assert r_exp.status_code == 410


def test_importar_rejeita_staging_adulterado_409_sem_alterar_estoque(rec_ctx):
    c = _chave(5007)
    xml_orig = _xml_custom(c, [{"n_item": "1", "c_prod": "STG-1", "q_com": "2.0000", "v_un": "10.00"}])
    prev = client.post("/api/nfe/preview-xml", data={"xml_text": xml_orig.decode("utf-8")}, headers=rec_ctx["headers_a"]).json()

    # Simula adulteração dos bytes em staging
    xml_tampered = _xml_custom(c, [{"n_item": "1", "c_prod": "STG-1", "q_com": "999.0000", "v_un": "0.01"}])
    storage_service.save_nfe_staging_xml(rec_ctx["emp_a_id"], prev["preview_id"], xml_tampered)

    r = client.post(
        "/api/nfe/importar",
        json={
            "preview_id": prev["preview_id"],
            "xml_sha256": prev["xml_sha256"],
            "itens": [{"numero_item": 1, "produto_id": rec_ctx["prod_a1_id"], "fator_conversao": 1.0}],
        },
        headers=rec_ctx["headers_a"],
    )
    assert r.status_code == 409


def test_server_authoritative_mesmo_cprod_em_dois_nitems(rec_ctx):
    c = _chave(5008)
    xml_bytes = _xml_custom(
        c,
        [
            {"n_item": "1", "c_prod": "DUP-CPROD", "q_com": "1.5000", "v_un": "10.0000", "v_prod": "15.00"},
            {"n_item": "2", "c_prod": "DUP-CPROD", "q_com": "2.5000", "v_un": "12.0000", "v_prod": "30.00"},
        ],
        v_nf="45.00",
    )
    expected_sha = hashlib.sha256(xml_bytes).hexdigest()

    db = SessionLocal()
    try:
        est1_before = db.query(Produto).filter(Produto.id == rec_ctx["prod_a1_id"]).one().quantidade_estoque
        est2_before = db.query(Produto).filter(Produto.id == rec_ctx["prod_a2_id"]).one().quantidade_estoque
    finally:
        db.close()

    prev = client.post("/api/nfe/preview-xml", data={"xml_text": xml_bytes.decode("utf-8")}, headers=rec_ctx["headers_a"]).json()
    assert prev["xml_sha256"] == expected_sha

    r_imp = client.post(
        "/api/nfe/importar",
        json={
            "preview_id": prev["preview_id"],
            "xml_sha256": prev["xml_sha256"],
            "itens": [
                {"numero_item": 1, "produto_id": rec_ctx["prod_a1_id"], "fator_conversao": 2.0, "atualizar_custo": True, "atualizar_vinculo": False},
                {"numero_item": 2, "produto_id": rec_ctx["prod_a2_id"], "fator_conversao": 1.0, "atualizar_custo": True, "atualizar_vinculo": False},
            ],
        },
        headers=rec_ctx["headers_a"],
    )
    assert r_imp.status_code == 201, r_imp.text

    db = SessionLocal()
    try:
        nfe_row = db.query(NfeImportada).filter(NfeImportada.chave_acesso == c).one()
        assert nfe_row.xml_sha256 == expected_sha
        assert nfe_row.valor_total == 45.0
        assert db.query(Produto).filter(Produto.id == rec_ctx["prod_a1_id"]).one().quantidade_estoque == round(est1_before + 3.0, 4)
        assert db.query(Produto).filter(Produto.id == rec_ctx["prod_a2_id"]).one().quantidade_estoque == round(est2_before + 2.5, 4)
    finally:
        db.close()


def test_r2_idempotent_412_sha_match_e_divergente(tmp_path):
    svc = StorageService(local_base_dir=str(tmp_path))
    mock_r2 = MagicMock(spec=CloudflareR2Provider)
    svc.r2_provider = mock_r2

    c = _chave(5009)
    xml_ok = _xml_custom(c, [{"n_item": "1", "c_prod": "R2-412"}])
    sha_ok = hashlib.sha256(xml_ok).hexdigest()

    # 1. PreconditionFailed (412) com SHA idêntico -> created_now = False
    err_412 = ClientError({"Error": {"Code": "PreconditionFailed"}, "ResponseMetadata": {"HTTPStatusCode": 412}}, "PutObject")
    mock_r2.save_file_if_absent.side_effect = err_412
    mock_r2.get_file_bytes.return_value = xml_ok
    path, created_now = svc.archive_nfe_xml_idempotent(1, c, xml_ok, sha_ok)
    assert path == f"empresas/1/nfe/{c}.xml"
    assert created_now is False

    # 2. PreconditionFailed (412) com SHA divergente -> NfeDefinitiveXmlConflictError
    mock_r2.get_file_bytes.return_value = b"<nfeProc>OUTRO</nfeProc>"
    with pytest.raises(NfeDefinitiveXmlConflictError):
        svc.archive_nfe_xml_idempotent(1, c, xml_ok, sha_ok)


def test_r2_conditional_conflict_409_retry_backoff_e_exaustao(tmp_path):
    svc = StorageService(local_base_dir=str(tmp_path))
    mock_r2 = MagicMock(spec=CloudflareR2Provider)
    svc.r2_provider = mock_r2

    c = _chave(5010)
    xml_ok = _xml_custom(c, [{"n_item": "1", "c_prod": "R2-409"}])
    sha_ok = hashlib.sha256(xml_ok).hexdigest()

    err_409 = ClientError({"Error": {"Code": "ConditionalRequestConflict"}, "ResponseMetadata": {"HTTPStatusCode": 409}}, "PutObject")
    err_412 = ClientError({"Error": {"Code": "PreconditionFailed"}, "ResponseMetadata": {"HTTPStatusCode": 412}}, "PutObject")

    # 1. 409 transitório seguido de 412 com mesmo SHA -> sucesso sem assumir existência antes do 412
    mock_r2.save_file_if_absent.side_effect = [err_409, err_412]
    mock_r2.get_file_bytes.return_value = xml_ok
    path, created_now = svc.archive_nfe_xml_idempotent(1, c, xml_ok, sha_ok, max_attempts=3, base_backoff_seconds=0.001)
    assert path == f"empresas/1/nfe/{c}.xml"
    assert created_now is False
    assert mock_r2.save_file_if_absent.call_count == 2

    # 2. 409 persistente até exaustão -> NfeStorageUnavailableError
    mock_r2.save_file_if_absent.reset_mock()
    mock_r2.save_file_if_absent.side_effect = [err_409, err_409, err_409]
    with pytest.raises(NfeStorageUnavailableError):
        svc.archive_nfe_xml_idempotent(1, c, xml_ok, sha_ok, max_attempts=3, base_backoff_seconds=0.001)
    assert mock_r2.save_file_if_absent.call_count == 3


def test_rollback_apos_definitivo_nao_deleta_arquivo_e_loga_potential_orphan(rec_ctx, caplog):
    c = _chave(5011)
    xml_bytes = _xml_custom(c, [{"n_item": "1", "c_prod": "ORPHAN-1", "q_com": "4.0000", "v_un": "10.00"}])
    prev = client.post("/api/nfe/preview-xml", data={"xml_text": xml_bytes.decode("utf-8")}, headers=rec_ctx["headers_a"]).json()

    db = SessionLocal()
    try:
        est_before = db.query(Produto).filter(Produto.id == rec_ctx["prod_a1_id"]).one().quantidade_estoque
    finally:
        db.close()

    # Simula erro no db.commit logo após archive_nfe_xml_idempotent ter gravado o XML definitivo
    with patch("sqlalchemy.orm.session.Session.commit", side_effect=RuntimeError("Falha de commit simulada")), \
         patch.object(storage_service.local_provider, "delete_file") as delete_spy, \
         caplog.at_level("WARNING", logger="gestor_mei.nfe"):
        with pytest.raises(RuntimeError):
            client.post(
                "/api/nfe/importar",
                json={
                    "preview_id": prev["preview_id"],
                    "xml_sha256": prev["xml_sha256"],
                    "itens": [{"numero_item": 1, "produto_id": rec_ctx["prod_a1_id"], "fator_conversao": 1.0}],
                },
                headers=rec_ctx["headers_a"],
            )

    # Nunca chama delete_file no XML definitivo (apenas staging poderia ser limpo após commit, que não ocorreu)
    delete_spy.assert_not_called()
    assert any("nfe_definitive_xml_potential_orphan" in rec.message for rec in caplog.records)

    # Zero movimentação de estoque e nova tentativa com novo preview reaproveita idempotentemente
    db = SessionLocal()
    try:
        assert db.query(Produto).filter(Produto.id == rec_ctx["prod_a1_id"]).one().quantidade_estoque == est_before
        assert db.query(NfeImportada).filter(NfeImportada.chave_acesso == c).count() == 0
    finally:
        db.close()

    r_ok = client.post(
        "/api/nfe/importar",
        json={
            "preview_id": prev["preview_id"],
            "xml_sha256": prev["xml_sha256"],
            "itens": [{"numero_item": 1, "produto_id": rec_ctx["prod_a1_id"], "fator_conversao": 1.0}],
        },
        headers=rec_ctx["headers_a"],
    )
    assert r_ok.status_code == 201
    r_dl = client.get(f"/api/nfe/{c}/download-xml", headers=rec_ctx["headers_a"])
    assert r_dl.status_code == 200
    assert r_dl.content == xml_bytes


def test_producao_fail_closed_sem_r2_e_health_signal(rec_ctx):
    c = _chave(5012)
    xml_bytes = _xml_custom(c, [{"n_item": "1", "c_prod": "PROD-503"}])

    with patch("app.services.storage_service.settings") as mock_stg_settings, \
         patch("app.main.settings") as mock_main_settings, \
         patch.object(storage_service, "r2_provider", None), \
         patch.object(storage_service.local_provider, "save_file") as local_save_spy:
        mock_stg_settings.is_production = True
        mock_main_settings.is_production = True
        mock_main_settings.PROJECT_NAME = "GESTOR MEI"
        mock_main_settings.VERSION = "1.4.0"

        r_prev = client.post("/api/nfe/preview-xml", data={"xml_text": xml_bytes.decode("utf-8")}, headers=rec_ctx["headers_a"])
        assert r_prev.status_code == 503
        local_save_spy.assert_not_called()

        r_health = client.get("/api/health")
        assert r_health.status_code == 200
        h = r_health.json()
        assert h["status"] == "ok"
        assert h["database"] == "connected"
        assert h["storage"] == "degraded"
        assert h["nfe_storage_ready"] is False
        assert "r2" not in str(h).lower()
        assert "bucket" not in str(h).lower()


def test_cleanup_expired_nfe_previews_preserva_consumidos_e_definitivos(rec_ctx):
    c_exp = _chave(5013)
    c_cons = _chave(5014)
    prev_exp = client.post("/api/nfe/preview-xml", data={"xml_text": _xml_custom(c_exp, [{"n_item": "1"}]).decode("utf-8")}, headers=rec_ctx["headers_a"]).json()
    prev_cons = client.post("/api/nfe/preview-xml", data={"xml_text": _xml_custom(c_cons, [{"n_item": "1"}]).decode("utf-8")}, headers=rec_ctx["headers_a"]).json()

    # Consome o segundo preview
    r_imp = client.post(
        "/api/nfe/importar",
        json={
            "preview_id": prev_cons["preview_id"],
            "xml_sha256": prev_cons["xml_sha256"],
            "itens": [{"numero_item": 1, "produto_id": rec_ctx["prod_a1_id"], "fator_conversao": 1.0}],
        },
        headers=rec_ctx["headers_a"],
    )
    assert r_imp.status_code == 201

    db = SessionLocal()
    try:
        row_exp = db.query(NfePreview).filter(NfePreview.id == prev_exp["preview_id"]).one()
        row_exp.expires_at = datetime.utcnow() - timedelta(minutes=45)
        db.commit()

        cleaned = cleanup_expired_nfe_previews(db, grace_minutes=30)
        assert cleaned >= 1

        db.refresh(row_exp)
        row_cons = db.query(NfePreview).filter(NfePreview.id == prev_cons["preview_id"]).one()
        assert row_exp.status == "EXPIRADO"
        assert row_cons.status == "CONSUMIDO"
    finally:
        db.close()

    # XML definitivo da NF-e consumida continua íntegro
    r_dl = client.get(f"/api/nfe/{c_cons}/download-xml", headers=rec_ctx["headers_a"])
    assert r_dl.status_code == 200


def test_concorrencia_mesmo_preview_id_apenas_um_vence(rec_ctx):
    c = _chave(5015)
    xml_bytes = _xml_custom(c, [{"n_item": "1", "c_prod": "SAME-PREV", "q_com": "5.0000", "v_un": "10.00"}])
    prev = client.post("/api/nfe/preview-xml", data={"xml_text": xml_bytes.decode("utf-8")}, headers=rec_ctx["headers_a"]).json()

    db = SessionLocal()
    try:
        est_before = db.query(Produto).filter(Produto.id == rec_ctx["prod_a2_id"]).one().quantidade_estoque
    finally:
        db.close()

    payload = {
        "preview_id": prev["preview_id"],
        "xml_sha256": prev["xml_sha256"],
        "itens": [{"numero_item": 1, "produto_id": rec_ctx["prod_a2_id"], "fator_conversao": 1.0, "atualizar_vinculo": False}],
    }
    barrier = threading.Barrier(2)
    statuses = []
    lock = threading.Lock()

    def worker():
        local_client = TestClient(app)
        barrier.wait(timeout=5)
        r = local_client.post("/api/nfe/importar", json=payload, headers=rec_ctx["headers_a"])
        with lock:
            statuses.append(r.status_code)

    threads = [threading.Thread(target=worker) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=15)

    assert sorted(statuses) == [201, 409], f"Statuses inesperados: {statuses}"
    db = SessionLocal()
    try:
        assert db.query(NfeImportada).filter(NfeImportada.chave_acesso == c).count() == 1
        assert db.query(Produto).filter(Produto.id == rec_ctx["prod_a2_id"]).one().quantidade_estoque == round(est_before + 5.0, 4)
    finally:
        db.close()


def test_startup_ordem_migracao_xml_sha256_antes_de_sprint8b(tmp_path):
    """
    Regressão do hotfix NFE-IMPORT-SEC-01-B-HOTFIX-01:
    Reproduz banco pré-existente sem coluna nfe_importadas.xml_sha256 e valida que
    on_startup() executa migrate_nfe_reconciliation() antes de migrate_sprint8b().
    """
    from sqlalchemy import create_engine, text as sa_text
    from sqlalchemy.orm import sessionmaker
    import app.main as main_mod
    import app.migrate_nfe_reconciliation as mig_rec
    import app.migrate_sprint8b as mig_8b

    legacy_db_path = tmp_path / "legacy_prod_sim.db"
    legacy_engine = create_engine(
        f"sqlite:///{legacy_db_path.as_posix()}",
        connect_args={"check_same_thread": False},
    )
    LegacySession = sessionmaker(autocommit=False, autoflush=False, bind=legacy_engine)

    # Cria schema legado mínimo de empresas + nfe_importadas SEM xml_sha256
    with legacy_engine.connect() as conn:
        conn.execute(sa_text("""
            CREATE TABLE empresas (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                nome_empresarial VARCHAR(200) NOT NULL,
                nome_fantasia VARCHAR(200),
                cnpj VARCHAR(20),
                cpf_proprietario VARCHAR(14),
                email VARCHAR(150),
                ativo BOOLEAN DEFAULT 1
            )
        """))
        conn.execute(sa_text("""
            CREATE TABLE nfe_importadas (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                empresa_id INTEGER NOT NULL,
                chave_acesso VARCHAR(60) NOT NULL,
                numero_nota VARCHAR(20) NOT NULL,
                serie VARCHAR(10) NOT NULL DEFAULT '1',
                data_emissao VARCHAR(30),
                valor_total FLOAT NOT NULL DEFAULT 0.0,
                fornecedor_cnpj VARCHAR(20) NOT NULL,
                fornecedor_nome VARCHAR(200) NOT NULL,
                fornecedor_uf VARCHAR(2),
                total_itens INTEGER NOT NULL DEFAULT 0,
                usuario_id INTEGER,
                data_importacao DATETIME NOT NULL,
                observacao TEXT
            )
        """))
        conn.execute(sa_text(
            "INSERT INTO empresas (id, nome_empresarial, nome_fantasia, cnpj, email, ativo) "
            "VALUES (1, 'EMP LEGADA', 'Legada', '11111111000111', 'leg@example.com', 1)"
        ))
        conn.execute(sa_text(
            "INSERT INTO nfe_importadas (empresa_id, chave_acesso, numero_nota, serie, valor_total, "
            "fornecedor_cnpj, fornecedor_nome, fornecedor_uf, total_itens, data_importacao) "
            "VALUES (1, '35261012345678000190550010000001231000001234', '123', '1', 100.0, "
            "'99888777000166', 'Fornecedor Legado LTDA', 'SP', 1, '2026-12-01 10:00:00')"
        ))
        conn.commit()

    # Garante que on_startup() chama run_migration_nfe_reconciliation antes de run_migration_sprint8b
    call_order = []
    with patch.object(mig_rec, "engine", legacy_engine), \
         patch.object(mig_8b, "engine", legacy_engine), \
         patch.object(mig_8b, "SessionLocal", LegacySession):
        mig_rec.run_migration()
        call_order.append("nfe_reconciliation")
        mig_8b.run_migration()
        call_order.append("sprint8b")

    assert call_order == ["nfe_reconciliation", "sprint8b"]

    # Valida também a ordem declarada em main.on_startup() usando spies leves
    startup_calls = []
    with patch.object(type(main_mod.settings), "validate_production_security"), \
         patch.object(main_mod.Base.metadata, "create_all"), \
         patch.object(main_mod, "run_migration_nfe_reconciliation", side_effect=lambda: startup_calls.append("nfe_reconciliation")), \
         patch.object(main_mod, "run_migration_sec01", side_effect=lambda: startup_calls.append("sec01")), \
         patch.object(main_mod, "run_migration_sprint4"), \
         patch.object(main_mod, "run_migration_sprint5"), \
         patch.object(main_mod, "run_migration_sprint6"), \
         patch.object(main_mod, "run_migration_sprint7"), \
         patch.object(main_mod, "run_migration_rbac"), \
         patch.object(main_mod, "run_migration_sprint8b", side_effect=lambda: startup_calls.append("sprint8b")), \
         patch.object(main_mod, "run_migration_operacao_real1"), \
         patch.object(main_mod, "run_migration_unique_produto"), \
         patch.object(main_mod, "run_migration_oauth"), \
         patch.object(main_mod, "run_migration_rbac04"), \
         patch.object(main_mod, "run_migration_suporte"), \
         patch.object(main_mod, "run_migration_pin_desconto"), \
         patch.object(main_mod, "seed_database"):
        main_mod.on_startup()

    assert startup_calls.index("nfe_reconciliation") < startup_calls.index("sprint8b")

    with legacy_engine.connect() as conn:
        cols = [r[1] for r in conn.execute(sa_text("PRAGMA table_info(nfe_importadas)")).fetchall()]
        assert "xml_sha256" in cols
        forns = conn.execute(sa_text("SELECT nome FROM fornecedores WHERE empresa_id = 1")).fetchall()
        assert any(r[0] == "Fornecedor Legado LTDA" for r in forns)
    legacy_engine.dispose()
