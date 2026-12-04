import logging
import pytest
from app import config as config_mod
from app import security as security_mod
from app.config import Settings, INSECURE_SECRET_KEYS

LEGACY_KEY = "gestor-mei-super-secret-key-change-in-production-2026"
VALID_STRONG_KEY = "9f4b2c8e1a7d6f03b5c4e2a8d1f9b7c3e5a1d9f7b3c1e9a7d5f3b1c9e7a5d3f1"


@pytest.mark.parametrize("env_value", ["", "   ", "qa-custom", "unknown-env"])
def test_fail_closed_blocks_missing_empty_or_unknown_environment(monkeypatch, env_value):
    monkeypatch.delenv("ENVIRONMENT", raising=False)
    monkeypatch.delenv("ENV", raising=False)
    monkeypatch.setenv("SECRET_KEY", VALID_STRONG_KEY)

    s = Settings(ENVIRONMENT=env_value, SECRET_KEY=VALID_STRONG_KEY)
    assert s.is_known_environment is False
    assert s.is_development is False
    assert s.should_seed is False
    assert s.should_enable_docs is False
    assert s.ACCESS_TOKEN_EXPIRE_MINUTES == 120
    with pytest.raises(RuntimeError, match="ENVIRONMENT"):
        s.validate_runtime_security()


def test_fail_closed_blocks_when_environment_absent_in_os_environ(monkeypatch):
    monkeypatch.delenv("ENVIRONMENT", raising=False)
    monkeypatch.delenv("ENV", raising=False)
    monkeypatch.delenv("SECRET_KEY", raising=False)

    s = Settings()
    assert s.ENVIRONMENT == ""
    assert s.SECRET_KEY == ""
    with pytest.raises(RuntimeError):
        s.validate_runtime_security()


@pytest.mark.parametrize("local_env", ["development", "dev", "local", "test"])
def test_local_explicit_environments_generate_stable_ephemeral_key(monkeypatch, local_env):
    monkeypatch.delenv("SECRET_KEY", raising=False)
    s1 = Settings(ENVIRONMENT=local_env)
    s2 = Settings(ENVIRONMENT=local_env)

    s1.validate_runtime_security()
    assert s1.is_local_environment is True
    assert len(s1.SECRET_KEY) >= 32
    assert s1.SECRET_KEY not in INSECURE_SECRET_KEYS
    # Estável na mesma instância e distinta entre instâncias
    assert s1.SECRET_KEY == s1.SECRET_KEY
    assert s1.SECRET_KEY != s2.SECRET_KEY
    assert s1.ACCESS_TOKEN_EXPIRE_MINUTES == 720


@pytest.mark.parametrize("local_env", ["development", "dev", "local", "test"])
@pytest.mark.parametrize("bad_key", [LEGACY_KEY, "curta-123", "my-super-secret-value-1234567890123"])
def test_local_explicit_environments_reject_legacy_or_short_key(local_env, bad_key):
    s = Settings(ENVIRONMENT=local_env, SECRET_KEY=bad_key)
    with pytest.raises(RuntimeError):
        s.validate_runtime_security()


@pytest.mark.parametrize("restricted_env", ["production", "prod", "staging", "homolog", "beta", "preview"])
@pytest.mark.parametrize("bad_key", ["", "   ", "curta", LEGACY_KEY, "change-me-please-123456789012345678"])
def test_production_and_homolog_block_missing_empty_short_or_insecure_key(monkeypatch, restricted_env, bad_key):
    monkeypatch.delenv("SECRET_KEY", raising=False)
    s = Settings(ENVIRONMENT=restricted_env, SECRET_KEY=bad_key)
    assert s.is_local_environment is False
    assert s.should_seed is False
    assert s.ACCESS_TOKEN_EXPIRE_MINUTES == 120
    with pytest.raises(RuntimeError):
        s.validate_runtime_security()


@pytest.mark.parametrize("restricted_env", ["production", "prod", "staging", "homolog", "beta", "preview"])
def test_production_and_homolog_accept_valid_exclusive_key(restricted_env):
    s = Settings(ENVIRONMENT=restricted_env, SECRET_KEY=VALID_STRONG_KEY)
    s.validate_runtime_security()
    assert s.SECRET_KEY == VALID_STRONG_KEY
    assert s.should_seed is False
    assert s.should_enable_docs is False


def test_no_default_dev_secret_key_fallback_attribute():
    assert not hasattr(config_mod, "DEFAULT_DEV_SECRET_KEY")


def test_security_guard_blocks_jwt_encode_and_decode_with_insecure_or_empty_key(monkeypatch):
    valid_token = security_mod.create_access_token({"sub": "user@teste.com", "user_id": 1, "role": "OWNER"})
    assert security_mod.decode_token(valid_token)["sub"] == "user@teste.com"

    for bad in ("", "short", LEGACY_KEY):
        monkeypatch.setattr(security_mod.settings, "SECRET_KEY", bad)
        with pytest.raises(RuntimeError, match="SECRET_KEY"):
            security_mod.create_access_token({"sub": "user@teste.com"})
        with pytest.raises(RuntimeError, match="SECRET_KEY"):
            security_mod.decode_token(valid_token)


def test_secret_key_never_exposed_in_logs_or_exceptions(caplog):
    probe_bad_secret = "super-secret-marker-should-never-appear-in-logs-or-errors"
    s = Settings(ENVIRONMENT="production", SECRET_KEY=probe_bad_secret)
    with caplog.at_level(logging.DEBUG):
        with pytest.raises(RuntimeError) as exc_info:
            s.validate_runtime_security()
    assert probe_bad_secret not in str(exc_info.value)
    assert probe_bad_secret not in caplog.text
