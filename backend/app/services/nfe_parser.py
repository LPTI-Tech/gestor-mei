import re
import xml.etree.ElementTree as ET
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Dict, Any, List, Optional, Set

_NITEM_POSITIVE_INT_RE = re.compile(r"^[1-9][0-9]*$")


class NfeParserError(ValueError):
    """Exceção levantada quando o arquivo XML não é uma NF-e válida."""
    pass


def _parse_decimal_strict(raw_value: Optional[str], field_name: str, allow_zero: bool = True) -> Decimal:
    if raw_value is None or not str(raw_value).strip():
        raise NfeParserError(f"Campo numérico obrigatório ausente no XML da NF-e: '{field_name}'.")
    normalized = str(raw_value).strip().replace(",", ".")
    try:
        dec = Decimal(normalized)
    except (InvalidOperation, ValueError):
        raise NfeParserError(f"Valor numérico inválido no XML da NF-e para '{field_name}': '{raw_value}'.")
    if not dec.is_finite():
        raise NfeParserError(f"Valor numérico não finito no XML da NF-e para '{field_name}': '{raw_value}'.")
    if allow_zero:
        if dec < 0:
            raise NfeParserError(f"Valor negativo não permitido no XML da NF-e para '{field_name}': '{raw_value}'.")
    else:
        if dec <= 0:
            raise NfeParserError(f"Valor deve ser maior que zero no XML da NF-e para '{field_name}': '{raw_value}'.")
    return dec


def parse_nfe_xml(xml_content: str | bytes) -> Dict[str, Any]:
    """
    Realiza o parsing seguro de arquivo XML de NF-e (Modelo 55 - SEFAZ).
    Remove namespaces para facilitar navegação e extrai cabeçalho,
    fornecedor emitente, destinatário e itens faturados.
    """
    if isinstance(xml_content, str):
        xml_bytes = xml_content.encode("utf-8")
    else:
        xml_bytes = xml_content

    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError as e:
        raise NfeParserError(f"Arquivo XML corrompido ou inválido: {str(e)}")

    # Remove namespaces para simplificar a busca por tags
    for elem in root.iter():
        if "}" in elem.tag:
            elem.tag = elem.tag.split("}", 1)[1]

    # Localiza o nó infNFe (pode estar em nfeProc/NFe/infNFe ou NFe/infNFe ou infNFe direto)
    inf_nfe = root.find(".//infNFe")
    if inf_nfe is None:
        raise NfeParserError("O arquivo enviado não é um XML de NF-e válido (tag <infNFe> não encontrada).")

    # Chave de Acesso
    raw_id = inf_nfe.attrib.get("Id", "")
    chave_acesso = raw_id.replace("NFe", "").strip()

    # <ide>
    ide = inf_nfe.find("ide")
    if ide is None:
        raise NfeParserError("Tag <ide> de identificação da NF-e não encontrada.")

    numero_nota = ide.findtext("nNF", "").strip()
    serie = ide.findtext("serie", "").strip()
    data_emissao = ide.findtext("dhEmi", ide.findtext("dEmi", "")).strip()

    # <emit> Fornecedor
    emit = inf_nfe.find("emit")
    if emit is None:
        raise NfeParserError("Tag <emit> de identificação do fornecedor não encontrada.")

    cnpj_emitente = emit.findtext("CNPJ", "").strip()
    nome_emitente = emit.findtext("xNome", "").strip()
    fantasia_emitente = emit.findtext("xFant", "").strip()
    ie_emitente = emit.findtext("IE", "").strip()
    
    ender_emit = emit.find("enderEmit")
    uf_emitente = ender_emit.findtext("UF", "").strip() if ender_emit is not None else emit.findtext("UF", "").strip()

    # <dest> Destinatário
    dest = inf_nfe.find("dest")
    cnpj_destinatario = ""
    if dest is not None:
        cnpj_destinatario = dest.findtext("CNPJ", dest.findtext("CPF", "")).strip()

    # <total> / <ICMSTot>
    total_node = inf_nfe.find(".//ICMSTot")
    valor_total_nota_dec = Decimal("0.00")
    if total_node is not None:
        vnf_text = total_node.findtext("vNF")
        if vnf_text is not None and vnf_text.strip() != "":
            valor_total_nota_dec = _parse_decimal_strict(vnf_text, "ICMSTot.vNF", allow_zero=True)

    # <det> Itens da Nota
    itens: List[Dict[str, Any]] = []
    det_list = inf_nfe.findall(".//det")
    if not det_list:
        raise NfeParserError("O arquivo XML da NF-e não possui itens (<det>).")

    seen_n_items: Set[int] = set()
    for idx, det in enumerate(det_list, start=1):
        raw_n_item = det.attrib.get("nItem")
        if raw_n_item is None or not _NITEM_POSITIVE_INT_RE.fullmatch(str(raw_n_item)):
            raise NfeParserError(
                f"Atributo 'nItem' ausente ou inválido no item #{idx} da NF-e: '{raw_n_item}'. "
                "Esperado inteiro positivo explícito."
            )
        num_item = int(str(raw_n_item))
        if num_item in seen_n_items:
            raise NfeParserError(f"Atributo 'nItem' duplicado no XML da NF-e: '{num_item}'.")
        seen_n_items.add(num_item)

        prod = det.find("prod")
        if prod is None:
            raise NfeParserError(f"Item nItem={num_item} da NF-e não possui tag <prod> obrigatória.")

        codigo = prod.findtext("cProd", "").strip()
        descricao = prod.findtext("xProd", "").strip()
        ean = prod.findtext("cEAN", "").strip()
        if ean.upper() in ["SEM GTIN", "SEMGTIN"]:
            ean = ""
        ncm = prod.findtext("NCM", "").strip()
        cfop = prod.findtext("CFOP", "").strip()
        unidade = prod.findtext("uCom", "UN").strip().upper()

        quantidade_dec = _parse_decimal_strict(prod.findtext("qCom"), f"det[@nItem={num_item}].qCom", allow_zero=False)
        valor_unitario_dec = _parse_decimal_strict(
            prod.findtext("vUnCom"), f"det[@nItem={num_item}].vUnCom", allow_zero=True
        )
        raw_vprod = prod.findtext("vProd")
        if raw_vprod is not None and raw_vprod.strip() != "":
            valor_total_dec = _parse_decimal_strict(raw_vprod, f"det[@nItem={num_item}].vProd", allow_zero=True)
        else:
            valor_total_dec = (quantidade_dec * valor_unitario_dec).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

        itens.append({
            "numero_item": num_item,
            "codigo_fornecedor": codigo,
            "descricao_fornecedor": descricao,
            "ean": ean or None,
            "ncm": ncm or None,
            "cfop": cfop or None,
            "unidade_comercial": unidade,
            "quantidade_comercial": float(quantidade_dec),
            "valor_unitario": float(valor_unitario_dec),
            "valor_total": float(valor_total_dec),
            "quantidade_comercial_decimal": quantidade_dec,
            "valor_unitario_decimal": valor_unitario_dec,
            "valor_total_decimal": valor_total_dec,
        })

    return {
        "chave_acesso": chave_acesso,
        "numero_nota": numero_nota,
        "serie": serie,
        "data_emissao": data_emissao,
        "valor_total": float(valor_total_nota_dec),
        "valor_total_decimal": valor_total_nota_dec,
        "fornecedor": {
            "cnpj": cnpj_emitente,
            "nome": nome_emitente,
            "nome_fantasia": fantasia_emitente or None,
            "uf": uf_emitente or None,
            "ie": ie_emitente or None,
        },
        "destinatario_cnpj": cnpj_destinatario or None,
        "itens": itens,
    }

