import yaml from 'js-yaml'

// Match Loader's JSON dialect and keep expressions as data; only the host evaluates them.
export const declarationSchema: yaml.Schema = yaml.JSON_SCHEMA.extend(new yaml.Type('tag:yaml.org,2002:js', {
  kind: 'scalar', construct: (value: string) => ({ __jsExpr: value }),
  predicate: (value: unknown) => !!value && typeof value === 'object'
    && Object.keys(value).length === 1 && typeof (value as { __jsExpr?: unknown }).__jsExpr === 'string',
  represent: (value: object) => (value as { __jsExpr: string }).__jsExpr,
}))

