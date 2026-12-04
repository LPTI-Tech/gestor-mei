"""
Migração COMPRA-SEC-01 — Hardening da Compra Manual e Controle de Comprovantes.
- Garante as tabelas 'compra_manual_idempotencia' e 'compra_comprovante_uploads' e seus índices.
Compatível com SQLite e PostgreSQL de forma estritamente idempotente.
"""

from sqlalchemy import text
from app.database import Base, engine
import app.models.nfe  # noqa: F401


def run_migration():
    print("[MIGRATE COMPRA-SEC-01] Verificando tabelas compra_manual_idempotencia e compra_comprovante_uploads...")
    Base.metadata.create_all(bind=engine)

    with engine.connect() as conn:
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_compra_idemp_exp "
                "ON compra_manual_idempotencia (expires_at)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_compra_comp_emp_status_exp "
                "ON compra_comprovante_uploads (empresa_id, status, expires_at)"
            )
        )
        conn.commit()

    print("[MIGRATE COMPRA-SEC-01] Migração concluída com sucesso.")


if __name__ == "__main__":
    run_migration()
