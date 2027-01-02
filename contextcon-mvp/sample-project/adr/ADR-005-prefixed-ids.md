# ADR-005 — Prefixed, opaque identifiers

Status: accepted

Public identifiers are opaque strings with a resource prefix: `ord_` for orders, `cus_` for
customers. Use `new_order_id()` / `new_customer_id()` (see R5). This keeps ids non-enumerable
and makes logs readable.
