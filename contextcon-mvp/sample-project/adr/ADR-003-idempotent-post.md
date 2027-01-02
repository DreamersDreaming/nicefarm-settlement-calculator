# ADR-003 — POST endpoints accept an Idempotency-Key

Status: accepted

Every state-changing `POST` endpoint reads the `Idempotency-Key` header. A repeated key returns
the first stored response instead of creating a second resource. The service layer records the
key with the created id in the `idempotency_keys` table through the repository.
