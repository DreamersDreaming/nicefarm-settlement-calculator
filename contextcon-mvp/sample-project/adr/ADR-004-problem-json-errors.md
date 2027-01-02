# ADR-004 — Errors are RFC 7807 problem+json

Status: accepted

Errors are raised as a `ProblemError` carrying `type`, `title`, `status`, `detail` and the
request `trace_id`, and rendered by one exception handler as `application/problem+json`
(R1). Clients rely on `trace_id` to quote in support tickets.
