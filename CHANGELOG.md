# ital8jsonc

0.2.0, not released yet
=================
The main entry point is now strict, and has only the functions of this library. What to change, coming from 0.1:

| 0.1 | 0.2 |
|---|---|
| `parseStrict(text)` | `extend('trailingComma', 'unquotedKeys').parse(text)` reads the same texts; `parse(text)` reads JSON with comments only |
| `setValue`, `insertValue`, `removeValue`, `renameKey` | the same names. They refuse trailing commas and keys without quotes, unless they come from `extend` |
| `parse(text, errors)`, `modify`, `format`, `visit` and all the others of `jsonc-parser` | the same names, from `ital8jsonc/jsonc-parser` |

- `parse` replaces `parseStrict`. It accepts JSON and comments, as the specification at jsonc.org says, and has no options.
  Called as the one of `jsonc-parser`, with a list of errors, it says where that one is.
- new function `extend`: the same functions, for texts that can also have a comma after the last value (`trailingComma`) or
  keys without quotes (`unquotedKeys`). It gives a copy, and changes nobody else.
- when a text is refused only because it needs an extension, the error says which one.
- the same mistake has the same name in the errors, whatever the extensions are.
- in a text that starts with a byte order mark, the `offset` of an error of the functions that edit was one less than it
  should.
- new error code `UnknownExtension`, new types `Jsonc` and `ExtensionName`.

0.1.0 2026-12-29
=================
- first version of the fork, from `jsonc-parser` at commit `edc18ef` (after `4.0.0-next.2`).
- new functions that change a text and keep its comments: `setValue`, `insertValue`, `removeValue`, `renameKey`.
- new function `parseStrict`: it throws on a broken text, instead of giving back a part of it.
- new option `ParseOptions.allowUnquotedKeys`: accepts `{ port: 8080 }`. Off by default. `modify`, `format` and `getLocation`
  accept those keys without asking.
- the errors of the new functions have a `code`: the types are `JsoncSyntaxError` and `JsoncEditError`.
- `modify` keeps the comments of properties and array elements when it adds or removes one, and no longer gives a broken
  text when it removes the only property, or one that is followed by the bracket on the same line.
- `modify`, when it cannot add something, calls it by its name: it said "index" for a property, and "property" for an index.
- `modify` no longer writes `undefined`, when asked to remove the element `-1`, nor breaks a text that ends right after a key.
- `modify` on a text without its last bracket no longer takes the one of the value before it, and keeps the comments.
- `format` no longer breaks a comment on several lines when the range starts inside it.
- `format`, `modify` and `applyEdits` take a time that grows with the length of the text, and no longer with its square.
- `ScanError`, `SyntaxKind` and `ParseErrorCode` are plain enums in the types: with `isolatedModules`, TypeScript refused
  to use them.
- fixes from pull requests that are waiting in `jsonc-parser`, with thanks to their authors:
  - 133 (RKS), 147 (Pharex38) and 166 (Ath404): comments and commas around a removed or added property;
  - 139 (Jake Wang): removing an array element that does not exist is an error, and no longer removes another one;
  - 145 (Alexander G Ammann): with a key written twice, `modify` changes the one that `parse` reads;
  - 148 (Pharex38): `stripComments` with a replacement character keeps the offsets;
  - 153 (Federico Brancasi): removing something inside an object that does not exist changes nothing, and does not throw.
  - 142 (fhgffy): `Location.matches` understands `**`;
  - 149 (nyvexis1): `getNodePath` of a property includes its key. Removing that path removed the whole object;
  - 150 (pasmud): a comment that is never closed is not longer than the text;
  - 155 (Pradeep Ramola): the scanner gives the right line and character after `setPosition`;
  - 157 (Pradeep Ramola) and 169 (QMSFengShao): `format` with `keepLines` neither doubles nor loses the first blank lines;
  - 159 (Pradeep Ramola): in `visit`, skipping an object or array no longer hides what comes after it;
  - 167 (Jaideep Pyne): `isAtPropertyKey` is false after an object is closed.
- the package works with both `require` and `import`.
- requires Node.js 22 or later.

# jsonc-parser, before the fork

4.0.0-next.1 2026-03-04
=================
- package is now ESM-only.
- remove UMD build and package entrypoints.


3.3.0 2022-06-24
=================
- `JSONVisitor.onObjectBegin` and `JSONVisitor.onArrayBegin` can now return `false` to instruct the visitor that no children should be visited.


3.2.0 2022-08-30
=================
- update the version of the bundled Javascript files to `es2020`.
- include all `const enum` values in the bundled JavaScript files (`ScanError`, `SyntaxKind`, `ParseErrorCode`).

3.1.0 2022-07-07
==================
  * added new API `FormattingOptions.keepLines` : It leaves the initial line positions in the formatting.

3.0.0 2020-11-13
==================
  * fixed API spec for `parseTree`. Can return `undefine` for empty input.
  * added new API `FormattingOptions.insertFinalNewline`.


2.3.0 2020-07-03
==================
  * new API `ModificationOptions.isArrayInsertion`: If `JSONPath` refers to an index of an array and `isArrayInsertion` is `true`, then `modify` will insert a new item at that location instead of overwriting its contents.
  * `ModificationOptions.formattingOptions` is now optional. If not set, newly inserted content will not be formatted.


2.2.0 2019-10-25
==================
  * added `ParseOptions.allowEmptyContent`. Default is `false`.
  * new API `getNodeType`: Returns the type of a value returned by parse.
  * `parse`: Fix issue with empty property name

2.1.0 2019-03-29
==================
 * `JSONScanner` and `JSONVisitor` return lineNumber / character.

2.0.0 2018-04-12
==================
  * renamed `Node.columnOffset` to `Node.colonOffset`
  * new API `getNodePath`: Gets the JSON path of the given JSON DOM node
  * new API `findNodeAtOffset`: Finds the most inner node at the given offset. If `includeRightBound` is set, also finds nodes that end at the given offset.

1.0.3 2018-03-07
==================
  * provide ems modules

1.0.2 2018-03-05
==================
  * added the `visit.onComment` API, reported when comments are allowed.
  * added the `ParseErrorCode.InvalidCommentToken` enum value, reported when comments are disallowed.

1.0.1
==================
  * added the `format` API: computes edits to format a JSON document.
  * added the `modify` API: computes edits to insert, remove or replace a property or value in a JSON document.
  * added the `allyEdits` API: applies edits to a document

1.0.0
==================
 * remove nls dependency (remove `getParseErrorMessage`)

0.4.2 / 2017-05-05
==================
 * added `ParseError.offset` & `ParseError.length`

0.4.1 / 2017-04-02
==================
 * added `ParseOptions.allowTrailingComma`

0.4.0 / 2017-02-23
==================
  * fix for `getLocation`. Now `getLocation` inside an object will always return a property from inside that property. Can be empty string if the object has no properties or if the offset is before a actual property  `{ "a": { | }} will return location ['a', ' ']`

0.3.0 / 2017-01-17
==================
  * Updating to typescript 2.0