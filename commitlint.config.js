/** Conventional Commits, with scopes limited to the workspace's packages and areas. */
export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'scope-enum': [
      2,
      'always',
      [
        'schema',
        'compiler',
        'guard',
        'storage',
        'eslint-plugin',
        'documents',
        'presets',
        'audit',
        'cli',
        'server',
        'example',
      'website',
        'deps',
        'release',
        'repo',
      ],
    ],
  },
};
