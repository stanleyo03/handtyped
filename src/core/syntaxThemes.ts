import type { SyntaxTheme } from './themeFile.ts';

type Roles = { comment: string; string: string; number: string; keyword: string; name: string; type: string };

function syntax(roles: Roles): SyntaxTheme {
  const rule = (scope: string[], foreground: string) => ({ scope, settings: { foreground } });
  return {
    settings: [
      rule(['comment', 'punctuation.definition.comment'], roles.comment),
      rule(['string', 'punctuation.definition.string', 'string.regexp'], roles.string),
      rule(['constant.numeric', 'constant.language', 'constant.character'], roles.number),
      rule(['keyword', 'storage', 'keyword.operator.new', 'entity.name.tag'], roles.keyword),
      rule(['entity.name.function', 'support.function', 'entity.other.attribute-name', 'support.type.property-name'], roles.name),
      rule(['entity.name.type', 'entity.name.class', 'support.type', 'support.class'], roles.type),
    ],
  };
}

/** Syntax colours for the themes that are Handtyped's own. The background and plain text come from the theme. */
export const OWN_SYNTAX: Record<string, SyntaxTheme> = {
  terminal: syntax({ comment: '#4f9d62', string: '#d7f77a', number: '#ffc24d', keyword: '#33e0b0', name: '#c8ffd6', type: '#8fe8ff' }),
  blueprint: syntax({ comment: '#8aa8dc', string: '#b8f0a8', number: '#ffb38a', keyword: '#ffd84d', name: '#8fd3ff', type: '#d9c2ff' }),
  'focus-dark': syntax({ comment: '#8d8f96', string: '#c9bfa6', number: '#c9bfa6', keyword: '#e8b04a', name: '#eceae4', type: '#eceae4' }),
  'focus-light': syntax({ comment: '#6b7078', string: '#4a5560', number: '#4a5560', keyword: '#0f766e', name: '#23272e', type: '#23272e' }),
};
