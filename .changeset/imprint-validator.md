---
"@consent-kit/schema": patch
---

The registry validator accepts the `imprint` section. In 0.2.0 the precompiled validator that ships with `@consent-kit/schema` was generated before the imprint was added to the schema, so `consent-kit check` and `parseRegistry` refused an `imprint` block as `schema/unknown-property`, and the imprint documents could not be generated.
