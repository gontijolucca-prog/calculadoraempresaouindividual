-- Estudo 360 — base de dados da app (`estudo360-data`, binding DATA_DB)
-- Migração 0002: índice de change_log por updated_at (limpeza de linhas antigas / auditoria).
CREATE INDEX IF NOT EXISTS idx_change_log_updated ON change_log(updated_at);
