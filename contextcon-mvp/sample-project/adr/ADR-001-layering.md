# ADR-001 — Layering: router → service → repository

Status: accepted

Routers parse the request into a Pydantic model and call a service function. Services hold
business rules and call repository functions. Only repository functions touch SQL, and they
receive the caller's `conn`. Routers never import a DB driver.
