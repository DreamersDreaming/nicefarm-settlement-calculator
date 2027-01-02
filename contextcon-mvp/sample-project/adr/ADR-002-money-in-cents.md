# ADR-002 — Money is an integer in minor units

Status: accepted

We store and transport money as integers in minor units (`amount_cents`, `total_cents`).
No floating point arithmetic on money anywhere (see R4). Currency is a separate ISO-4217
string field, default `KRW`.
