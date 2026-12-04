import os
import tempfile
from pathlib import Path
from typing import Optional, Union

os.environ.setdefault("ENVIRONMENT", "test")

import pytest
from sqlalchemy.engine.url import URL, make_url

from app.config import settings
from app.database import Base, engine
from app.migrate_sprint4 import run_migration as run_migration_sprint4
from app.migrate_sprint5 import run_migration as run_migration_sprint5
from app.migrate_sprint6 import run_migration as run_migration_sprint6
from app.migrate_sprint7 import run_migration as run_migration_sprint7
from app.migrate_rbac import run_migration as run_migration_rbac
from app.migrate_sprint8b import run_migration as run_migration_sprint8b
from app.migrate_rbac04 import run_migration as run_migration_rbac04
from app.migrate_nfe_reconciliation import run_migration as run_migration_nfe_reconciliation
from app.seed import seed_database
from app.services.storage_service import LocalStorageProvider, storage_service


def validate_isolated_test_database(
    url_obj: Union[str, URL],
    environment: Optional[str] = None,
    repo_root: Optional[Path] = None,
    settings_env: Optional[str] = None,
    is_production_flag: Optional[bool] = None,
) -> None:
    """
    Valida estritamente que os testes estão apontando exclusivamente para SQLite
    em memória (:memory:) ou arquivo temporário dentro de tempfile.gettempdir(),
    fora da árvore do repositório/worktree, jamais gestor_mei.db e nunca produção/PostgreSQL/Neon.
    Avalia todas as fontes de ambiente de forma independente e cumulativa.
    """
    parsed_url = make_url(url_obj) if isinstance(url_obj, str) else url_obj
    raw_url_lower = str(parsed_url).lower()

    env_sources = [
        environment if environment is not None else "",
        os.getenv("ENVIRONMENT", ""),
        settings_env if settings_env is not None else getattr(settings, "ENVIRONMENT", ""),
    ]
    effective_is_prod = (
        bool(is_production_flag)
        if is_production_flag is not None
        else bool(getattr(settings, "is_production", False))
    )

    if effective_is_prod or any(str(val).lower().strip() in ("production", "prod") for val in env_sources):
        raise RuntimeError(
            "Execução de testes bloqueada em ambiente de produção (ENVIRONMENT=production)."
        )

    if parsed_url.drivername != "sqlite" or "postgres" in raw_url_lower or "neon" in raw_url_lower:
        raise RuntimeError(
            f"Banco não autorizado para testes (apenas SQLite isolado é permitido): {parsed_url.drivername}"
        )

    db_path = parsed_url.database
    if not db_path:
        raise RuntimeError("Caminho de banco SQLite vazio não é permitido nos testes.")

    if db_path == ":memory:":
        return

    resolved_db = Path(db_path).resolve()
    temp_root = Path(tempfile.gettempdir()).resolve()
    repo_dir = (
        repo_root if repo_root is not None else Path(__file__).resolve().parents[2]
    ).resolve()

    if resolved_db.name.lower() == "gestor_mei.db":
        raise RuntimeError(
            f"Uso direto de 'gestor_mei.db' é proibido nos testes: {resolved_db}"
        )

    if resolved_db.is_relative_to(repo_dir):
        raise RuntimeError(
            f"Banco de testes proibido dentro da árvore do repositório/worktree: {resolved_db}"
        )

    if not resolved_db.is_relative_to(temp_root):
        raise RuntimeError(
            f"Banco SQLite de testes deve residir exclusivamente em '{temp_root}': {resolved_db}"
        )


def assert_isolated_test_database() -> None:
    """Executa a validação central de isolamento de banco e aborta a sessão pytest em caso de violação."""
    try:
        validate_isolated_test_database(engine.url)
    except RuntimeError as exc:
        pytest.exit(f"[BLOQUEIO DE SEGURANÇA DE TESTE] {exc}", returncode=2)


def run_setup_database_for_tests() -> None:
    assert_isolated_test_database()
    Base.metadata.create_all(bind=engine)
    run_migration_nfe_reconciliation()
    from app.migrate_compra_sec01 import run_migration as run_migration_compra_sec01
    run_migration_compra_sec01()
    run_migration_sprint4()
    run_migration_sprint5()
    run_migration_sprint6()
    run_migration_sprint7()
    run_migration_rbac()
    run_migration_sprint8b()
    run_migration_rbac04()
    seed_database()


@pytest.fixture(scope="session", autouse=True)
def setup_database_for_tests():
    run_setup_database_for_tests()


@pytest.fixture(scope="session", autouse=True)
def isolate_storage_for_tests(tmp_path_factory):
    """Isola o storage global da sessão de testes em diretório temporário, desabilitando Cloudflare R2 real."""
    orig_r2 = storage_service.r2_provider
    orig_local = storage_service.local_provider
    temp_uploads_dir = tmp_path_factory.mktemp("gestor_mei_test_uploads")
    storage_service.r2_provider = None
    storage_service.local_provider = LocalStorageProvider(base_dir=str(temp_uploads_dir))
    try:
        yield temp_uploads_dir
    finally:
        storage_service.r2_provider = orig_r2
        storage_service.local_provider = orig_local
