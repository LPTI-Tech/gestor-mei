from sqlalchemy import Column, Integer, String, Float, DateTime, ForeignKey, UniqueConstraint, Text, Index
from sqlalchemy.orm import relationship
from datetime import datetime
from app.database import Base


class ProdutoVinculoXML(Base):
    __tablename__ = "produtos_vinculo_xml"

    id = Column(Integer, primary_key=True, index=True)
    empresa_id = Column(Integer, ForeignKey("empresas.id"), nullable=False, index=True)
    fornecedor_cnpj = Column(String(20), nullable=False, index=True)
    fornecedor_nome = Column(String(200), nullable=True)
    codigo_fornecedor = Column(String(100), nullable=False, index=True)  # cProd da NF-e
    descricao_fornecedor = Column(String(255), nullable=True)           # xProd da NF-e
    ean_fornecedor = Column(String(20), nullable=True)                  # cEAN da NF-e
    produto_id = Column(Integer, ForeignKey("produtos.id"), nullable=False, index=True)
    fator_conversao = Column(Float, default=1.0, nullable=False)        # Ex: 1 cx = 12 unidades

    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)

    empresa = relationship("Empresa")
    produto = relationship("Produto", backref="vinculos_xml")

    __table_args__ = (
        UniqueConstraint("empresa_id", "fornecedor_cnpj", "codigo_fornecedor", name="uq_empresa_fornecedor_cprod"),
    )


class NfeImportada(Base):
    __tablename__ = "nfe_importadas"

    id = Column(Integer, primary_key=True, index=True)
    empresa_id = Column(Integer, ForeignKey("empresas.id"), nullable=False, index=True)
    chave_acesso = Column(String(60), nullable=False, index=True)
    numero_nota = Column(String(20), nullable=False)
    serie = Column(String(10), nullable=False, default="1")
    data_emissao = Column(String(30), nullable=True)
    valor_total = Column(Float, nullable=False, default=0.0)
    fornecedor_cnpj = Column(String(20), nullable=False, index=True)
    fornecedor_nome = Column(String(200), nullable=False)
    fornecedor_uf = Column(String(2), nullable=True)
    total_itens = Column(Integer, nullable=False, default=0)
    usuario_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    data_importacao = Column(DateTime, default=datetime.utcnow, nullable=False)
    observacao = Column(Text, nullable=True)
    origem = Column(String(20), default="XML_NFE", nullable=False)  # XML_NFE, MANUAL
    forma_pagamento = Column(String(30), nullable=True)             # DINHEIRO, PIX, BOLETO, CARTAO_CREDITO, CARTAO_DEBITO, OUTRO
    anexo_url = Column(String(255), nullable=True)                  # Caminho do comprovante anexado
    anexo_nome = Column(String(255), nullable=True)                 # Nome original do arquivo
    anexo_tipo = Column(String(50), nullable=True)                  # PDF, JPG, PNG, WEBP
    xml_sha256 = Column(String(64), nullable=True)                  # SHA-256 dos bytes originais do XML NF-e

    empresa = relationship("Empresa")
    usuario = relationship("User")
    itens = relationship("ItemNfeImportada", back_populates="nfe_importada", cascade="all, delete-orphan")

    __table_args__ = (
        UniqueConstraint("empresa_id", "chave_acesso", name="uq_empresa_nfe_chave"),
    )


class ItemNfeImportada(Base):
    __tablename__ = "nfe_importadas_itens"

    id = Column(Integer, primary_key=True, index=True)
    nfe_importada_id = Column(Integer, ForeignKey("nfe_importadas.id"), nullable=False, index=True)
    produto_id = Column(Integer, ForeignKey("produtos.id"), nullable=False, index=True)
    codigo_fornecedor = Column(String(100), nullable=False)
    descricao_fornecedor = Column(String(255), nullable=True)
    unidade_comercial = Column(String(20), nullable=True, default="UN")
    quantidade_comercial = Column(Float, nullable=False, default=0.0)
    fator_conversao = Column(Float, default=1.0, nullable=False)
    quantidade_entrada = Column(Float, nullable=False, default=0.0)
    valor_unitario_nota = Column(Float, nullable=False, default=0.0)
    custo_unitario_calculado = Column(Float, nullable=False, default=0.0)
    valor_total = Column(Float, nullable=False, default=0.0)

    nfe_importada = relationship("NfeImportada", back_populates="itens")
    produto = relationship("Produto")


class NfePreview(Base):
    __tablename__ = "nfe_previews"

    id = Column(String(36), primary_key=True, index=True)
    empresa_id = Column(Integer, ForeignKey("empresas.id"), nullable=False, index=True)
    usuario_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    chave_acesso = Column(String(44), nullable=False, index=True)
    xml_sha256 = Column(String(64), nullable=False)
    storage_path = Column(String(255), nullable=False)
    total_itens = Column(Integer, nullable=False)
    status = Column(String(20), nullable=False, default="PENDENTE")  # PENDENTE, CONSUMIDO, EXPIRADO
    expires_at = Column(DateTime, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    consumed_at = Column(DateTime, nullable=True)
    nfe_importada_id = Column(Integer, ForeignKey("nfe_importadas.id"), nullable=True)

    empresa = relationship("Empresa")
    usuario = relationship("User")
    nfe_importada = relationship("NfeImportada")

    __table_args__ = (
        Index("ix_nfe_previews_emp_status_exp", "empresa_id", "status", "expires_at"),
        Index("ix_nfe_previews_emp_chave", "empresa_id", "chave_acesso"),
    )


class CompraManualIdempotencia(Base):
    __tablename__ = "compra_manual_idempotencia"

    id = Column(Integer, primary_key=True, index=True)
    empresa_id = Column(Integer, ForeignKey("empresas.id"), nullable=False, index=True)
    idempotency_key = Column(String(128), nullable=False)
    request_sha256 = Column(String(64), nullable=False)
    status = Column(String(20), nullable=False, default="PROCESSANDO")  # PROCESSANDO, CONCLUIDA
    compra_id = Column(Integer, ForeignKey("nfe_importadas.id"), nullable=True)
    response_json = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    expires_at = Column(DateTime, nullable=False)

    empresa = relationship("Empresa")
    compra = relationship("NfeImportada")

    __table_args__ = (
        UniqueConstraint("empresa_id", "idempotency_key", name="uq_compra_manual_emp_idemp_key"),
        Index("ix_compra_idemp_exp", "expires_at"),
    )


class CompraComprovanteUpload(Base):
    __tablename__ = "compra_comprovante_uploads"

    id = Column(Integer, primary_key=True, index=True)
    empresa_id = Column(Integer, ForeignKey("empresas.id"), nullable=False, index=True)
    usuario_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    safe_filename = Column(String(255), nullable=False, unique=True, index=True)
    original_filename = Column(String(255), nullable=True)
    content_type = Column(String(100), nullable=True)
    file_sha256 = Column(String(64), nullable=False)
    status = Column(String(20), nullable=False, default="PENDENTE")  # PENDENTE, VINCULADO, EXPIRADO
    compra_id = Column(Integer, ForeignKey("nfe_importadas.id"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    expires_at = Column(DateTime, nullable=False)
    linked_at = Column(DateTime, nullable=True)

    empresa = relationship("Empresa")
    usuario = relationship("User")
    compra = relationship("NfeImportada")

    __table_args__ = (
        Index("ix_compra_comp_emp_status_exp", "empresa_id", "status", "expires_at"),
    )
