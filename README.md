# ital8jsonc

**Read and edit JSON with comments.** A fork of Microsoft's
[`jsonc-parser`](https://github.com/microsoft/node-jsonc-parser), for the format that VS Code
uses in its settings files.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

```
npm install ital8jsonc
```

```js
import { setValue } from 'ital8jsonc';

const text = `{
  "host": "localhost",
  "port": 8080 // behind the proxy
}`;

setValue(text, ['debug'], true).text;
// {
//   "host": "localhost",
//   "port": 8080, // behind the proxy
//   "debug": true
// }
```

What it does:

 - it [reads](#reading-a-text) JSON with comments, as the [specification](https://jsonc.org) says. A broken text is refused,
   and never read in part;
 - it [changes a text and keeps its comments](#changing-a-text), in objects and in arrays;
 - it accepts [something more](#more-than-json-with-comments), as a comma after the last value, only if you ask for it;
 - it has [all the functions of `jsonc-parser`](#the-functions-of-jsonc-parser), with the same names, in an entry point of their own.

This project is not affiliated with Microsoft, nor endorsed by it.

Usage
-----

Requires Node.js 22 or later. The package has no dependencies.

```js
import { parse } from 'ital8jsonc';           // ES modules
const { parse } = require('ital8jsonc');      // CommonJS
```

Reading a text
--------------

```js
parse('{ "requiresAuth": tru }');
// SyntaxError: Value expected at line 1, column 19
```

`parse(text)` accepts JSON, comments (`//` and `/* */`) and a leading byte order mark. As `JSON.parse`, it gives a value or it
throws: the error is a `SyntaxError` with `code`, `offset`, `line` and `column`.

A `__proto__` key in the text is a key like any other: it does not change the prototype of the object you get. Objects and
arrays can be up to 1000 levels, one inside the other.

More than JSON with comments
----------------------------

```js
parse('{ "port": 8080, }');
// SyntaxError: Property name expected at line 1, column 17. To accept it, add the extension "trailingComma"
```

`extend` gives you the same functions, for a wider syntax:

```js
import { extend } from 'ital8jsonc';

const jsonc = extend('trailingComma', 'unquotedKeys');

jsonc.parse('{ port: 8080, }');
// {"port":8080}

jsonc.setValue('{ port: 8080, }', ['host'], 'localhost').text;
// { port: 8080, host: "localhost", }
```

| Extension | What it accepts |
|---|---|
| `trailingComma` | A comma after the last value: `[1, 2,]`. The files of VS Code and TypeScript often have it |
| `unquotedKeys` | Keys without quotes, when they are JavaScript identifiers: `{ port: 8080 }`, but not `{ content-type: 1 }` |

It is a copy: `parse` and the others stay as strict as they were, for you and for any other package that uses this one. To
accept something is not to write it: what you add is written as the rest of the text, and a file that has no trailing commas
does not get them.

Changing a text
---------------

| Function | What it does |
|---|---|
| `setValue(text, path, value, options?)` | Changes a value, or adds it if it does not exist |
| `insertValue(text, path, value, options?)` | Adds a value: in an array at that index (`-1`: at the end), in an object as a new key |
| `removeValue(text, path)` | Removes a key or an element, with its comments |
| `renameKey(text, path, newKey)` | Renames a key, which stays in its place |

A path is an array of keys and indexes: `['rules', 0, 'to']`. With `{ before: 'key' }` or `{ after: 'key' }` a new key goes
next to another one, instead of at the end.

They do not touch any file. They give back an object:

 - `text`: the new text;
 - `changed`: `false` if there was nothing to do; the text is then the same;
 - `droppedComments`: the comments that could not be kept, each with its `path` and its `text`.

`setValue` also takes a whole object, or the whole document with the path `[]`. It finds what is different, and writes only
that:

```js
const config = parse(text);
config.port = 9090;
delete config.debug;
setValue(text, [], config).text;   // the rest is as it was, comments included
```

The order of the keys is not a difference: those that are already in the text stay where they are. A new key goes after the
one that comes before it in the new value. If something goes away right there, it takes its place: it can be the same thing
with another name.

The other three, on this text:

```js
const rules = `{
  "rules": [
    "/admin", // only for us
    "/old"
  ],
  // to be removed in 2027
  "legacy": true
}`;
```

```js
insertValue(rules, ['rules', 1], '/api').text;      // before "/old"; -1 is the end
// {
//   "rules": [
//     "/admin", // only for us
//     "/api",
//     "/old"
//   ],
//   // to be removed in 2027
//   "legacy": true
// }

removeValue(rules, ['legacy']).text;                // its comment goes with it, and the comma that is not needed
// {
//   "rules": [
//     "/admin", // only for us
//     "/old"
//   ]
// }

renameKey(rules, ['legacy'], 'compatible').text;    // the rest is the same text
```

When something cannot be done, they throw, and there is no new text. The message is for people, and can change; `code` is
for programs:

| `code` | Type | When |
|---|---|---|
| `InvalidText` | `TypeError` | The text is not a string: for example, it is a file that was read without `'utf8'` |
| `InvalidPath` | `TypeError` | The path is not made of keys and indexes, or it is empty where something is needed |
| `InvalidValue` | `TypeError` | JSON cannot write the value: a function, `NaN`, a `Map`, an object that contains itself… |
| `InvalidOptions` | `TypeError` | An option that does not exist, `before` and `after` together, or one of them in an array |
| `PathNotFound` | `Error` | Something is to be put inside, or next to, what does not exist |
| `NotAContainer` | `Error` | A key inside an array, an index inside an object, or anything inside a number |
| `IndexOutOfRange` | `RangeError` | It would leave a hole in the array |
| `KeyExists` | `Error` | `insertValue` or `renameKey` would write a key that is already there |
| `DuplicateKey` | `Error` | The key is written twice in the text: see rule 7 |
| `UnknownExtension` | `TypeError` | `extend` does not know that name |
| `TooDeep`, and [those of the parser](./src/main.ts) | `SyntaxError` | The text itself is wrong: the same error as `parse` |

```js
setValue('{ "port": 8080 }', ['port', 'number'], 1);
// Error: ["port"] is not an object: it cannot contain "number"
```

### Who owns a comment

```jsonc
{ // 4. the object
  // 3. nobody: a section

  // 1. "port"
  "port": 8080, // 2. "port", too
  "tags": ["a" /* 2. "a" */, /* 1. "b" */ "b"]
}
```

 1. The comments right above a key are its own.
 2. The comment beside a value, on the same line, is its own. Between two values on one line, the comma decides.
 3. An empty line separates: what is above it is of nobody, and stays where it is.
 4. The comment beside a `{` or a `[` is of the object, or of the array, if the line ends there. If a value follows on the
    same line, it is of that value.
 5. The same holds for the elements of an array. An element that changes place takes its comments along. Among equal
    elements there is no way to tell which one has moved: they are taken as staying in their place, if they can.
 6. What cannot be kept is in `droppedComments`. It happens when a value with comments inside is replaced by something of
    another type. And when `setValue` finds that something is gone while something new has come: it may be the same thing
    with another name. If you only remove, the comments go away with what they were about, and are not listed.
 7. If a key is written twice in the same object, it is refused: there is no way to know which one you mean.
 8. The new text is read again before you get it. If it did not say exactly what you asked, you would get an error, with
    the code `InternalError`.
 9. New text is written as the rest: line breaks, indentation, last comma, commas at the start of the line, quotes around
    the keys.

The functions of jsonc-parser
-----------------------------

```js
import { modify, visit } from 'ital8jsonc/jsonc-parser';
```

If you use `jsonc-parser`, this is the only thing to change. They have the fixes made after its version `4.0.0-next.2`, and
[some more](./CHANGELOG.md); and they work with both `require` and `import` (`jsonc-parser` 4 is ESM-only).

`parse` is in both entry points, and it is not the same. Here it is the one of Microsoft, that goes on when there is an error: it
gives back what it could read, and the errors are in a list that you have to remember to look at.

```js
import { parse as parseTolerantly } from 'ital8jsonc/jsonc-parser';

const errors = [];
parseTolerantly('{ "port": 8080, "requiresAuth": tru }', errors);
// {"port":8080}
```

Compared with jsonc-parser
--------------------------

On the 17 [test files](./src/test/files) that have quotes around their keys, removing each value and adding one to each
object and array, with `modify` and the same options:

| | jsonc-parser 3.3.1 | jsonc-parser 4.0.0-next.2 | ital8jsonc |
|---|---|---|---|
| Values removed | 692 | 692 | 692 |
| … the text can no longer be read, or says something else | 22 | 5 | 0 |
| … comments lost, or left to something else, by the rules above | 155 | 155 | 0 |
| Values added | 204 | 204 | 204 |
| … the comment of the last value goes to the new one | 17 | 17 | 0 |

`jsonc-parser` never promised to know whose a comment is. It is still what you want to format JSON with comments, and to work
on it in an editor.

API of ital8jsonc/jsonc-parser
------------------------------

 - the *scanner* tokenizes the input string into tokens and token offsets
 - the *visit* function implements a 'SAX' style parser with callbacks for the encountered properties and values.
 - the *parseTree* function computes a hierarchical DOM with offsets representing the encountered properties and values.
 - the *parse* function evaluates the JavaScript object represented by JSON string in a fault tolerant fashion.
 - the *getLocation* API returns a location object that describes the property or value located at a given offset in a JSON document.
 - the *findNodeAtLocation* API finds the node at a given location path in a JSON DOM.
 - the *format* API computes edits to format a JSON document.
 - the *modify* API computes edits to insert, remove or replace a property or value in a JSON document.
 - the *applyEdits* API applies edits to a document.

`modify` follows the same rules about comments when it adds or removes something. It has two habits of its own: an object
that becomes empty stays on two lines, and removing the last value also removes the last comma. When it *changes* an object
or an array it writes it all again, without the comments inside: use `setValue` to keep them. With `formattingOptions` it
also lays out the lines around the change: a comment between two values on one line can end up beside the other one.

`modify`, `format`, `getLocation` and `stripComments` accept keys without quotes. `parse`, `parseTree` and `visit` accept
them only with the option `allowUnquotedKeys`. For all of these, a byte order mark is an error at the start of the text:
only the functions above know what it is.

### Scanner:
```typescript

/**
 * Creates a JSON scanner on the given text.
 * If ignoreTrivia is set, whitespaces or comments are ignored.
 */
export function createScanner(text: string, ignoreTrivia: boolean = false): JSONScanner;

/**
 * The scanner object, representing a JSON scanner at a position in the input string.
 */
export interface JSONScanner {
    /**
     * Sets the scan position to a new offset. A call to 'scan' is needed to get the first token.
     */
    setPosition(pos: number): any;
    /**
     * Read the next token. Returns the token code.
     */
    scan(): SyntaxKind;
    /**
     * Returns the zero-based current scan position, which is after the last read token.
     */
    getPosition(): number;
    /**
     * Returns the last read token.
     */
    getToken(): SyntaxKind;
    /**
     * Returns the last read token value. The value for strings is the decoded string content. For numbers it's of type number, for boolean it's true or false.
     */
    getTokenValue(): string;
    /**
     * The zero-based start offset of the last read token.
     */
    getTokenOffset(): number;
    /**
     * The length of the last read token.
     */
    getTokenLength(): number;
    /**
     * The zero-based start line number of the last read token.
     */
    getTokenStartLine(): number;
    /**
     * The zero-based start character (column) of the last read token.
     */
    getTokenStartCharacter(): number;
    /**
     * An error code of the last scan.
     */
    getTokenError(): ScanError;
}
```

### Parser:
```typescript

export interface ParseOptions {
    disallowComments?: boolean;
    allowTrailingComma?: boolean;
    /**
     * Accepts object keys without quotes, when they are identifiers: `{ port: 3000 }`.
     */
    allowUnquotedKeys?: boolean;
    allowEmptyContent?: boolean;
}
/**
 * Parses the given text and returns the object the JSON content represents. On invalid input, the parser tries to be as fault tolerant as possible, but still return a result.
 * Therefore always check the errors list to find out if the input was valid.
 */
export declare function parse(text: string, errors?: {error: ParseErrorCode;}[], options?: ParseOptions): any;

/**
 * Assigns `value` to `obj[key]`, preserving `__proto__` as an own data property without invoking the prototype setter.
 */
export declare function setObjectProperty(obj: Record<string, unknown>, key: string, value: unknown): void;

/**
 * Parses the given text and invokes the visitor functions for each object, array and literal reached.
 */
export declare function visit(text: string, visitor: JSONVisitor, options?: ParseOptions): any;

/**
 * Visitor called by {@linkcode visit} when parsing JSON.
 *
 * The visitor functions have the following common parameters:
 * - `offset`: Global offset within the JSON document, starting at 0
 * - `startLine`: Line number, starting at 0
 * - `startCharacter`: Start character (column) within the current line, starting at 0
 *
 * Additionally some functions have a `pathSupplier` parameter which can be used to obtain the
 * current `JSONPath` within the document.
 */
export interface JSONVisitor {
    /**
     * Invoked when an open brace is encountered and an object is started. The offset and length represent the location of the open brace.
     * When `false` is returned, the array items will not be visited.
     */
    onObjectBegin?: (offset: number, length: number, startLine: number, startCharacter: number, pathSupplier: () => JSONPath) => void | boolean;

    /**
     * Invoked when a property is encountered. The offset and length represent the location of the property name.
     * The `JSONPath` created by the `pathSupplier` refers to the enclosing JSON object, it does not include the
     * property name yet.
     */
    onObjectProperty?: (property: string, offset: number, length: number, startLine: number, startCharacter: number, pathSupplier: () => JSONPath) => void;
    /**
     * Invoked when a closing brace is encountered and an object is completed. The offset and length represent the location of the closing brace.
     */
    onObjectEnd?: (offset: number, length: number, startLine: number, startCharacter: number) => void;
    /**
     * Invoked when an open bracket is encountered. The offset and length represent the location of the open bracket.
     * When `false` is returned, the array items will not be visited.*
     */
    onArrayBegin?: (offset: number, length: number, startLine: number, startCharacter: number, pathSupplier: () => JSONPath) => void | boolean;
    /**
     * Invoked when a closing bracket is encountered. The offset and length represent the location of the closing bracket.
     */
    onArrayEnd?: (offset: number, length: number, startLine: number, startCharacter: number) => void;
    /**
     * Invoked when a literal value is encountered. The offset and length represent the location of the literal value.
     */
    onLiteralValue?: (value: any, offset: number, length: number, startLine: number, startCharacter: number, pathSupplier: () => JSONPath) => void;
    /**
     * Invoked when a comma or colon separator is encountered. The offset and length represent the location of the separator.
     */
    onSeparator?: (character: string, offset: number, length: number, startLine: number, startCharacter: number) => void;
    /**
     * When comments are allowed, invoked when a line or block comment is encountered. The offset and length represent the location of the comment.
     */
    onComment?: (offset: number, length: number, startLine: number, startCharacter: number) => void;
    /**
     * Invoked on an error.
     */
    onError?: (error: ParseErrorCode, offset: number, length: number, startLine: number, startCharacter: number) => void;
}

/**
 * Parses the given text and returns a tree representation the JSON content. On invalid input, the parser tries to be as fault tolerant as possible, but still return a result.
 */
export declare function parseTree(text: string, errors?: ParseError[], options?: ParseOptions): Node | undefined;

export declare type NodeType = "object" | "array" | "property" | "string" | "number" | "boolean" | "null";
export interface Node {
    type: NodeType;
    value?: any;
    offset: number;
    length: number;
    colonOffset?: number;
    parent?: Node;
    children?: Node[];
}

```

### Utilities:
```typescript
/**
 * Takes JSON with JavaScript-style comments and remove
 * them. Optionally replaces every none-newline character
 * of comments with a replaceCharacter
 */
export declare function stripComments(text: string, replaceCh?: string): string;

/**
 * For a given offset, evaluate the location in the JSON document. Each segment in the location path is either a property name or an array index.
 */
export declare function getLocation(text: string, position: number): Location;

/**
 * A {@linkcode JSONPath} segment. Either a string representing an object property name
 * or a number (starting at 0) for array indices.
 */
export declare type Segment = string | number;
export declare type JSONPath = Segment[];
export interface Location {
    /**
     * The previous property key or literal value (string, number, boolean or null) or undefined.
     */
    previousNode?: Node;
    /**
     * The path describing the location in the JSON document. The path consists of a sequence strings
     * representing an object property or numbers for array indices.
     */
    path: JSONPath;
    /**
     * Matches the locations path against a pattern consisting of strings (for properties) and numbers (for array indices).
     * '*' will match a single segment, of any property name or index.
     * '**' will match a sequence of segments or no segment, of any property name or index.
     */
    matches: (patterns: JSONPath) => boolean;
    /**
     * If set, the location's offset is at a property key.
     */
    isAtPropertyKey: boolean;
}

/**
 * Finds the node at the given path in a JSON DOM.
 */
export function findNodeAtLocation(root: Node, path: JSONPath): Node | undefined;

/**
 * Finds the most inner node at the given offset. If includeRightBound is set, also finds nodes that end at the given offset.
 */
export function findNodeAtOffset(root: Node, offset: number, includeRightBound?: boolean) : Node | undefined;

/**
 * Gets the JSON path of the given JSON DOM node.
 * A property node, its key node and its value node share the same path.
 */
export function getNodePath(node: Node): JSONPath;

/**
 * Evaluates the JavaScript object of the given JSON DOM node
 */
export function getNodeValue(node: Node): any;

/**
 * Computes the edit operations needed to format a JSON document.
 *
 * @param documentText The input text
 * @param range The range to format or `undefined` to format the full content
 * @param options The formatting options
 * @returns The edit operations describing the formatting changes to the original document following the format described in {@linkcode EditResult}.
 * To apply the edit operations to the input, use {@linkcode applyEdits}.
 */
export function format(documentText: string, range: Range | undefined, options: FormattingOptions): EditResult;

/**
 * Computes the edit operations needed to modify a value in the JSON document.
 *
 * @param documentText The input text
 * @param path The path of the value to change. The path represents either to the document root, a property or an array item.
 * If the path points to an non-existing property or item, it will be created.
 * @param value The new value for the specified property or item. If the value is undefined,
 * the property or item will be removed.
 * @param options Options
 * @returns The edit operations describing the changes to the original document, following the format described in {@linkcode EditResult}.
 * To apply the edit operations to the input, use {@linkcode applyEdits}.
 */
export function modify(text: string, path: JSONPath, value: any, options: ModificationOptions): EditResult;

/**
 * Applies edits to an input string.
 * @param text The input text
 * @param edits Edit operations following the format described in {@linkcode EditResult}.
 * @returns The text with the applied edits.
 * @throws An error if the edit operations are not well-formed as described in {@linkcode EditResult}.
 */
export function applyEdits(text: string, edits: EditResult): string;

/**
 * An edit result describes a textual edit operation. It is the result of a {@linkcode format} and {@linkcode modify} operation.
 * It consist of one or more edits describing insertions, replacements or removals of text segments.
 * * The offsets of the edits refer to the original state of the document.
 * * No two edits change or remove the same range of text in the original document.
 * * Multiple edits can have the same offset if they are multiple inserts, or an insert followed by a remove or replace.
 * * The order in the array defines which edit is applied first.
 * To apply an edit result use {@linkcode applyEdits}.
 * In general multiple EditResults must not be concatenated because they might impact each other, producing incorrect or malformed JSON data.
 */
export type EditResult = Edit[];

/**
 * Represents a text modification
 */
export interface Edit {
    /**
     * The start offset of the modification.
     */
    offset: number;
    /**
     * The length of the modification. Must not be negative. Empty length represents an *insert*.
     */
    length: number;
    /**
     * The new content. Empty content represents a *remove*.
     */
    content: string;
}

/**
 * A text range in the document
*/
export interface Range {
    /**
     * The start offset of the range.
     */
    offset: number;
    /**
     * The length of the range. Must not be negative.
     */
    length: number;
}

/**
 * Options used by {@linkcode format} when computing the formatting edit operations
 */
export interface FormattingOptions {
    /**
     * If indentation is based on spaces (`insertSpaces` = true), the number of spaces that make an indent.
     */
    tabSize?: number;
    /**
     * Is indentation based on spaces?
     */
    insertSpaces?: boolean;
    /**
     * The default 'end of line' character. If not set, '\n' is used as default.
     */
    eol?: string;
    /**
     * If set, will add a new line at the end of the document.
     */
    insertFinalNewline?: boolean;
    /**
     * If true, will keep line positions as is in the formatting
     */
    keepLines?: boolean;
}

/**
 * Options used by {@linkcode modify} when computing the modification edit operations
 */
export interface ModificationOptions {
    /**
     * Formatting options. If undefined, the newly inserted code will be inserted unformatted.
    */
    formattingOptions?: FormattingOptions;
    /**
     * Default false. If `JSONPath` refers to an index of an array and `isArrayInsertion` is `true`, then
     * {@linkcode modify} will insert a new item at that location instead of overwriting its contents.
     */
    isArrayInsertion?: boolean;
    /**
     * Optional function to define the insertion index given an existing list of properties.
     */
    getInsertionIndex?: (properties: string[]) => number;
}
```


Tests
-----

`npm test` builds the package and runs every test in both module formats. Many of them do not have a list of cases, but a
property that must hold for any text:

 - the four functions are compared with a second, simpler implementation, that writes the whole document again;
 - every key of some [real configuration files](./src/test/files) is changed, renamed, removed and put back;
 - what is read is compared with `JSON.parse` and with another reader, on good texts and on broken ones;
 - all of this with every combination of the extensions: who accepts a text must give the same answer.

[JSONTestSuite](https://github.com/nst/JSONTestSuite) is there too: 283 texts that a JSON parser must accept, or must refuse.
The only three that go the other way have comments.

The random cases are the same at every run. To try many more of them: `TEST_ROUNDS=20 npm test`.

License
-------

(MIT License)

Copyright (c) Microsoft (`jsonc-parser`)
Copyright (c) 2026 Italo Paesano

See [LICENSE.md](./LICENSE.md).
