import io
import uuid
from datetime import datetime, timedelta

import pytest
from fastapi import HTTPException, UploadFile
from fastapi.testclient import TestClient
from PIL import Image
from starlette.requests import Request

from app.database import SessionLocal
from app.main import app
from app.models.empresa import Empresa
from app.models.estoque import MovimentacaoEstoque
from app.models.nfe import (
    CompraComprovanteUpload,
    CompraManualIdempotencia,
    NfeImportada,
)
from app.models.produto import Produto
from app.models.user import User, UserRole
from app.routers.compras import (
    cleanup_expired_orphan_comprovantes,
    criar_compra_manual,
    upload_comprovante_compra,
)
from app.schemas.compras import CompraManualCreate, ItemCompraManualCreate
from app.security import create_access_token, hash_password
from app.services.storage_service import storage_service


@pytest.fixture
def db():
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture
def empresa(db):
    emp = db.query(Empresa).filter(Empresa.cnpj == "11222333000181").first()
    if not emp:
        emp = Empresa(
            nome_empresarial="Empresa Teste Compra Sec01 Ltda",
            nome_fantasia="Compra Sec01",
            cnpj="11222333000181",
            cpf_proprietario="11122233344",
            email="contato@comprasec01.test",
            ativo=True,
        )
        db.add(emp)
        db.commit()
        db.refresh(emp)
    return emp


@pytest.fixture
def owner(db, empresa):
    user = db.query(User).filter(User.email == "owner.comprasec01@test.local").first()
    if not user:
        user = User(
            nome="Owner CompraSec01",
            email="owner.comprasec01@test.local",
            hashed_password=hash_password("SenhaForte123!"),
            role=UserRole.OWNER,
            empresa_id=empresa.id,
            ativo=True,
            must_change_password=False,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
    return user


@pytest.fixture
def operator(db, empresa):
    user = db.query(User).filter(User.email == "operator.comprasec01@test.local").first()
    if not user:
        user = User(
            nome="Operator CompraSec01",
            email="operator.comprasec01@test.local",
            hashed_password=hash_password("SenhaForte123!"),
            role=UserRole.OPERATOR,
            empresa_id=empresa.id,
            ativo=True,
            must_change_password=False,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
    return user


def _make_produto(db, empresa_id: int, nome: str, *, ativo: bool = True, tipo: str = "PRODUTO", estoque: float = 10.0) -> Produto:
    prod = Produto(
        empresa_id=empresa_id,
        nome=f"{nome}-{uuid.uuid4().hex[:6]}",
        tipo=tipo,
        categoria="Insumos",
        preco_venda=50.0,
        custo_unitario=10.0,
        quantidade_estoque=estoque,
        estoque_minimo=1.0,
        ativo=ativo,
    )
    db.add(prod)
    db.commit()
    db.refresh(prod)
    return prod


def _make_jpeg_with_exif(width: int = 1600, height: int = 1200) -> bytes:
    img = Image.new("RGB", (width, height), color=(245, 245, 245))
    exif = Image.Exif()
    exif[271] = "CameraTeste"       # Make
    exif[272] = "ModeloSec01"       # Model
    exif[305] = "FirmwareSec01"     # Software
    buf = io.BytesIO()
    img.save(buf, format="JPEG", exif=exif, quality=90)
    return buf.getvalue()


def test_idempotencia_repeticao_identica_e_payload_divergente(db, owner, empresa):
    prod = _make_produto(db, empresa.id, "Farinha Idempotencia", estoque=5.0)
    key = f"idemp-{uuid.uuid4().hex}"

    payload = CompraManualCreate(
        fornecedor_nome="Fornecedor Idemp Ltda",
        numero_documento="DOC-IDEMP-01",
        data_emissao="2026-12-04",
        forma_pagamento="PIX",
        idempotency_key=key,
        itens=[
            ItemCompraManualCreate(
                produto_id=prod.id,
                quantidade=2.0,
                unidade="CX",
                fator_conversao=5.0,
                valor_unitario=25.0,
                valor_total=50.0,
                atualizar_custo=True,
            )
        ],
    )

    resp1 = criar_compra_manual(dados=payload, db=db, current_user=owner, empresa=empresa)
    resp2 = criar_compra_manual(dados=payload, db=db, current_user=owner, empresa=empresa)

    assert resp1.compra_id == resp2.compra_id
    assert resp1.chave_acesso == resp2.chave_acesso

    db.refresh(prod)
    # Somente 1 entrada: 5.0 + (2 * 5) = 15.0
    assert prod.quantidade_estoque == 15.0
    assert prod.custo_unitario == 5.0

    movs = db.query(MovimentacaoEstoque).filter(MovimentacaoEstoque.produto_id == prod.id).all()
    assert len(movs) == 1

    # Mesma chave com payload divergente -> 409 Conflict sem alterar estoque
    payload_divergente = CompraManualCreate(
        fornecedor_nome="Fornecedor Idemp Ltda",
        numero_documento="DOC-IDEMP-01",
        data_emissao="2026-12-04",
        forma_pagamento="PIX",
        idempotency_key=key,
        itens=[
            ItemCompraManualCreate(
                produto_id=prod.id,
                quantidade=3.0,
                unidade="CX",
                fator_conversao=5.0,
                valor_unitario=25.0,
                valor_total=75.0,
                atualizar_custo=True,
            )
        ],
    )
    with pytest.raises(HTTPException) as exc_info:
        criar_compra_manual(dados=payload_divergente, db=db, current_user=owner, empresa=empresa)
    assert exc_info.value.status_code == 409

    db.refresh(prod)
    assert prod.quantidade_estoque == 15.0


def test_idempotencia_isolamento_entre_empresas(db, owner, empresa):
    emp2 = Empresa(
        nome_empresarial=f"Empresa Sec01 B {uuid.uuid4().hex[:6]}",
        nome_fantasia="Empresa Sec01 B",
        cnpj=f"{uuid.uuid4().int % 10**14:014d}",
        cpf_proprietario="55566677788",
        email=f"empb.{uuid.uuid4().hex[:6]}@test.local",
        ativo=True,
    )
    db.add(emp2)
    db.commit()
    db.refresh(emp2)

    prod1 = _make_produto(db, empresa.id, "Item Emp1", estoque=1.0)
    prod2 = _make_produto(db, emp2.id, "Item Emp2", estoque=2.0)
    shared_key = f"shared-key-{uuid.uuid4().hex}"

    r1 = criar_compra_manual(
        dados=CompraManualCreate(
            fornecedor_nome="Forn A",
            idempotency_key=shared_key,
            itens=[ItemCompraManualCreate(produto_id=prod1.id, quantidade=1.0, valor_unitario=10.0, valor_total=10.0)],
        ),
        db=db,
        current_user=owner,
        empresa=empresa,
    )
    r2 = criar_compra_manual(
        dados=CompraManualCreate(
            fornecedor_nome="Forn B",
            idempotency_key=shared_key,
            itens=[ItemCompraManualCreate(produto_id=prod2.id, quantidade=2.0, valor_unitario=10.0, valor_total=20.0)],
        ),
        db=db,
        current_user=owner,
        empresa=emp2,
    )
    assert r1.compra_id != r2.compra_id
    db.refresh(prod1)
    db.refresh(prod2)
    assert prod1.quantidade_estoque == 2.0
    assert prod2.quantidade_estoque == 4.0


def test_rbac_operator_bloqueado_upload_e_compra_manual(db, operator, empresa):
    token_op = create_access_token(
        data={
            "sub": operator.email,
            "user_id": operator.id,
            "empresa_id": empresa.id,
            "role": UserRole.OPERATOR.value,
        }
    )
    client = TestClient(app)
    res_up = client.post(
        "/api/compras/upload-comprovante",
        headers={"Authorization": f"Bearer {token_op}"},
        files={"file": ("cupom.pdf", b"%PDF-1.4 test", "application/pdf")},
    )
    assert res_up.status_code == 403

    dummy_req = Request(scope={"type": "http", "method": "POST", "path": "/api/compras/upload-comprovante", "headers": []})
    with pytest.raises(HTTPException) as exc_up:
        upload_comprovante_compra(
            request=dummy_req,
            file=UploadFile(file=io.BytesIO(b"%PDF-1.4 test"), filename="cupom.pdf"),
            db=db,
            current_user=operator,
            empresa=empresa,
        )
    assert exc_up.value.status_code == 403


def test_validacoes_produto_inativo_servico_e_rollback_parcial(db, owner, empresa):
    prod_ok = _make_produto(db, empresa.id, "Prod Valido", estoque=10.0)
    prod_inativo = _make_produto(db, empresa.id, "Prod Inativo", ativo=False, estoque=10.0)
    prod_servico = _make_produto(db, empresa.id, "Prod Servico", tipo="SERVICO", estoque=0.0)

    # 1. Produto inativo -> 400 e rollback integral (prod_ok não muda)
    key_rollback = f"rollback-{uuid.uuid4().hex}"
    with pytest.raises(HTTPException) as exc1:
        criar_compra_manual(
            dados=CompraManualCreate(
                fornecedor_nome="Fornecedor Rollback",
                idempotency_key=key_rollback,
                itens=[
                    ItemCompraManualCreate(produto_id=prod_ok.id, quantidade=4.0, valor_unitario=10.0, valor_total=40.0),
                    ItemCompraManualCreate(produto_id=prod_inativo.id, quantidade=1.0, valor_unitario=10.0, valor_total=10.0),
                ],
            ),
            db=db,
            current_user=owner,
            empresa=empresa,
        )
    assert exc1.value.status_code == 400
    db.refresh(prod_ok)
    assert prod_ok.quantidade_estoque == 10.0
    assert (
        db.query(CompraManualIdempotencia)
        .filter(CompraManualIdempotencia.empresa_id == empresa.id, CompraManualIdempotencia.idempotency_key == key_rollback)
        .first()
        is None
    )

    # 2. Produto do tipo SERVICO -> 400
    with pytest.raises(HTTPException) as exc2:
        criar_compra_manual(
            dados=CompraManualCreate(
                fornecedor_nome="Fornecedor Servico",
                itens=[ItemCompraManualCreate(produto_id=prod_servico.id, quantidade=1.0, valor_unitario=10.0, valor_total=10.0)],
            ),
            db=db,
            current_user=owner,
            empresa=empresa,
        )
    assert exc2.value.status_code == 400

    # 3. Quantidade NaN/Inf -> 400
    with pytest.raises(HTTPException) as exc3:
        criar_compra_manual(
            dados=CompraManualCreate(
                fornecedor_nome="Fornecedor NaN",
                itens=[ItemCompraManualCreate(produto_id=prod_ok.id, quantidade=float("inf"), valor_unitario=10.0, valor_total=10.0)],
            ),
            db=db,
            current_user=owner,
            empresa=empresa,
        )
    assert exc3.value.status_code == 400


def test_decimal_precisao_quantidade_e_custo(db, owner, empresa):
    prod = _make_produto(db, empresa.id, "Prod Decimal", estoque=1.0)
    criar_compra_manual(
        dados=CompraManualCreate(
            fornecedor_nome="Fornecedor Decimal",
            itens=[
                ItemCompraManualCreate(
                    produto_id=prod.id,
                    quantidade=0.333,
                    unidade="KG",
                    fator_conversao=3.0,
                    valor_unitario=10.0,
                    valor_total=3.33,
                    atualizar_custo=True,
                )
            ],
        ),
        db=db,
        current_user=owner,
        empresa=empresa,
    )
    db.refresh(prod)
    assert prod.quantidade_estoque == pytest.approx(1.999, abs=1e-4)
    assert prod.custo_unitario == pytest.approx(3.3333, abs=1e-4)


def test_upload_remove_exif_preserva_resolucao_e_limpa_orfaos(db, owner, empresa):
    dummy_req = Request(scope={"type": "http", "method": "POST", "path": "/api/compras/upload-comprovante", "headers": []})
    jpeg_exif = _make_jpeg_with_exif(1600, 1200)

    # 1. Upload de imagem com EXIF deve remover metadados e preservar resolução > 800px
    res_img = upload_comprovante_compra(
        request=dummy_req,
        file=UploadFile(file=io.BytesIO(jpeg_exif), filename="cupom_camera.jpg"),
        db=db,
        current_user=owner,
        empresa=empresa,
    )
    safe_name = res_img.url.split("/")[-1]
    stream_info = storage_service.get_comprovante_stream(safe_name, empresa.id)
    assert stream_info is not None
    stream, _, _, _ = stream_info
    saved_bytes = stream.read()
    stream.close()

    with Image.open(io.BytesIO(saved_bytes)) as saved_img:
        assert saved_img.size == (1600, 1200)
        assert len(saved_img.getexif()) == 0

    # 2. Anexo cross-tenant é bloqueado em POST /manual
    prod = _make_produto(db, empresa.id, "Prod Anexo", estoque=1.0)
    with pytest.raises(HTTPException) as exc_cross:
        criar_compra_manual(
            dados=CompraManualCreate(
                fornecedor_nome="Fornecedor Cross",
                anexo_url=f"/api/compras/comprovantes/emp_{empresa.id + 999}_invasao.jpg",
                itens=[ItemCompraManualCreate(produto_id=prod.id, quantidade=1.0, valor_unitario=10.0, valor_total=10.0)],
            ),
            db=db,
            current_user=owner,
            empresa=empresa,
        )
    assert exc_cross.value.status_code == 403

    # 3. Vincular o comprovante válido na compra marca status=VINCULADO
    criar_compra_manual(
        dados=CompraManualCreate(
            fornecedor_nome="Fornecedor Anexo OK",
            anexo_url=res_img.url,
            anexo_nome=res_img.nome_original,
            anexo_tipo=res_img.tipo,
            itens=[ItemCompraManualCreate(produto_id=prod.id, quantidade=1.0, valor_unitario=10.0, valor_total=10.0)],
        ),
        db=db,
        current_user=owner,
        empresa=empresa,
    )
    up_linked = db.query(CompraComprovanteUpload).filter(CompraComprovanteUpload.safe_filename == safe_name).first()
    assert up_linked is not None
    assert up_linked.status == "VINCULADO"

    # 4. Upload órfão expirado é removido pela rotina sem afetar o vinculado
    res_orphan = upload_comprovante_compra(
        request=dummy_req,
        file=UploadFile(file=io.BytesIO(b"%PDF-1.4 orphan"), filename="orfao.pdf"),
        db=db,
        current_user=owner,
        empresa=empresa,
    )
    orphan_name = res_orphan.url.split("/")[-1]
    up_orphan = db.query(CompraComprovanteUpload).filter(CompraComprovanteUpload.safe_filename == orphan_name).first()
    assert up_orphan is not None
    up_orphan.expires_at = datetime.utcnow() - timedelta(hours=3)
    db.commit()

    limpos = cleanup_expired_orphan_comprovantes(db, grace_minutes=60)
    assert limpos >= 1
    assert storage_service.get_comprovante_stream(orphan_name, empresa.id) is None
    assert storage_service.get_comprovante_stream(safe_name, empresa.id) is not None
