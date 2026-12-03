from typing import List, Optional, Dict, Tuple
from decimal import Decimal, ROUND_HALF_UP
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from datetime import datetime, timedelta
import hashlib
import hmac
import logging
import math
import re
import uuid

from app.database import get_db
from app.models.empresa import Empresa
from app.models.user import User
from app.models.produto import Produto
from app.models.estoque import MovimentacaoEstoque
from app.models.nfe import ProdutoVinculoXML, NfeImportada, ItemNfeImportada, NfePreview
from app.dependencies import get_current_user, get_current_empresa, require_non_operator
from app.services.nfe_parser import parse_nfe_xml, NfeParserError
from app.services.storage_service import (
    storage_service,
    validate_nfe_chave_acesso,
    NfeStorageUnavailableError,
    NfeDefinitiveXmlConflictError,
)
from app.schemas.nfe import (
    NfePreviewResponse,
    ItemNfePreview,
    FornecedorNfe,
    ProdutoVinculoCreate,
    ProdutoVinculoResponse,
    NfeImportarRequest,
    NfeImportarResultadoResponse,
    ProdutoAtualizadoInfo,
    NfeImportadaResponse,
    ItemNfeImportadaResponse,
)
from app.utils.security_upload import (
    MAX_XML_SIZE_BYTES,
    read_file_with_size_limit,
    validate_magic_bytes_xml,
)
from app.rate_limiter import limiter

logger = logging.getLogger("gestor_mei.nfe")

NFE_PREVIEW_TTL_MINUTES = 120

router = APIRouter(prefix="/nfe", tags=["XML NF-e - Entrada de Mercadorias"])


def cleanup_expired_nfe_previews(db: Session, grace_minutes: int = 30) -> int:
    """
    Expira previews antigos (PENDENTE/EXPIRADO além do grace_minutes) e remove
    seus objetos temporários de staging sem tocar em registros CONSUMIDO nem em XMLs definitivos.
    """
    cutoff = datetime.utcnow() - timedelta(minutes=grace_minutes)
    query = db.query(NfePreview).filter(
        NfePreview.status.in_(["PENDENTE", "EXPIRADO"]),
        NfePreview.expires_at < cutoff,
    )
    bind = db.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        query = query.with_for_update(skip_locked=True)

    candidatos = query.all()
    if not candidatos:
        return 0

    limpos = 0
    for prev in candidatos:
        prev.status = "EXPIRADO"
        try:
            storage_service.delete_nfe_staging_xml(prev.empresa_id, prev.storage_path)
        except Exception as exc:
            logger.warning(f"[NFE CLEANUP] Falha ao remover staging '{prev.storage_path}': {exc}")
        limpos += 1

    db.commit()
    return limpos


def _clean_digits(val: Optional[str]) -> str:
    if not val:
        return ""
    return re.sub(r"\D", "", val)


def _validate_positive_finite(value: Optional[float], field_name: str) -> float:
    if value is None or not isinstance(value, (int, float)) or isinstance(value, bool):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Campo '{field_name}' inválido."
        )
    fval = float(value)
    if not math.isfinite(fval) or fval <= 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Campo '{field_name}' deve ser um número finito maior que zero."
        )
    return fval


def _validate_non_negative_finite(value: Optional[float], field_name: str) -> float:
    if value is None or not isinstance(value, (int, float)) or isinstance(value, bool):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Campo '{field_name}' inválido."
        )
    fval = float(value)
    if not math.isfinite(fval) or fval < 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Campo '{field_name}' deve ser um número finito maior ou igual a zero."
        )
    return fval


def _raise_nfe_integrity_conflict(exc: IntegrityError) -> None:
    """
    Traduz exclusivamente violações comprovadas de unicidade de NF-e ou vínculo para HTTP 409,
    sem revelar dados de outras empresas e sem mascarar NOT NULL, FK, CHECK ou IntegrityErrors genéricas.
    """
    orig = getattr(exc, "orig", None)
    if orig is None:
        raise exc

    orig_msg = str(orig).lower()
    sqlstate = getattr(orig, "pgcode", None) or getattr(orig, "sqlstate", None)
    if sqlstate is not None:
        if str(sqlstate) != "23505":
            raise exc
    else:
        if not (
            "unique constraint failed" in orig_msg
            or "duplicate key" in orig_msg
            or "violates unique constraint" in orig_msg
        ):
            raise exc

    constraint_name = (getattr(getattr(orig, "diag", None), "constraint_name", None) or "").lower()

    if (
        constraint_name == "uq_empresa_nfe_chave"
        or "uq_empresa_nfe_chave" in orig_msg
        or ("nfe_importadas.empresa_id" in orig_msg and "nfe_importadas.chave_acesso" in orig_msg)
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Conflito de importação: esta NF-e já foi registrada para sua empresa."
        )
    if (
        constraint_name == "uq_empresa_fornecedor_cprod"
        or "uq_empresa_fornecedor_cprod" in orig_msg
        or (
            "produtos_vinculo_xml.empresa_id" in orig_msg
            and "produtos_vinculo_xml.fornecedor_cnpj" in orig_msg
            and "produtos_vinculo_xml.codigo_fornecedor" in orig_msg
        )
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Conflito de concorrência ao registrar vínculo de produto do fornecedor. Tente novamente."
        )
    raise exc


@router.post("/preview-xml", response_model=NfePreviewResponse)
@limiter.limit("30/minute")
async def preview_nfe_xml(
    request: Request,
    file: Optional[UploadFile] = File(None),
    xml_text: Optional[str] = Form(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_non_operator),
    empresa: Empresa = Depends(get_current_empresa),
):
    """
    Recebe um arquivo XML de NF-e (ou string com conteúdo XML), realiza a leitura
    estruturada dos dados do fornecedor, cabeçalho e itens, cruzando com os vínculos
    já existentes no banco para sugerir o De-Para de produtos e fator de conversão.
    Verifica também se a nota fiscal já foi importada anteriormente.
    """
    xml_bytes: bytes = b""

    if file is not None:
        xml_bytes = await read_file_with_size_limit(file, MAX_XML_SIZE_BYTES)
    elif xml_text:
        xml_bytes = xml_text.encode("utf-8")
        if len(xml_bytes) > MAX_XML_SIZE_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail="Conteúdo XML excede o limite máximo permitido de 5 MB."
            )
    else:
        body = await request.body()
        if body:
            xml_bytes = body
            if len(xml_bytes) > MAX_XML_SIZE_BYTES:
                raise HTTPException(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    detail="Conteúdo XML excede o limite máximo permitido de 5 MB."
                )
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Nenhum arquivo XML ou conteúdo foi enviado para análise."
            )

    # Validação estrita de Magic Bytes e prevenção contra XML Bomb / XXE
    validate_magic_bytes_xml(xml_bytes)
    xml_sha256 = hashlib.sha256(xml_bytes).hexdigest()

    try:
        parsed = parse_nfe_xml(xml_bytes)
    except NfeParserError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e)
        )

    chave_acesso_parsed = parsed["chave_acesso"].strip()
    try:
        validated_chave = validate_nfe_chave_acesso(chave_acesso_parsed)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Chave de acesso NF-e inválida no XML. Deve conter exatamente 44 dígitos numéricos."
        )

    # Verifica se a nota já foi importada para a mesma empresa ANTES de gravar staging
    nota_previa = db.query(NfeImportada).filter(
        NfeImportada.empresa_id == empresa.id,
        NfeImportada.chave_acesso == validated_chave
    ).first()

    preview_id: Optional[str] = None
    preview_expires_at: Optional[datetime] = None

    if nota_previa is None:
        preview_id = str(uuid.uuid4())
        now_utc = datetime.utcnow()
        preview_expires_at = now_utc + timedelta(minutes=NFE_PREVIEW_TTL_MINUTES)

        try:
            storage_path = storage_service.save_nfe_staging_xml(empresa.id, preview_id, xml_bytes)
        except NfeStorageUnavailableError as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=str(exc)
            )
        except Exception as exc:
            logger.error(f"[NFE PREVIEW] Falha ao gravar XML de staging para empresa {empresa.id}: {exc}")
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Não foi possível arquivar temporariamente o XML da NF-e. Tente novamente."
            )

        preview_row = NfePreview(
            id=preview_id,
            empresa_id=empresa.id,
            usuario_id=current_user.id,
            chave_acesso=validated_chave,
            xml_sha256=xml_sha256,
            storage_path=storage_path,
            total_itens=len(parsed.get("itens", [])),
            status="PENDENTE",
            expires_at=preview_expires_at,
            created_at=now_utc,
        )
        try:
            db.add(preview_row)
            db.commit()
        except Exception as exc:
            db.rollback()
            storage_service.delete_nfe_staging_xml(empresa.id, storage_path)
            logger.error(f"[NFE PREVIEW] Falha ao registrar preview '{preview_id}': {exc}")
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Erro ao registrar preview da NF-e."
            )

    ja_importada = (nota_previa is not None)
    data_previa_str = nota_previa.data_importacao.strftime("%d/%m/%Y às %H:%M") if nota_previa else None

    fornecedor_data = parsed["fornecedor"]
    fornecedor_cnpj_clean = _clean_digits(fornecedor_data.get("cnpj", ""))

    # Validação simples de destinatário: alerta se o CNPJ destinatário for diferente do CNPJ da empresa
    destinatario_cnpj_clean = _clean_digits(parsed.get("destinatario_cnpj"))
    empresa_cnpj_clean = _clean_digits(empresa.cnpj)
    destinatario_valido = True
    if destinatario_cnpj_clean and empresa_cnpj_clean:
        destinatario_valido = (destinatario_cnpj_clean == empresa_cnpj_clean)

    # Carrega vínculos prévios salvos para a empresa
    vinculos = db.query(ProdutoVinculoXML).filter(
        ProdutoVinculoXML.empresa_id == empresa.id
    ).all()
    vinculos_map = {
        (_clean_digits(v.fornecedor_cnpj), v.codigo_fornecedor.strip()): v
        for v in vinculos
    }

    # Carrega produtos cadastrados da empresa
    produtos = db.query(Produto).filter(
        Produto.empresa_id == empresa.id,
        Produto.ativo == True
    ).all()
    produtos_by_id = {p.id: p for p in produtos}

    itens_preview: List[ItemNfePreview] = []
    itens_vinculados_count = 0
    itens_pendentes_count = 0

    for item in parsed.get("itens", []):
        c_prod = item["codigo_fornecedor"].strip()
        descricao_forn = item["descricao_fornecedor"].strip()
        fator = 1.0
        status_vinc = "PENDENTE"
        prod_id_vinc: Optional[int] = None
        prod_nome_vinc: Optional[str] = None

        # 1. Verifica se já existe vínculo exato (Fornecedor CNPJ + cProd)
        vinculo_existente = vinculos_map.get((fornecedor_cnpj_clean, c_prod))
        if vinculo_existente and vinculo_existente.produto_id in produtos_by_id:
            status_vinc = "VINCULADO"
            prod_id_vinc = vinculo_existente.produto_id
            prod_nome_vinc = produtos_by_id[vinculo_existente.produto_id].nome
            fator = vinculo_existente.fator_conversao or 1.0
            itens_vinculados_count += 1
        else:
            # 2. Tenta sugestão inteligente por similaridade de nome
            sugestao: Optional[Produto] = None
            desc_lower = descricao_forn.lower()
            for p in produtos:
                p_nome_lower = p.nome.lower()
                if p_nome_lower in desc_lower or desc_lower in p_nome_lower:
                    sugestao = p
                    break

            if sugestao:
                status_vinc = "SUGESTAO"
                prod_id_vinc = sugestao.id
                prod_nome_vinc = sugestao.nome
                fator = 1.0
            else:
                status_vinc = "PENDENTE"
                fator = 1.0

            itens_pendentes_count += 1

        # Cálculo da quantidade no estoque e custo unitário resultante
        qtd_comercial = item["quantidade_comercial"]
        v_un_com = item["valor_unitario"]

        qtd_estoque = round(qtd_comercial * fator, 4)
        custo_unit = round(v_un_com / fator, 4) if fator > 0 else v_un_com

        itens_preview.append(
            ItemNfePreview(
                numero_item=item["numero_item"],
                codigo_fornecedor=c_prod,
                descricao_fornecedor=descricao_forn,
                ean=item.get("ean"),
                ncm=item.get("ncm"),
                cfop=item.get("cfop"),
                unidade_comercial=item["unidade_comercial"],
                quantidade_comercial=qtd_comercial,
                valor_unitario=v_un_com,
                valor_total=item["valor_total"],
                produto_id_vinculado=prod_id_vinc,
                produto_nome_vinculado=prod_nome_vinc,
                fator_conversao=fator,
                status_vinculo=status_vinc,
                quantidade_estoque_entrada=qtd_estoque,
                custo_unitario_calculado=custo_unit,
            )
        )

    return NfePreviewResponse(
        preview_id=preview_id,
        xml_sha256=xml_sha256,
        preview_expires_at=preview_expires_at,
        chave_acesso=validated_chave,
        numero_nota=parsed["numero_nota"],
        serie=parsed["serie"],
        data_emissao=parsed["data_emissao"],
        valor_total=parsed["valor_total"],
        fornecedor=FornecedorNfe(**fornecedor_data),
        destinatario_cnpj=parsed.get("destinatario_cnpj"),
        destinatario_valido=destinatario_valido,
        ja_importada=ja_importada,
        data_importacao_previa=data_previa_str,
        total_itens=len(itens_preview),
        itens_vinculados=itens_vinculados_count,
        itens_pendentes=itens_pendentes_count,
        itens=itens_preview,
    )


# =======================================================
# Endpoint Principal da Fase 2: POST /api/nfe/importar
# =======================================================

@router.post("/importar", response_model=NfeImportarResultadoResponse, status_code=status.HTTP_201_CREATED)
def importar_nfe(
    req: NfeImportarRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_non_operator),
    empresa: Empresa = Depends(get_current_empresa),
):
    """
    Efetiva a entrada de mercadorias no estoque com reconciliação estrita server-side:
    1. Valida itens/fatores e localiza o NfePreview do tenant (PENDENTE e não expirado).
    2. Lê o XML original de staging, valida SHA-256 e re-parseia como única fonte fiscal.
    3. Confere bijeção estrita de numero_item (nItem) e calcula quantidades/custos via Decimal.
    4. Trava NfePreview e Produtos (ORDER BY id ASC FOR UPDATE no PostgreSQL) em transação única.
    5. Promove o XML definitivo de forma idempotente (IfNoneMatch='*') antes do commit.
    """
    if not req.itens:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Nenhum item informado para importação de estoque."
        )

    seen_req_items = set()
    for idx, item in enumerate(req.itens, start=1):
        _validate_positive_finite(item.fator_conversao, f"itens[{idx}].fator_conversao")
        if item.numero_item in seen_req_items:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Item numero_item={item.numero_item} duplicado na requisição."
            )
        seen_req_items.add(item.numero_item)

    # Pré-seção (sem locks de escrita): valida preview, recupera XML do staging e reconcilia
    preview = db.query(NfePreview).filter(
        NfePreview.id == req.preview_id,
        NfePreview.empresa_id == empresa.id,
    ).first()
    if not preview:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Preview de NF-e não encontrado."
        )
    if preview.status == "CONSUMIDO":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Este preview de NF-e já foi utilizado em uma importação."
        )

    now_utc = datetime.utcnow()
    if preview.status == "EXPIRADO" or preview.expires_at <= now_utc:
        preview.status = "EXPIRADO"
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail="Preview de NF-e expirado. Reenvie o arquivo XML."
        )

    if not hmac.compare_digest(req.xml_sha256.lower(), preview.xml_sha256.lower()):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Hash do XML divergente do preview original. Reenvie o arquivo XML."
        )

    try:
        xml_bytes = storage_service.get_nfe_staging_xml_bytes(empresa.id, preview.storage_path)
    except NfeStorageUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc)
        )
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Caminho de staging inválido para este preview."
        )

    if not xml_bytes:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="O XML deste preview não está mais disponível no armazenamento. Reenvie o arquivo XML."
        )

    server_sha256 = hashlib.sha256(xml_bytes).hexdigest()
    if not hmac.compare_digest(server_sha256, preview.xml_sha256.lower()) or not hmac.compare_digest(
        server_sha256, req.xml_sha256.lower()
    ):
        logger.warning(
            f"[NFE IMPORT] Divergência de SHA-256 no staging para preview '{preview.id}' empresa {empresa.id}."
        )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Integridade do XML violada no staging. Reenvie o arquivo XML."
        )

    validate_magic_bytes_xml(xml_bytes)
    try:
        parsed = parse_nfe_xml(xml_bytes)
    except NfeParserError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc)
        )

    try:
        chave_acesso = validate_nfe_chave_acesso(parsed["chave_acesso"].strip())
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Chave de acesso NF-e inválida no XML. Deve conter exatamente 44 dígitos numéricos."
        )

    if chave_acesso != preview.chave_acesso:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Chave de acesso do XML diverge do preview registrado."
        )

    xml_items_by_nitem = {it["numero_item"]: it for it in parsed["itens"]}
    if len(req.itens) != len(xml_items_by_nitem) or seen_req_items != set(xml_items_by_nitem.keys()):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Conjunto de itens (numero_item) informado não corresponde exatamente aos itens do XML."
        )

    # Pré-cálculo determinístico em Decimal antes de adquirir row-locks
    computed_items: List[Tuple[object, dict, Decimal, Decimal]] = []
    for item in req.itens:
        xml_item = xml_items_by_nitem[item.numero_item]
        fator_dec = Decimal(str(item.fator_conversao))
        qtd_com_dec = xml_item["quantidade_comercial_decimal"]
        v_un_dec = xml_item["valor_unitario_decimal"]

        qtd_entrada_dec = (qtd_com_dec * fator_dec).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
        if qtd_entrada_dec <= 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Quantidade de entrada calculada para o item {item.numero_item} deve ser maior que zero."
            )
        custo_unit_dec = (v_un_dec / fator_dec).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
        computed_items.append((item, xml_item, qtd_entrada_dec, custo_unit_dec))

    fornecedor_data = parsed["fornecedor"]
    fornecedor_cnpj_clean = _clean_digits(fornecedor_data.get("cnpj", ""))
    fornecedor_nome_xml = (fornecedor_data.get("nome") or "").strip()
    fornecedor_uf_xml = (fornecedor_data.get("uf") or "").strip().upper() or None
    numero_nota_xml = (parsed.get("numero_nota") or "").strip()
    serie_xml = (parsed.get("serie") or "").strip() or "1"
    data_emissao_xml = parsed.get("data_emissao")
    valor_total_nota = float(parsed["valor_total_decimal"])

    produtos_atualizados: List[ProdutoAtualizadoInfo] = []
    vinculos_cache: Dict[Tuple[str, str], ProdutoVinculoXML] = {}
    definitive_archived = False

    try:
        bind = db.get_bind()
        is_pg = bind is not None and bind.dialect.name == "postgresql"

        # Lock 1: trava o NfePreview para impedir reuso concorrente do mesmo preview_id
        preview_query = db.query(NfePreview).filter(
            NfePreview.id == req.preview_id,
            NfePreview.empresa_id == empresa.id,
        )
        if is_pg:
            preview_query = preview_query.with_for_update()
        preview_locked = preview_query.first()
        if not preview_locked:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Preview de NF-e não encontrado."
            )
        if preview_locked.status == "CONSUMIDO":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Este preview de NF-e já foi utilizado em uma importação."
            )
        if preview_locked.status == "EXPIRADO" or preview_locked.expires_at <= datetime.utcnow():
            raise HTTPException(
                status_code=status.HTTP_410_GONE,
                detail="Preview de NF-e expirado. Reenvie o arquivo XML."
            )

        # Pré-check de duplicidade da NF-e na empresa (complementado por uq_empresa_nfe_chave)
        nota_existente = db.query(NfeImportada).filter(
            NfeImportada.empresa_id == empresa.id,
            NfeImportada.chave_acesso == chave_acesso,
        ).first()
        if nota_existente:
            data_formatada = nota_existente.data_importacao.strftime("%d/%m/%Y às %H:%M")
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Esta NF-e (Chave: {chave_acesso}) já foi importada anteriormente para sua empresa em {data_formatada}. Não é permitido importar a mesma nota em duplicidade."
            )

        # Cabeçalho 100% derivado do XML validado no servidor
        nfe_db = NfeImportada(
            empresa_id=empresa.id,
            chave_acesso=chave_acesso,
            numero_nota=numero_nota_xml,
            serie=serie_xml,
            data_emissao=data_emissao_xml,
            valor_total=valor_total_nota,
            fornecedor_cnpj=fornecedor_cnpj_clean,
            fornecedor_nome=fornecedor_nome_xml,
            fornecedor_uf=fornecedor_uf_xml,
            total_itens=len(computed_items),
            usuario_id=current_user.id,
            data_importacao=datetime.utcnow(),
            observacao=req.observacao,
            xml_sha256=server_sha256,
        )
        db.add(nfe_db)
        db.flush()

        # Lock 2: Produto ids únicos em ordem determinística (ORDER BY id ASC)
        produto_ids_ordenados = sorted({item.produto_id for item, _, _, _ in computed_items})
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

        for item, xml_item, qtd_entrada_dec, custo_unit_dec in computed_items:
            produto = produtos_map.get(item.produto_id)
            if not produto:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Produto com ID {item.produto_id} não foi encontrado no catálogo da sua empresa."
                )
            if not produto.ativo:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Produto com ID {produto.id} está inativo e não pode receber movimentação de estoque."
                )
            if (produto.tipo or "").strip().upper() != "PRODUTO":
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Item com ID {produto.id} é do tipo serviço e não permite movimentação de estoque."
                )

            fator = float(item.fator_conversao)
            qtd_comercial = float(xml_item["quantidade_comercial_decimal"])
            v_unitario = float(xml_item["valor_unitario_decimal"])
            v_total_item = float(xml_item["valor_total_decimal"])
            qtd_entrada = float(qtd_entrada_dec)
            custo_unit = float(custo_unit_dec)
            c_prod = xml_item["codigo_fornecedor"].strip()
            desc_forn = xml_item["descricao_fornecedor"]
            unid_com = xml_item["unidade_comercial"] or "UN"

            item_db = ItemNfeImportada(
                nfe_importada_id=nfe_db.id,
                produto_id=produto.id,
                codigo_fornecedor=c_prod,
                descricao_fornecedor=desc_forn,
                unidade_comercial=unid_com,
                quantidade_comercial=qtd_comercial,
                fator_conversao=fator,
                quantidade_entrada=qtd_entrada,
                valor_unitario_nota=v_unitario,
                custo_unitario_calculado=custo_unit,
                valor_total=v_total_item,
            )
            db.add(item_db)

            custo_anterior = float(produto.custo_unitario or 0.0)
            update_values = {
                Produto.quantidade_estoque: func.coalesce(Produto.quantidade_estoque, 0.0) + qtd_entrada
            }
            custo_atualizado = False
            custo_novo = custo_anterior
            if item.atualizar_custo:
                update_values[Produto.custo_unitario] = custo_unit
                custo_novo = custo_unit
                custo_atualizado = True

            db.query(Produto).filter(
                Produto.id == produto.id,
                Produto.empresa_id == empresa.id,
            ).update(update_values, synchronize_session=False)
            db.flush()
            db.refresh(produto)

            qtd_nova = round(float(produto.quantidade_estoque or 0.0), 4)
            qtd_anterior = round(qtd_nova - qtd_entrada, 4)

            obs_mov = (
                f"NF-e: {numero_nota_xml} Série: {serie_xml} | "
                f"Fornecedor: {fornecedor_nome_xml} (CNPJ: {fornecedor_cnpj_clean}) | "
                f"Chave: {chave_acesso}"
            )
            mov = MovimentacaoEstoque(
                empresa_id=empresa.id,
                produto_id=produto.id,
                tipo="ENTRADA",
                quantidade=qtd_entrada,
                motivo="Importação XML NF-e",
                usuario_id=current_user.id,
                data_movimentacao=datetime.utcnow(),
                observacao=obs_mov,
            )
            db.add(mov)

            if item.atualizar_vinculo:
                vinculo_key = (fornecedor_cnpj_clean, c_prod)
                vinculo = vinculos_cache.get(vinculo_key)
                if vinculo is None:
                    vinculo = db.query(ProdutoVinculoXML).filter(
                        ProdutoVinculoXML.empresa_id == empresa.id,
                        ProdutoVinculoXML.fornecedor_cnpj == fornecedor_cnpj_clean,
                        ProdutoVinculoXML.codigo_fornecedor == c_prod
                    ).first()

                if vinculo:
                    vinculo.produto_id = produto.id
                    vinculo.fator_conversao = fator
                    vinculo.fornecedor_nome = fornecedor_nome_xml
                    if desc_forn:
                        vinculo.descricao_fornecedor = desc_forn
                    vinculo.updated_at = datetime.utcnow()
                else:
                    vinculo = ProdutoVinculoXML(
                        empresa_id=empresa.id,
                        fornecedor_cnpj=fornecedor_cnpj_clean,
                        fornecedor_nome=fornecedor_nome_xml,
                        codigo_fornecedor=c_prod,
                        descricao_fornecedor=desc_forn,
                        produto_id=produto.id,
                        fator_conversao=fator,
                        created_at=datetime.utcnow(),
                        updated_at=datetime.utcnow(),
                    )
                    db.add(vinculo)
                vinculos_cache[vinculo_key] = vinculo

            produtos_atualizados.append(
                ProdutoAtualizadoInfo(
                    produto_id=produto.id,
                    nome=produto.nome,
                    quantidade_anterior=qtd_anterior,
                    quantidade_adicionada=qtd_entrada,
                    quantidade_nova=qtd_nova,
                    custo_anterior=custo_anterior,
                    custo_novo=custo_novo,
                    custo_atualizado=custo_atualizado,
                )
            )

        preview_locked.status = "CONSUMIDO"
        preview_locked.consumed_at = datetime.utcnow()
        preview_locked.nfe_importada_id = nfe_db.id
        db.flush()

        # Promove o XML definitivo de forma idempotente (IfNoneMatch='*') antes do commit
        try:
            storage_service.archive_nfe_xml_idempotent(
                empresa_id=empresa.id,
                chave_acesso=chave_acesso,
                xml_bytes=xml_bytes,
                expected_sha256=server_sha256,
            )
            definitive_archived = True
        except NfeDefinitiveXmlConflictError as exc:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=str(exc)
            )
        except NfeStorageUnavailableError as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=str(exc)
            )

        db.commit()
        db.refresh(nfe_db)
    except HTTPException:
        db.rollback()
        if definitive_archived:
            logger.warning(
                "event=nfe_definitive_xml_potential_orphan empresa_id=%s chave_acesso=%s xml_sha256=%s preview_id=%s",
                empresa.id, chave_acesso, server_sha256, req.preview_id,
            )
        raise
    except IntegrityError as exc:
        db.rollback()
        if definitive_archived:
            logger.warning(
                "event=nfe_definitive_xml_potential_orphan empresa_id=%s chave_acesso=%s xml_sha256=%s preview_id=%s",
                empresa.id, chave_acesso, server_sha256, req.preview_id,
            )
        _raise_nfe_integrity_conflict(exc)
    except Exception:
        db.rollback()
        if definitive_archived:
            logger.warning(
                "event=nfe_definitive_xml_potential_orphan empresa_id=%s chave_acesso=%s xml_sha256=%s preview_id=%s",
                empresa.id, chave_acesso, server_sha256, req.preview_id,
            )
        raise

    # Limpeza best-effort do staging após commit confirmado
    try:
        storage_service.delete_nfe_staging_xml(empresa.id, preview.storage_path)
    except Exception as exc:
        logger.warning(f"[NFE IMPORT] Falha best-effort ao limpar staging '{preview.storage_path}': {exc}")

    return NfeImportarResultadoResponse(
        sucesso=True,
        mensagem=f"NF-e {numero_nota_xml} importada com sucesso! {len(produtos_atualizados)} produto(s) atualizado(s) no estoque.",
        nfe_id=nfe_db.id,
        chave_acesso=chave_acesso,
        numero_nota=numero_nota_xml,
        total_itens_processados=len(produtos_atualizados),
        produtos_atualizados=produtos_atualizados,
    )


# =======================================================
# Endpoints de Histórico de Importações
# =======================================================

@router.get("/historico", response_model=List[NfeImportadaResponse])
def listar_historico_nfe(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_non_operator),
    empresa: Empresa = Depends(get_current_empresa),
):
    """
    Retorna o histórico de todas as notas fiscais importadas para a empresa,
    ordenadas da mais recente para a mais antiga.
    """
    notas = (
        db.query(NfeImportada)
        .filter(NfeImportada.empresa_id == empresa.id)
        .order_by(NfeImportada.data_importacao.desc())
        .all()
    )

    result: List[NfeImportadaResponse] = []
    for n in notas:
        result.append(
            NfeImportadaResponse(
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
            )
        )
    return result


@router.get("/historico/{nfe_id}", response_model=NfeImportadaResponse)
def obter_detalhes_nfe_importada(
    nfe_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_non_operator),
    empresa: Empresa = Depends(get_current_empresa),
):
    """
    Retorna os detalhes completos de uma NF-e importada, incluindo a lista de itens.
    """
    n = (
        db.query(NfeImportada)
        .filter(NfeImportada.id == nfe_id, NfeImportada.empresa_id == empresa.id)
        .first()
    )
    if not n:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Nota Fiscal importada não encontrada."
        )

    itens_response: List[ItemNfeImportadaResponse] = []
    for it in n.itens:
        itens_response.append(
            ItemNfeImportadaResponse(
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

    return NfeImportadaResponse(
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
        itens=itens_response,
    )


# =======================================================
# Endpoints de Gestão de Vínculos De-Para
# =======================================================

@router.get("/vinculos", response_model=List[ProdutoVinculoResponse])
def list_vinculos_xml(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_non_operator),
    empresa: Empresa = Depends(get_current_empresa),
):
    """
    Lista todos os vínculos cadastrados entre códigos de produtos de fornecedores
    e os produtos do catálogo do Gestor MEI.
    """
    vinculos = (
        db.query(ProdutoVinculoXML)
        .filter(ProdutoVinculoXML.empresa_id == empresa.id)
        .order_by(ProdutoVinculoXML.updated_at.desc())
        .all()
    )

    result: List[ProdutoVinculoResponse] = []
    for v in vinculos:
        result.append(
            ProdutoVinculoResponse(
                id=v.id,
                empresa_id=v.empresa_id,
                fornecedor_cnpj=v.fornecedor_cnpj,
                fornecedor_nome=v.fornecedor_nome,
                codigo_fornecedor=v.codigo_fornecedor,
                descricao_fornecedor=v.descricao_fornecedor,
                ean_fornecedor=v.ean_fornecedor,
                produto_id=v.produto_id,
                produto_nome=v.produto.nome if v.produto else None,
                fator_conversao=v.fator_conversao,
                created_at=v.created_at,
                updated_at=v.updated_at,
            )
        )
    return result


@router.post("/vinculos", response_model=ProdutoVinculoResponse, status_code=status.HTTP_201_CREATED)
def create_or_update_vinculo(
    req: ProdutoVinculoCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_non_operator),
    empresa: Empresa = Depends(get_current_empresa),
):
    """
    Cria ou atualiza um vínculo entre o código do item no fornecedor e um produto local,
    com o respectivo fator de conversão de unidades.
    """
    produto = db.query(Produto).filter(
        Produto.id == req.produto_id,
        Produto.empresa_id == empresa.id
    ).first()
    if not produto:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Produto especificado não foi encontrado no catálogo da sua empresa."
        )

    clean_cnpj = _clean_digits(req.fornecedor_cnpj)
    fator = _validate_positive_finite(req.fator_conversao, "fator_conversao")

    try:
        vinculo = db.query(ProdutoVinculoXML).filter(
            ProdutoVinculoXML.empresa_id == empresa.id,
            ProdutoVinculoXML.fornecedor_cnpj == clean_cnpj,
            ProdutoVinculoXML.codigo_fornecedor == req.codigo_fornecedor.strip()
        ).first()

        if vinculo:
            vinculo.produto_id = req.produto_id
            vinculo.fator_conversao = fator
            if req.fornecedor_nome:
                vinculo.fornecedor_nome = req.fornecedor_nome
            if req.descricao_fornecedor:
                vinculo.descricao_fornecedor = req.descricao_fornecedor
            if req.ean_fornecedor:
                vinculo.ean_fornecedor = req.ean_fornecedor
            vinculo.updated_at = datetime.utcnow()
        else:
            vinculo = ProdutoVinculoXML(
                empresa_id=empresa.id,
                fornecedor_cnpj=clean_cnpj,
                fornecedor_nome=req.fornecedor_nome,
                codigo_fornecedor=req.codigo_fornecedor.strip(),
                descricao_fornecedor=req.descricao_fornecedor,
                ean_fornecedor=req.ean_fornecedor,
                produto_id=req.produto_id,
                fator_conversao=fator,
                created_at=datetime.utcnow(),
                updated_at=datetime.utcnow(),
            )
            db.add(vinculo)

        db.commit()
        db.refresh(vinculo)
    except IntegrityError as exc:
        db.rollback()
        _raise_nfe_integrity_conflict(exc)
    except Exception:
        db.rollback()
        raise

    return ProdutoVinculoResponse(
        id=vinculo.id,
        empresa_id=vinculo.empresa_id,
        fornecedor_cnpj=vinculo.fornecedor_cnpj,
        fornecedor_nome=vinculo.fornecedor_nome,
        codigo_fornecedor=vinculo.codigo_fornecedor,
        descricao_fornecedor=vinculo.descricao_fornecedor,
        ean_fornecedor=vinculo.ean_fornecedor,
        produto_id=vinculo.produto_id,
        produto_nome=produto.nome,
        fator_conversao=vinculo.fator_conversao,
        created_at=vinculo.created_at,
        updated_at=vinculo.updated_at,
    )


@router.delete("/vinculos/{vinculo_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_vinculo(
    vinculo_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_non_operator),
    empresa: Empresa = Depends(get_current_empresa),
):
    """
    Remove um vínculo entre código de fornecedor e produto.
    """
    vinculo = db.query(ProdutoVinculoXML).filter(
        ProdutoVinculoXML.id == vinculo_id,
        ProdutoVinculoXML.empresa_id == empresa.id
    ).first()

    if not vinculo:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Vínculo não encontrado."
        )

    db.delete(vinculo)
    db.commit()
    return None


@router.get("/{chave_acesso}/download-xml")
def download_nfe_xml(
    chave_acesso: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_non_operator),
    empresa: Empresa = Depends(get_current_empresa),
):
    """
    Download seguro do arquivo XML original arquivado no Cloudflare R2 / storage local.
    Exige autenticação, validação rigorosa da chave e titularidade no banco para a empresa ativa.
    """
    try:
        clean_chave = validate_nfe_chave_acesso(chave_acesso)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Chave de acesso NF-e inválida."
        )

    nota = (
        db.query(NfeImportada)
        .filter(
            NfeImportada.empresa_id == empresa.id,
            NfeImportada.chave_acesso == clean_chave
        )
        .first()
    )
    if not nota:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Documento XML não encontrado."
        )

    stream_data = storage_service.get_nfe_xml_stream(empresa.id, clean_chave)
    if not stream_data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Documento XML não encontrado."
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
        "Content-Disposition": f"attachment; filename={clean_chave}.xml",
        "X-Content-Type-Options": "nosniff",
        "X-Storage-Provider": provider_name,
    }
    if file_size > 0:
        headers["Content-Length"] = str(file_size)

    return StreamingResponse(
        iter_stream(),
        media_type=media_type,
        headers=headers,
    )
