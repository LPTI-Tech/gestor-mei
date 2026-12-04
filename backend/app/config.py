import os
import json
import logging
import secrets
from typing import List, Optional
from dotenv import load_dotenv
from pydantic import Field
from pydantic_settings import BaseSettings

# Carrega variáveis de ambiente do arquivo .env no diretório backend
_backend_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_env_path = os.path.join(_backend_root, ".env")
if os.path.isfile(_env_path):
    load_dotenv(_env_path, override=False)

logger = logging.getLogger("gestor_mei.security.config")

LOCAL_EXPLICIT_ENVIRONMENTS = {"development", "dev", "local", "test"}
DOCS_ENABLED_ENVIRONMENTS = {"development", "dev", "local"}
HOMOLOG_ENVIRONMENTS = {"staging", "homolog", "beta", "preview"}
PRODUCTION_ENVIRONMENTS = {"production", "prod"}
ALLOWED_ENVIRONMENTS = (
    LOCAL_EXPLICIT_ENVIRONMENTS | HOMOLOG_ENVIRONMENTS | PRODUCTION_ENVIRONMENTS
)

INSECURE_SECRET_KEYS = {
    "gestor-mei-super-secret-key-change-in-production-2026",
    "gestor-mei-local-dev-secret-key-2026-safe-environment-key",
    "change-me",
    "secret",
    "12345678",
    "password",
}

OFFICIAL_PROD_ORIGINS = [
    "https://gestor-mei-beta.vercel.app",
]

DEV_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
]


def _parse_cors_origins(raw_origins: Optional[str], is_dev: bool) -> List[str]:
    """
    Interpreta origens CORS configuradas em variável de ambiente (JSON ou string delimitada por vírgula),
    eliminando origens inseguras '*' em produção e garantindo apenas domínios autorizados.
    """
    parsed: List[str] = []
    if raw_origins:
        raw_str = raw_origins.strip()
        if raw_str.startswith("[") and raw_str.endswith("]"):
            try:
                parsed = json.loads(raw_str)
            except Exception:
                parsed = [x.strip() for x in raw_str.strip("[]").split(",") if x.strip()]
        else:
            parsed = [x.strip() for x in raw_str.split(",") if x.strip()]
    else:
        parsed = (DEV_ORIGINS + OFFICIAL_PROD_ORIGINS) if is_dev else OFFICIAL_PROD_ORIGINS.copy()

    clean_origins: List[str] = []
    for item in parsed:
        clean_item = str(item).strip().strip('"').strip("'").rstrip("/")
        if clean_item:
            clean_origins.append(clean_item)

    # Em ambiente de produção: remover obrigatoriamente wildcard '*'
    if not is_dev:
        if "*" in clean_origins:
            logger.warning("[SECURITY] Origem '*' descartada em produção para proteger credenciais CORS.")
            clean_origins = [o for o in clean_origins if o != "*"]
        if not clean_origins:
            clean_origins = OFFICIAL_PROD_ORIGINS.copy()

    # Preserva apenas itens únicos mantendo a ordem
    return list(dict.fromkeys(clean_origins))


class Settings(BaseSettings):
    PROJECT_NAME: str = "GESTOR MEI"
    VERSION: str = "1.4.0"
    API_PREFIX: str = "/api"

    # Environment & Seed Security Policy (SPRINT SECURITY 1)
    ENVIRONMENT: str = os.getenv("ENVIRONMENT", "").lower().strip()
    ENV: Optional[str] = os.getenv("ENV", None)
    SEED_DATABASE: bool = os.getenv("SEED_DATABASE", "false").lower().strip() in ("true", "1", "yes")

    # API Documentation Security Policy (SPRINT SECURITY 2)
    ENABLE_DOCS: bool = os.getenv("ENABLE_DOCS", "false").lower().strip() in ("true", "1", "yes")

    # MASTER Provisioning Credentials (SPRINT SECURITY 1 - FASE 1)
    MASTER_EMAIL: Optional[str] = os.getenv("MASTER_EMAIL", None)
    MASTER_PASSWORD: Optional[str] = os.getenv("MASTER_PASSWORD", None)
    MASTER_NAME: str = os.getenv("MASTER_NAME", "Administrador MASTER")

    # SPRINT RBAC 03: OAuth Social Login (Google & Microsoft Identity)
    GOOGLE_CLIENT_ID: Optional[str] = os.getenv("GOOGLE_CLIENT_ID", None)
    MICROSOFT_CLIENT_ID: Optional[str] = os.getenv("MICROSOFT_CLIENT_ID", None)
    MICROSOFT_TENANT_ID: str = os.getenv("MICROSOFT_TENANT_ID", "common")

    @property
    def is_local_environment(self) -> bool:
        return self.ENVIRONMENT in LOCAL_EXPLICIT_ENVIRONMENTS

    @property
    def is_development(self) -> bool:
        return self.ENVIRONMENT in DOCS_ENABLED_ENVIRONMENTS

    @property
    def is_homolog(self) -> bool:
        return self.ENVIRONMENT in HOMOLOG_ENVIRONMENTS

    @property
    def is_production(self) -> bool:
        return self.ENVIRONMENT in PRODUCTION_ENVIRONMENTS

    @property
    def is_known_environment(self) -> bool:
        return self.ENVIRONMENT in ALLOWED_ENVIRONMENTS

    @property
    def should_seed(self) -> bool:
        if not self.is_development:
            return False
        return self.SEED_DATABASE

    @property
    def should_enable_docs(self) -> bool:
        if self.is_development:
            return True
        if self.is_production or self.is_homolog:
            return self.ENABLE_DOCS
        return False

    # Database URL
    DATABASE_URL: str = os.getenv("DATABASE_URL", "sqlite:///./gestor_mei.db")

    # Security: SECRET_KEY & Tokens (SEC-SECRET-02: sem fallback estático)
    SECRET_KEY: str = Field(default="")
    ALGORITHM: str = "HS256"
    JWT_ISSUER: str = "gestor-mei-api"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 720

    # Password Reset Configuration (FEATURE-001)
    PASSWORD_RESET_EXPIRE_MINUTES: int = 15  # 15 minutes
    FRONTEND_URL: str = os.getenv("FRONTEND_URL", "http://localhost:5173")
    EMAIL_FROM: str = os.getenv("EMAIL_FROM", "GESTOR MEI <nao-responda@gestormei.com.br>")

    # Resend API
    RESEND_API_KEY: str = os.getenv("RESEND_API_KEY", "")

    # SMTP Fallback
    SMTP_HOST: str = os.getenv("SMTP_HOST", "")
    SMTP_PORT: int = int(os.getenv("SMTP_PORT", "587"))
    SMTP_USER: str = os.getenv("SMTP_USER", "")
    SMTP_PASSWORD: str = os.getenv("SMTP_PASSWORD", os.getenv("SMTP_PASS", ""))
    SMTP_TLS: bool = os.getenv("SMTP_TLS", "True").lower() in ("true", "1", "yes")

    # WhatsApp Background Notification (Evolution API / Z-API)
    WHATSAPP_API_URL: Optional[str] = os.getenv("WHATSAPP_API_URL", None)
    WHATSAPP_API_TOKEN: Optional[str] = os.getenv("WHATSAPP_API_TOKEN", None)

    # MEI Configuration
    MEI_DEFAULT_ANNUAL_LIMIT: float = 81000.00

    # Cloudflare R2 Storage (S3-Compatible Object Storage)
    R2_ACCOUNT_ID: Optional[str] = os.getenv("R2_ACCOUNT_ID", None)
    R2_ACCESS_KEY_ID: Optional[str] = os.getenv("R2_ACCESS_KEY_ID", None)
    R2_SECRET_ACCESS_KEY: Optional[str] = os.getenv("R2_SECRET_ACCESS_KEY", None)
    R2_BUCKET_NAME: Optional[str] = os.getenv("R2_BUCKET_NAME", None)
    R2_ENDPOINT_URL: Optional[str] = os.getenv("R2_ENDPOINT_URL", None)

    @property
    def is_r2_configured(self) -> bool:
        """Indica se as credenciais do Cloudflare R2 estão preenchidas para ativação do storage em nuvem."""
        return bool(
            self.R2_ACCOUNT_ID
            and self.R2_ACCESS_KEY_ID
            and self.R2_SECRET_ACCESS_KEY
            and self.R2_BUCKET_NAME
        )

    @property
    def r2_endpoint(self) -> Optional[str]:
        if self.R2_ENDPOINT_URL:
            return self.R2_ENDPOINT_URL
        if self.R2_ACCOUNT_ID:
            return f"https://{self.R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
        return None

    # CORS Origins (Carregadas e sanitizadas)
    CORS_ORIGINS: List[str] = []

    def __init__(self, **values):
        super().__init__(**values)
        # Normalização explícita de ENV / ENVIRONMENT (fail-closed: ausente/desconhecido nunca vira development)
        if "ENVIRONMENT" in values:
            env_raw = values["ENVIRONMENT"] or ""
        elif "ENV" in values and values["ENV"]:
            env_raw = values["ENV"] or ""
        else:
            env_raw = os.getenv("ENVIRONMENT") or os.getenv("ENV") or ""

        env_norm = str(env_raw).lower().strip()
        if env_norm in ("production", "prod"):
            self.ENVIRONMENT = "production"
        else:
            self.ENVIRONMENT = env_norm

        # Resolução de SECRET_KEY sem fallback estático versionado
        if "SECRET_KEY" in values:
            self.SECRET_KEY = str(values["SECRET_KEY"] or "").strip()
        else:
            self.SECRET_KEY = os.getenv("SECRET_KEY", "").strip()

        if self.is_local_environment and not self.SECRET_KEY:
            self.SECRET_KEY = secrets.token_urlsafe(48)
            logger.info("[SECURITY] Chave JWT efêmera gerada em memória para ambiente local explícito.")

        # Expiração de token: 720min (12h) apenas em ambientes locais explícitos; 120min (2h) nos demais
        if "ACCESS_TOKEN_EXPIRE_MINUTES" in values:
            self.ACCESS_TOKEN_EXPIRE_MINUTES = values["ACCESS_TOKEN_EXPIRE_MINUTES"]
        elif self.is_local_environment:
            raw_token_expire = os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES")
            self.ACCESS_TOKEN_EXPIRE_MINUTES = int(raw_token_expire) if raw_token_expire and raw_token_expire.strip().isdigit() else 720
        else:
            raw_token_expire = os.getenv("PROD_ACCESS_TOKEN_EXPIRE_MINUTES") or os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES")
            self.ACCESS_TOKEN_EXPIRE_MINUTES = int(raw_token_expire) if raw_token_expire and raw_token_expire.strip().isdigit() else 120

        raw_cors = os.getenv("CORS_ORIGINS")
        if not self.CORS_ORIGINS:
            self.CORS_ORIGINS = _parse_cors_origins(raw_cors, self.is_development)
        else:
            self.CORS_ORIGINS = _parse_cors_origins(",".join(self.CORS_ORIGINS), self.is_development)

    def validate_runtime_security(self):
        """
        Validação estrita fail-closed de segurança para inicialização da aplicação.
        Bloqueia ENVIRONMENT ausente/desconhecido e exige SECRET_KEY válida e não-padrão.
        """
        if not self.is_known_environment:
            env_label = self.ENVIRONMENT if self.ENVIRONMENT else "ausente"
            self._raise_security_error(
                f"A variável 'ENVIRONMENT' está {env_label} ou é desconhecida. "
                "Defina um ambiente explícito autorizado (development, dev, local, test, staging, homolog, beta, preview, production)."
            )

        if not self.SECRET_KEY:
            self._raise_security_error("A variável de ambiente 'SECRET_KEY' está ausente ou vazia.")
        if (
            self.SECRET_KEY in INSECURE_SECRET_KEYS
            or "super-secret" in self.SECRET_KEY.lower()
            or "change-me" in self.SECRET_KEY.lower()
        ):
            self._raise_security_error("A 'SECRET_KEY' está utilizando um valor padrão público ou padrão inseguro proibido.")
        if len(self.SECRET_KEY) < 32:
            self._raise_security_error(
                f"A 'SECRET_KEY' possui apenas {len(self.SECRET_KEY)} caracteres. O mínimo obrigatório é 32 caracteres criptográficos."
            )

        if self.is_production and "*" in self.CORS_ORIGINS:
            self._raise_security_error("A origem '*' é terminantemente proibida em ambiente de produção.")

    def validate_production_security(self):
        """Alias retrocompatível para validação estrita de segurança na inicialização."""
        self.validate_runtime_security()

    def _raise_security_error(self, motivo: str):
        banner = (
            "\n" + "=" * 80 + "\n"
            "[FATAL SECURITY ERROR] CONFIGURAÇÃO INSEGURA PARA PRODUÇÃO BLOQUEADA!\n"
            f"Motivo: {motivo}\n\n"
            "O startup do Gestor MEI foi INTERROMPIDO para proteção dos dados.\n"
            "Em produção ('ENVIRONMENT=production'), configure uma SECRET_KEY exclusiva e com no mínimo 32 caracteres:\n"
            "  No PowerShell: -join ((65..90) + (97..122) + (48..57) | Get-Random -Count 64 | ForEach-Object {[char]$_})\n"
            "  No Linux/Render: openssl rand -hex 32\n\n"
            "Configure as variáveis no painel do Render/Docker/Vercel.\n"
            "Documentação oficial: docs/DEPLOY_BETA.md\n"
            "=" * 80 + "\n"
        )
        logger.critical(banner)
        print(banner)
        raise RuntimeError(f"Configuração insegura para produção: {motivo}")

    class Config:
        case_sensitive = True


settings = Settings()

# Normalize database URL for SQLAlchemy 2.x
if settings.DATABASE_URL.startswith("postgres://"):
    settings.DATABASE_URL = settings.DATABASE_URL.replace("postgres://", "postgresql://", 1)
