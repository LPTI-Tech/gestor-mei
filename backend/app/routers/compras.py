import os
import re
import time
import uuid
import json
import hmac
import hashlib
import logging
import math
from decimal import Decimal, ROUND_HALF_UP
from typing import List, Optional, Tuple
from datetime import datetime, timedelta
from collections import defaultdict

from fastapi import APIRouter, Depends, HTTPException, Header, Query, UploadFile, File, Request, status
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError
from sqlalchemy import desc, func

from app.database import get_db
from app.models.empresa import Empresa
from app.models.empresa_consultor import EmpresaConsultor
from app.models.user import User, UserRole
from app.models.produto import Produto
from app.models.fornecedor import Fornecedor
from app.models.nfe import (
    NfeImportada,
    ItemNfeImportada,
    CompraManualIdempotencia,
    CompraComprovanteUpload,
)
from app.models.estoque import MovimentacaoEstoque
from app.dependencies import (
    get_current_user,
    get_current_empresa,
    require_consultor_or_admin,
    require_active_password,
    require_non_operator,
)
from app.rate_limiter import limiter
from app.services.storage_service import storage_service
from app.services.image_service import sanitize_comprovante_image
from app.utils.security_upload import (
    MAX_COMPROVANTE_SIZE_BYTES,
    read_file_sync_with_size_limit,
    validate_magic_bytes_comprovante,
    generate_secure_comprovante_filename,
)
from app.schemas.compras import (
    CompraItemResumo,
    CompraDetalheResponse,
    ItemCompraResponse,
    ResumoComprasResponse,
    UltimaCompraInfo,
    FornecedorPrincipalInfo,
    MesCompraInfo,
    CompraManualCreate,
    CompraManualResponse,
    FornecedorResponse,
    UploadComprovanteResponse,
)

logger = logging.getLogger("gestor_mei.compras")

COMPROVANTE_ORPHAN_TTL_HOURS = 24
IDEMPOTENCIA_TTL_HOURS = 24

router = APIRouter(prefix="/compras", tags=["Módulo de Compras (NF-e e Manual)"])


def _clean_digits(val: Optional[str]) -> str:
    if not val:
        return ""
    return re.sub(r"\D", "", val)


def _to_finite_decimal(value: Optional[float], field_name: str, *, allow_zero: bool) -> Decimal:
    if value is None or isinstance(value, bool) or not isinstance(value, (int, float)):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Campo '{field_name}' inválido."
        )
    fval = float(value)
    if not math.isfinite(fval):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Campo '{field_name}' deve ser um número finito."
        )
    if allow_zero and fval < 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Campo '{field_name}' não pode ser negativo."
        )
    if not allow_zero and fval <= 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Campo '{field_name}' deve ser maior que zero."
        )
    return Decimal(str(fval))


def _compute_compra_manual_sha256(empresa_id: int, dados: CompraManualCreate) -> str:
    canonical = {
        "empresa_id": empresa_id,
        "fornecedor_nome": (dados.fornecedor_nome or "").strip(),
        "fornecedor_cnpj_cpf": _clean_digits(dados.fornecedor_cnpj_cpf),
        "fornecedor_telefone": (dados.fornecedor_telefone or "").strip(),
        "fornecedor_uf": (dados.fornecedor_uf or "").strip().upper(),
        "fornecedor_cidade": (dados.fornecedor_cidade or "").strip(),
        "numero_documento": (dados.numero_documento or "").strip(),
        "serie": (dados.serie or "MAN").strip(),
        "data_emissao": (dados.data_emissao or "").strip(),
        "forma_pagamento": (dados.forma_pagamento or "OUTRO").strip().upper(),
        "observacao": (dados.observacao or "").strip(),
        "anexo_url": (dados.anexo_url or "").strip(),
        "anexo_nome": (dados.anexo_nome or "").strip(),
        "anexo_tipo": (dados.anexo_tipo or "").strip().upper(),
        "itens": [
            {
                "produto_id": int(it.produto_id),
                "quantidade": str(Decimal(str(float(it.quantidade))).normalize()),
                "unidade": (it.unidade or "UN").strip().upper(),
                "fator_conversao": str(Decimal(str(float(it.fator_conversao))).normalize()),
                "valor_unitario": str(Decimal(str(float(it.valor_unitario))).normalize()),
                "valor_total": str(Decimal(str(float(it.valor_total))).normalize()),
                "atualizar_custo": bool(it.atualizar_custo),
            }
            for it in dados.itens
        ],
    }
    raw = json.dumps(canonical, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def _validate_anexo_url_for_empresa(anexo_url: Optional[str], empresa_id: int) -> Optional[str]:
    """
    Valida que anexo_url pertence à empresa autenticada e não contém travessia de diretório
    nem referências externas. Retorna o safe_filename quando aplicável.
    """
    if not anexo_url:
        return None

    clean_url = anexo_url.strip()
    if not clean_url:
        return None

    if ".." in clean_url or "\\" in clean_url or "://" in clean_url or clean_url.startswith("//"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="URL de comprovante inválida."
        )

    api_prefix = "/api/compras/comprovantes/"
    legacy_prefix = "/uploads/comprovantes/"

    if clean_url.startswith(api_prefix):
        fname = clean_url[len(api_prefix):]
        if not fname or "/" in fname:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Nome de comprovante inválido."
            )
        if not fname.startswith(f"emp_{empresa_id}_"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Comprovante anexado pertence a outra empresa ou não é autorizado."
            )
        return fname

    if clean_url.startswith(legacy_prefix):
        fname = clean_url[len(legacy_prefix):]
        if not fname or "/" in fname:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Nome de comprovante inválido."
            )
        if fname.startswith("emp_") and not fname.startswith(f"emp_{empresa_id}_"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Comprovante anexado pertence a outra empresa."
            )
        return fname

    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Formato de URL de comprovante não suportado."
    )


def cleanup_expired_orphan_comprovantes(db: Session, grace_minutes: int = 60) -> int:
    """
    Remove comprovantes órfãos (status='PENDENTE' além de expires_at + grace_minutes)
    que não tenham sido vinculados a nenhuma compra em NfeImportada.
    Nunca remove arquivos referenciados por NfeImportada.anexo_url.
    """
    cutoff = datetime.utcnow() - timedelta(minutes=grace_minutes)
    query = db.query(CompraComprovanteUpload).filter(
        CompraComprovanteUpload.status == "PENDENTE",
        CompraComprovanteUpload.expires_at < cutoff,
    )
    bind = db.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        query = query.with_for_update(skip_locked=True)

    candidatos = query.all()
    if not candidatos:
        return 0

    limpos = 0
    for up in candidatos:
        vinculado = (
            db.query(NfeImportada.id)
            .filter(
                NfeImportada.empresa_id == up.empresa_id,
                NfeImportada.anexo_url.contains(up.safe_filename),
            )
            .first()
        )
        if vinculado:
            up.status = "VINCULADO"
            up.compra_id = vinculado[0]
            up.linked_at = up.linked_at or datetime.utcnow()
            continue

        try:
            storage_service.delete_comprovante(up.safe_filename, up.empresa_id)
        except Exception as exc:
            logger.warning(f"[COMPRA CLEANUP] Falha ao remover comprovante órfão '{up.safe_filename}': {exc}")
        up.status = "EXPIRADO"
        limpos += 1

    db.commit()
    return limpos


# =======================================================
# Upload e Download Seguro de Comprovantes (JPG, PNG, WEBP, PDF)
# =======================================================

@router.post("/upload-comprovante", response_model=UploadComprovanteResponse)
@limiter.limit("20/minute")
def upload_comprovante_compra(
    request: Request,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_non_operator),
    empresa: Empresa = Depends(get_current_empresa),
):
    """
    Realiza o upload seguro de comprovante de compra manual (recibo, cupom ou nota).
    - Exige perfil não-operador e senha ativa (require_non_operator).
    - Valida assinatura binária (Magic Bytes), limita tamanho a 10MB via streaming.
    - Remove metadados EXIF de imagens (JPG, PNG, WEBP) mantendo resolução adequada.
    - Registra controle em compra_comprovante_uploads para rastreio e limpeza de órfãos.
    """
    if current_user.role in (UserRole.OPERATOR, UserRole.OPERADOR):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Operadores não possuem permissão para enviar comprovantes de compra."
        )

    if not file or not file.filename:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Nenhum arquivo enviado."
        )

    # 1. Gera nome seguro e valida extensão
    safe_name, ext = generate_secure_comprovante_filename(empresa.id, file.filename)

    # 2. Lê conteúdo em streaming com teto de 10 MB (evita DoS de memória)
    content = read_file_sync_with_size_limit(file, MAX_COMPROVANTE_SIZE_BYTES)

    # 3. Validação estrita por assinatura de Magic Bytes
    validate_magic_bytes_comprovante(content, ext)

    # 4. Sanitização server-side de imagens (remove EXIF/GPS mantendo resolução legível)
    effective_content_type = file.content_type
    if ext.lower() != ".pdf":
        try:
            content, effective_content_type = sanitize_comprovante_image(content, ext)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc)
            )
        validate_magic_bytes_comprovante(content, ext)
    else:
        effective_content_type = "application/pdf"

    # 5. Salva no storage (Cloudflare R2 com fallback transparente para disco local)
    storage_service.save_comprovante(content, safe_name, empresa.id, content_type=effective_content_type)

    # 6. Registra upload pendente para rastreabilidade e futura limpeza de órfãos
    if isinstance(db, Session):
        now_utc = datetime.utcnow()
        upload_rec = CompraComprovanteUpload(
            empresa_id=empresa.id,
            usuario_id=current_user.id,
            safe_filename=safe_name,
            original_filename=file.filename[:255],
            content_type=effective_content_type,
            file_sha256=hashlib.sha256(content).hexdigest(),
            status="PENDENTE",
            created_at=now_utc,
            expires_at=now_utc + timedelta(hours=COMPROVANTE_ORPHAN_TTL_HOURS),
        )
        db.add(upload_rec)
        db.commit()

    # URL relativa protegida via endpoint da API
    relative_url = f"/api/compras/comprovantes/{safe_name}"
    tipo_formatado = ext.replace(".", "").upper()

    return UploadComprovanteResponse(
        url=relative_url,
        nome_original=file.filename,
        tipo=tipo_formatado
    )


@router.get("/comprovantes/{filename}")
def download_comprovante_compra(
    filename: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_active_password),
):
    """
    Download seguro e autenticado de comprovante de compra.
    Impede Path Traversal, valida isolamento multi-tenant relacional por empresa_id,
    recupera o arquivo via StorageService (Cloudflare R2 ou fallback local) e injeta headers de proteção (CSP/nosniff).
    """
    safe_filename = os.path.basename(filename)
    if safe_filename != filename or ".." in filename:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Nome de arquivo inválido.")

    # 1. Validação relacional multi-tenant no banco de dados (NfeImportada)
    compra_associada = (
        db.query(NfeImportada)
        .filter(NfeImportada.anexo_url.contains(safe_filename))
        .first()
    )

    role_str = current_user.role.value if hasattr(current_user.role, "value") else str(current_user.role)
    is_master = role_str.upper() == "MASTER"

    if not is_master:
        if compra_associada:
            if current_user.role == UserRole.CONSULTOR:
                tem_vinculo = db.query(EmpresaConsultor).filter(
                    EmpresaConsultor.empresa_id == compra_associada.empresa_id,
                    EmpresaConsultor.user_id == current_user.id,
                    EmpresaConsultor.ativo == True
                ).first()
                if not tem_vinculo and current_user.empresa_id != compra_associada.empresa_id:
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="Acesso não autorizado a este comprovante."
                    )
            elif compra_associada.empresa_id != current_user.empresa_id:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Acesso não autorizado a este comprovante de outra empresa."
                )
        else:
            # Caso o comprovante tenha sido recém-enviado e ainda não vinculado:
            # Valida prefixo gerado (emp_<empresa_id>_...)
            prefix_expected = f"emp_{current_user.empresa_id}_"
            if not safe_filename.startswith(prefix_expected):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Acesso não autorizado a este comprovante."
                )

    # 2. Resolução do arquivo via StorageService (Cloudflare R2 com fallback local)
    target_empresa_id = compra_associada.empresa_id if compra_associada else None
    if not target_empresa_id and safe_filename.startswith("emp_"):
        parts = safe_filename.split("_")
        if len(parts) >= 2 and parts[1].isdigit():
            target_empresa_id = int(parts[1])
    if not target_empresa_id:
        target_empresa_id = current_user.empresa_id
    stream_data = storage_service.get_comprovante_stream(safe_filename, target_empresa_id)

    if not stream_data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Comprovante não encontrado no armazenamento."
        )

    file_stream, media_type, file_size, provider_name = stream_data

    def iter_stream():
        try:
            while True:
                chunk = file_stream.read(65536)
                if not chunk:
                    break
                yield chunk
        finally:
            if hasattr(file_stream, "close"):
                file_stream.close()

    headers = {
        "Content-Disposition": f"inline; filename={safe_filename}",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "X-Storage-Provider": provider_name,
    }
    if file_size > 0:
        headers["Content-Length"] = str(file_size)

    return StreamingResponse(
        iter_stream(),
        media_type=media_type,
        headers=headers,
    )


# =======================================================
# Fornecedores (Sugestões e Autocomplete)
# =======================================================

@router.get("/fornecedores/sugestoes", response_model=List[FornecedorResponse])
def listar_sugestoes_fornecedores(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    empresa: Empresa = Depends(get_current_empresa),
):
    """
    Retorna a lista de fornecedores cadastrados na empresa para preenchimento ágil.
    """
    fornecedores = (
        db.query(Fornecedor)
        .filter(Fornecedor.empresa_id == empresa.id, Fornecedor.ativo == True)
        .order_by(Fornecedor.nome.asc())
        .all()
    )
    return fornecedores


# =======================================================
# Lançamento de Compra Manual (Sprint 8B)
# =======================================================

@router.post("/manual", response_model=CompraManualResponse, status_code=status.HTTP_201_CREATED)
def criar_compra_manual(
    dados: CompraManualCreate,
    idempotency_key_header: Optional[str] = Header(None, alias="Idempotency-Key"),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_non_operator),
    empresa: Empresa = Depends(get_current_empresa),
):
    """
    Efetiva o lançamento de uma Compra Manual com hardening transacional (COMPRA-SEC-01):
    1. Garante idempotência persistida em compra_manual_idempotencia (por empresa + chave + SHA-256).
    2. Valida números finitos, anexo_url pertencente ao tenant e produtos ativos do tipo PRODUTO.
    3. Trava produtos em ordem determinística (ORDER BY id ASC FOR UPDATE no PostgreSQL).
    4. Calcula quantidades, custos e totais com Decimal (ROUND_HALF_UP) e atualiza estoque atomicamente.
    5. Vincula upload de comprovante pendente (se existir) e efetiva em commit único.
    """
    # Operador não pode lançar compras
    if current_user.role in (UserRole.OPERATOR, UserRole.OPERADOR):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Operadores não possuem permissão para realizar compras ou entrada de estoque."
        )

    if not dados.itens:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A compra deve possuir ao menos 1 item."
        )

    header_val = idempotency_key_header if isinstance(idempotency_key_header, str) else None
    effective_idemp_key = (dados.idempotency_key or header_val or "").strip() or None
    if effective_idemp_key is not None and (len(effective_idemp_key) < 8 or len(effective_idemp_key) > 128):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Chave de idempotência deve possuir entre 8 e 128 caracteres."
        )

    anexo_safe_filename = _validate_anexo_url_for_empresa(dados.anexo_url, empresa.id)

    # Pré-validação numérica com Decimal e finitude
    itens_calculados: List[Tuple[object, Decimal, Decimal, Decimal, Decimal, Decimal, Decimal]] = []
    valor_total_compra_dec = Decimal("0.00")
    for idx, item in enumerate(dados.itens, start=1):
        qtd_dec = _to_finite_decimal(item.quantidade, f"itens[{idx}].quantidade", allow_zero=False)
        fator_dec = _to_finite_decimal(item.fator_conversao, f"itens[{idx}].fator_conversao", allow_zero=False)
        v_un_dec = _to_finite_decimal(item.valor_unitario, f"itens[{idx}].valor_unitario", allow_zero=True)
        v_tot_dec = _to_finite_decimal(item.valor_total, f"itens[{idx}].valor_total", allow_zero=True)

        qtd_entrada_dec = (qtd_dec * fator_dec).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
        if qtd_entrada_dec <= 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Quantidade de entrada calculada para o item #{idx} deve ser maior que zero."
            )
        custo_unit_dec = (v_un_dec / fator_dec).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
        valor_total_compra_dec += v_tot_dec
        itens_calculados.append((item, qtd_dec, fator_dec, qtd_entrada_dec, v_un_dec, custo_unit_dec, v_tot_dec))

    valor_total_compra_dec = valor_total_compra_dec.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    request_sha256 = _compute_compra_manual_sha256(empresa.id, dados)

    bind = db.get_bind()
    is_pg = bind is not None and bind.dialect.name == "postgresql"
    idemp_record: Optional[CompraManualIdempotencia] = None

    try:
        # 0. Controle de idempotência persistido dentro da mesma transação ativa (sem db.begin())
        if effective_idemp_key:
            idemp_query = db.query(CompraManualIdempotencia).filter(
                CompraManualIdempotencia.empresa_id == empresa.id,
                CompraManualIdempotencia.idempotency_key == effective_idemp_key,
            )
            if is_pg:
                idemp_query = idemp_query.with_for_update()
            existing_idemp = idemp_query.first()

            if existing_idemp:
                if existing_idemp.status == "CONCLUIDA":
                    if hmac.compare_digest(existing_idemp.request_sha256, request_sha256) and existing_idemp.response_json:
                        return CompraManualResponse(**json.loads(existing_idemp.response_json))
                    db.rollback()
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="Chave de idempotência já utilizada com dados divergentes."
                    )
                db.rollback()
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Compra manual já está em processamento para esta chave de idempotência."
                )

            now_utc = datetime.utcnow()
            idemp_record = CompraManualIdempotencia(
                empresa_id=empresa.id,
                idempotency_key=effective_idemp_key,
                request_sha256=request_sha256,
                status="PROCESSANDO",
                created_at=now_utc,
                expires_at=now_utc + timedelta(hours=IDEMPOTENCIA_TTL_HOURS),
            )
            db.add(idemp_record)
            try:
                db.flush()
            except IntegrityError:
                db.rollback()
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Requisição duplicada em processamento ou já concluída para esta chave de idempotência."
                )

        # 1. Tratamento do Fornecedor (Reutiliza ou Cadastra automaticamente)
        nome_forn = dados.fornecedor_nome.strip()
        cnpj_cpf_limpo = _clean_digits(dados.fornecedor_cnpj_cpf) if dados.fornecedor_cnpj_cpf else ""

        fornecedor_existente = None
        if cnpj_cpf_limpo:
            fornecedor_existente = (
                db.query(Fornecedor)
                .filter(
                    Fornecedor.empresa_id == empresa.id,
                    Fornecedor.cnpj_cpf == cnpj_cpf_limpo
                )
                .first()
            )

        if not fornecedor_existente:
            fornecedor_existente = (
                db.query(Fornecedor)
                .filter(
                    Fornecedor.empresa_id == empresa.id,
                    func.lower(Fornecedor.nome) == nome_forn.lower()
                )
                .first()
            )

        if fornecedor_existente:
            if cnpj_cpf_limpo and not fornecedor_existente.cnpj_cpf:
                fornecedor_existente.cnpj_cpf = cnpj_cpf_limpo
            if dados.fornecedor_telefone and not fornecedor_existente.telefone:
                fornecedor_existente.telefone = dados.fornecedor_telefone
            if dados.fornecedor_uf and not fornecedor_existente.uf:
                fornecedor_existente.uf = dados.fornecedor_uf.upper()
            if dados.fornecedor_cidade and not fornecedor_existente.cidade:
                fornecedor_existente.cidade = dados.fornecedor_cidade
        else:
            novo_fornecedor = Fornecedor(
                empresa_id=empresa.id,
                nome=nome_forn,
                cnpj_cpf=cnpj_cpf_limpo if cnpj_cpf_limpo else None,
                telefone=dados.fornecedor_telefone,
                uf=dados.fornecedor_uf.upper() if dados.fornecedor_uf else None,
                cidade=dados.fornecedor_cidade,
                ativo=True,
                created_at=datetime.utcnow()
            )
            db.add(novo_fornecedor)
            db.flush()

        # 2. Gera chave única e número do documento
        timestamp_str = datetime.utcnow().strftime("%Y%m%d%H%M%S")
        random_suffix = uuid.uuid4().hex[:6].upper()
        chave_acesso = f"MAN-{empresa.id}-{timestamp_str}-{random_suffix}"

        numero_doc = (dados.numero_documento or "").strip()
        if not numero_doc:
            numero_doc = f"MAN-{int(time.time()) % 1000000:06d}"

        data_emissao_str = dados.data_emissao or datetime.utcnow().strftime("%Y-%m-%d")

        # 3. Cria registro unificado de compra
        compra_db = NfeImportada(
            empresa_id=empresa.id,
            chave_acesso=chave_acesso,
            numero_nota=numero_doc,
            serie=dados.serie or "MAN",
            data_emissao=data_emissao_str,
            valor_total=float(valor_total_compra_dec),
            fornecedor_cnpj=cnpj_cpf_limpo or "00000000000000",
            fornecedor_nome=nome_forn,
            fornecedor_uf=dados.fornecedor_uf.upper() if dados.fornecedor_uf else None,
            total_itens=len(dados.itens),
            usuario_id=current_user.id,
            data_importacao=datetime.utcnow(),
            observacao=dados.observacao,
            origem="MANUAL",
            forma_pagamento=dados.forma_pagamento or "OUTRO",
            anexo_url=dados.anexo_url,
            anexo_nome=dados.anexo_nome,
            anexo_tipo=dados.anexo_tipo,
        )
        db.add(compra_db)
        db.flush()

        # 4. Lock pessimista ordenado em Produto (PostgreSQL: ORDER BY id ASC FOR UPDATE)
        produto_ids_ordenados = sorted({item.produto_id for item in dados.itens})
        produtos_query = (
            db.query(Produto)
            .filter(
                Produto.empresa_id == empresa.id,
                Produto.id.in_(produto_ids_ordenados),
            )
            .order_by(Produto.id.asc())
        )
        if is_pg:
            produtos_query = produtos_query.with_for_update()

        produtos_map = {p.id: p for p in produtos_query.all()}

        for item, qtd_dec, fator_dec, qtd_entrada_dec, v_un_dec, custo_unit_dec, v_tot_dec in itens_calculados:
            produto = produtos_map.get(item.produto_id)
            if not produto:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Produto ID {item.produto_id} não encontrado no catálogo da empresa."
                )
            if not produto.ativo:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Produto ID {produto.id} está inativo e não pode receber movimentação de estoque."
                )
            if (produto.tipo or "").strip().upper() != "PRODUTO":
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Item ID {produto.id} é do tipo serviço e não permite movimentação de estoque."
                )

            fator = float(fator_dec)
            qtd_comercial = float(qtd_dec)
            qtd_entrada = float(qtd_entrada_dec)
            custo_unit_calculado = float(custo_unit_dec)
            v_unitario = float(v_un_dec)
            v_total_item = float(v_tot_dec.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))

            item_db = ItemNfeImportada(
                nfe_importada_id=compra_db.id,
                produto_id=produto.id,
                codigo_fornecedor=f"MAN-{produto.id}",
                descricao_fornecedor=produto.nome,
                unidade_comercial=item.unidade or "UN",
                quantidade_comercial=qtd_comercial,
                fator_conversao=fator,
                quantidade_entrada=qtd_entrada,
                valor_unitario_nota=v_unitario,
                custo_unitario_calculado=custo_unit_calculado,
                valor_total=v_total_item,
            )
            db.add(item_db)

            # Atualização atômica de estoque no banco (evita lost update)
            update_values = {
                Produto.quantidade_estoque: func.coalesce(Produto.quantidade_estoque, 0.0) + qtd_entrada
            }
            if item.atualizar_custo:
                update_values[Produto.custo_unitario] = custo_unit_calculado

            db.query(Produto).filter(
                Produto.id == produto.id,
                Produto.empresa_id == empresa.id,
            ).update(update_values, synchronize_session=False)
            db.flush()
            db.refresh(produto)

            obs_mov = (
                f"Compra Manual doc {numero_doc} | "
                f"Fornecedor: {nome_forn} | "
                f"Qtd: {qtd_comercial} {item.unidade} (Fator {fator} -> +{qtd_entrada})"
            )
            mov = MovimentacaoEstoque(
                empresa_id=empresa.id,
                produto_id=produto.id,
                tipo="ENTRADA",
                quantidade=qtd_entrada,
                motivo="Compra Manual",
                usuario_id=current_user.id,
                data_movimentacao=datetime.utcnow(),
                observacao=obs_mov,
            )
            db.add(mov)

        # 5. Vincula registro de upload de comprovante, se existir
        if anexo_safe_filename:
            upload_rec = (
                db.query(CompraComprovanteUpload)
                .filter(
                    CompraComprovanteUpload.empresa_id == empresa.id,
                    CompraComprovanteUpload.safe_filename == anexo_safe_filename,
                )
                .first()
            )
            if upload_rec:
                upload_rec.status = "VINCULADO"
                upload_rec.compra_id = compra_db.id
                upload_rec.linked_at = datetime.utcnow()

        response_obj = CompraManualResponse(
            sucesso=True,
            mensagem=f"Compra Manual {numero_doc} registrada com sucesso! {len(dados.itens)} produto(s) deram entrada no estoque.",
            compra_id=compra_db.id,
            chave_acesso=chave_acesso,
            numero_documento=numero_doc,
            valor_total=compra_db.valor_total,
            total_itens=compra_db.total_itens,
        )

        if idemp_record is not None:
            idemp_record.status = "CONCLUIDA"
            idemp_record.compra_id = compra_db.id
            idemp_record.response_json = response_obj.model_dump_json()

        db.commit()
        return response_obj

    except HTTPException:
        db.rollback()
        raise
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Conflito de integridade ou concorrência ao registrar compra manual."
        )
    except Exception:
        db.rollback()
        raise


# =======================================================
# Consultas e Histórico de Compras (NF-e + Manual)
# =======================================================

@router.get("/resumo", response_model=ResumoComprasResponse)
def get_resumo_compras(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_consultor_or_admin),
    empresa: Empresa = Depends(get_current_empresa),
):
    """
    Retorna os indicadores consolidados de Compras para o Dashboard:
    Total comprado no mês, ano, evolução e fornecedores principais.
    """
    notas = (
        db.query(NfeImportada)
        .filter(NfeImportada.empresa_id == empresa.id)
        .order_by(NfeImportada.data_importacao.desc())
        .all()
    )

    now = datetime.utcnow()
    ano_atual = now.year
    mes_atual = now.month

    total_comprado_mes = 0.0
    total_comprado_ano = 0.0
    numero_notas_mes = 0
    numero_notas_total = len(notas)

    ultima_compra_info: Optional[UltimaCompraInfo] = None
    if notas:
        primeira = notas[0]
        ultima_compra_info = UltimaCompraInfo(
            id=primeira.id,
            numero_nota=primeira.numero_nota,
            fornecedor_nome=primeira.fornecedor_nome,
            valor_total=primeira.valor_total,
            data=primeira.data_importacao,
        )

    fornecedores_map = defaultdict(lambda: {"nome": "", "total": 0.0, "qtd": 0})
    meses_map = defaultdict(lambda: {"valor": 0.0, "qtd": 0})

    nomes_meses = [
        "Jan", "Fev", "Mar", "Abr", "Mai", "Jun",
        "Jul", "Ago", "Set", "Out", "Nov", "Dez"
    ]

    for n in notas:
        dt = n.data_importacao
        v = n.valor_total or 0.0

        if dt.year == ano_atual:
            total_comprado_ano += v
            if dt.month == mes_atual:
                total_comprado_mes += v
                numero_notas_mes += 1

            mes_label = f"{nomes_meses[dt.month - 1]}/{str(dt.year)[2:]}"
            meses_map[mes_label]["valor"] += v
            meses_map[mes_label]["qtd"] += 1

        forn_key = n.fornecedor_cnpj if n.fornecedor_cnpj and n.fornecedor_cnpj != "00000000000000" else n.fornecedor_nome
        fornecedores_map[forn_key]["nome"] = n.fornecedor_nome
        fornecedores_map[forn_key]["total"] += v
        fornecedores_map[forn_key]["qtd"] += 1

    # Identifica fornecedor principal e top fornecedores
    sorted_fornecedores = sorted(
        fornecedores_map.items(),
        key=lambda item: item[1]["total"],
        reverse=True
    )

    top_fornecedores: List[FornecedorPrincipalInfo] = []
    for f_id, dados in sorted_fornecedores[:5]:
        top_fornecedores.append(
            FornecedorPrincipalInfo(
                nome=dados["nome"],
                cnpj=f_id,
                total_comprado=round(dados["total"], 2),
                quantidade_notas=dados["qtd"],
            )
        )

    fornecedor_principal_info = top_fornecedores[0] if top_fornecedores else None

    # Monta evolução dos meses
    compras_por_mes: List[MesCompraInfo] = []
    for m_label, m_dados in meses_map.items():
        compras_por_mes.append(
            MesCompraInfo(
                mes=m_label,
                valor=round(m_dados["valor"], 2),
                quantidade_notas=m_dados["qtd"],
            )
        )

    return ResumoComprasResponse(
        total_comprado_mes=round(total_comprado_mes, 2),
        total_comprado_ano=round(total_comprado_ano, 2),
        numero_notas_mes=numero_notas_mes,
        numero_notas_total=numero_notas_total,
        ultima_compra=ultima_compra_info,
        fornecedor_principal=fornecedor_principal_info,
        compras_por_mes=compras_por_mes,
        top_fornecedores=top_fornecedores,
    )


@router.get("", response_model=List[CompraItemResumo])
def listar_compras(
    busca: Optional[str] = None,
    origem: Optional[str] = None,
    ano: Optional[int] = None,
    mes: Optional[int] = None,
    limit: int = Query(default=100, le=500),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    empresa: Empresa = Depends(get_current_empresa),
):
    """
    Lista o histórico completo de compras (XML NF-e e Manuais).
    Suporta filtro por busca textual, origem ('XML_NFE' ou 'MANUAL'), ano e mês.
    """
    query = (
        db.query(NfeImportada)
        .filter(NfeImportada.empresa_id == empresa.id)
    )

    if origem:
        query = query.filter(NfeImportada.origem == origem)

    if busca:
        busca_term = f"%{busca.strip()}%"
        query = query.filter(
            (NfeImportada.fornecedor_nome.ilike(busca_term)) |
            (NfeImportada.fornecedor_cnpj.ilike(busca_term)) |
            (NfeImportada.numero_nota.ilike(busca_term)) |
            (NfeImportada.chave_acesso.ilike(busca_term))
        )

    limit_val = limit if isinstance(limit, int) else (getattr(limit, "default", 100) or 100)
    compras = query.order_by(NfeImportada.data_importacao.desc()).limit(limit_val).all()

    result: List[CompraItemResumo] = []
    for n in compras:
        if ano and n.data_importacao.year != ano:
            continue
        if mes and n.data_importacao.month != mes:
            continue

        result.append(
            CompraItemResumo(
                id=n.id,
                empresa_id=n.empresa_id,
                chave_acesso=n.chave_acesso,
                numero_nota=n.numero_nota,
                serie=n.serie,
                data_emissao=n.data_emissao,
                valor_total=n.valor_total,
                fornecedor_cnpj=n.fornecedor_cnpj,
                fornecedor_nome=n.fornecedor_nome,
                fornecedor_uf=n.fornecedor_uf,
                total_itens=n.total_itens,
                data_importacao=n.data_importacao,
                usuario_nome=n.usuario.nome if n.usuario else None,
                observacao=n.observacao,
                origem=getattr(n, "origem", "XML_NFE") or "XML_NFE",
                forma_pagamento=getattr(n, "forma_pagamento", None),
                anexo_url=getattr(n, "anexo_url", None),
                anexo_nome=getattr(n, "anexo_nome", None),
                anexo_tipo=getattr(n, "anexo_tipo", None),
            )
        )
    return result


@router.get("/{compra_id}", response_model=CompraDetalheResponse)
def obter_detalhes_compra(
    compra_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    empresa: Empresa = Depends(get_current_empresa),
):
    """
    Retorna os detalhes completos de uma compra (NF-e ou Manual),
    incluindo itens, fator de conversão, custos e anexos.
    """
    nfe = (
        db.query(NfeImportada)
        .filter(NfeImportada.id == compra_id, NfeImportada.empresa_id == empresa.id)
        .first()
    )

    if not nfe:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Compra / Nota Fiscal não encontrada."
        )

    itens_response: List[ItemCompraResponse] = []
    for it in nfe.itens:
        itens_response.append(
            ItemCompraResponse(
                id=it.id,
                produto_id=it.produto_id,
                produto_nome=it.produto.nome if it.produto else None,
                codigo_fornecedor=it.codigo_fornecedor,
                descricao_fornecedor=it.descricao_fornecedor,
                unidade_comercial=it.unidade_comercial,
                quantidade_comercial=it.quantidade_comercial,
                fator_conversao=it.fator_conversao,
                quantidade_entrada=it.quantidade_entrada,
                valor_unitario_nota=it.valor_unitario_nota,
                custo_unitario_calculado=it.custo_unitario_calculado,
                valor_total=it.valor_total,
            )
        )

    return CompraDetalheResponse(
        id=nfe.id,
        empresa_id=nfe.empresa_id,
        chave_acesso=nfe.chave_acesso,
        numero_nota=nfe.numero_nota,
        serie=nfe.serie,
        data_emissao=nfe.data_emissao,
        valor_total=nfe.valor_total,
        fornecedor_cnpj=nfe.fornecedor_cnpj,
        fornecedor_nome=nfe.fornecedor_nome,
        fornecedor_uf=nfe.fornecedor_uf,
        total_itens=nfe.total_itens,
        data_importacao=nfe.data_importacao,
        usuario_nome=nfe.usuario.nome if nfe.usuario else None,
        observacao=nfe.observacao,
        origem=getattr(nfe, "origem", "XML_NFE") or "XML_NFE",
        forma_pagamento=getattr(nfe, "forma_pagamento", None),
        anexo_url=getattr(nfe, "anexo_url", None),
        anexo_nome=getattr(nfe, "anexo_nome", None),
        anexo_tipo=getattr(nfe, "anexo_tipo", None),
        itens=itens_response,
    )
