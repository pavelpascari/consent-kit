# @consent-kit/schema

The registry format of consent-kit: the TypeScript types and JSON Schema of `privacy.registry.yaml`, `parseRegistry` and `validateRegistry` with every validation rule, and the semantic diff between two registry versions that decides whether a change is material.

```sh
npm install --save-dev @consent-kit/schema
```

The JSON Schema is also shipped as a file, for editors:

```yaml
# yaml-language-server: $schema=./node_modules/@consent-kit/schema/registry.schema.json
```

This package does not resolve presets. To validate a registry that uses them, call `parseRegistry` from [`@consent-kit/presets`](https://www.npmjs.com/package/@consent-kit/presets) or [`@consent-kit/cli`](https://www.npmjs.com/package/@consent-kit/cli), which pass the built-in catalogue.

- [Registry reference](https://consent-kit.com/docs/manual/reference/registry/)
- [Validation rules](https://consent-kit.com/docs/manual/reference/validation-rules/)
- [Change classifications](https://consent-kit.com/docs/manual/reference/change-classifications/)

MIT licensed.
