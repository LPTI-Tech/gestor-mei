"""
Migração NFE-IMPORT-SEC-01-B — Reconciliação Server-Side de XML NF-e.
- Garante a tabela 'nfe_previews' e seus índices compostos.
- Adiciona a coluna 'xml_sha256' (VARCHAR(64), nullable) à tabela 'nfe_importadas'.
Compatível com SQLite e PostgreSQL de forma estritamente idempotente.
"""

from sqlalchemy import text
from app.database import Base, engine
import app.models.nfe  # noqa: F401


def run_migration():
    print("[MIGRATE NFE-SEC-01-B] Verificando tabela nfe_previews e coluna nfe_importadas.xml_sha256...")
    Base.metadata.create_all(bind=engine)
    is_sqlite = engine.url.drivername.startswith("sqlite")

    with engine.connect() as conn:
        if is_sqlite:
            result = conn.execute(text("PRAGMA table_info(nfe_importadas)"))
            existing_cols = [row[1] for row in result.fetchall()]
            if "xml_sha256" not in existing_cols:
                conn.execute(text("ALTER TABLE nfe_importadas ADD COLUMN xml_sha256 VARCHAR(64)"))
                print("[MIGRATE NFE-SEC-01-B] Coluna 'xml_sha256' adicionada em nfe_importadas (SQLite).")
        else:
            conn.execute(text("ALTER TABLE nfe_importadas ADD COLUMN IF NOT EXISTS xml_sha256 VARCHAR(64)"))
            print("[MIGRATE NFE-SEC-01-B] Coluna 'xml_sha256' verificada em nfe_importadas (PostgreSQL).")

        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_nfe_previews_emp_status_exp "
                "ON nfe_previews (empresa_id, status, expires_at)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_nfe_previews_emp_chave "
                "ON nfe_previews (empresa_id, chave_acesso)"
            )
        )
        conn.commit()

    print("[MIGRATE NFE-SEC-01-B] Migração concluída com sucesso.")


if __name__ == "__main__":
    run_migration()
