# To do

What could come after 0.2. Nothing here is promised, and nothing has a date.

## 1. Extensions that contain all of their logic

Today a file in [`src/extensions`](./src/extensions) only *turns on* something. The logic is spread in the code: an extension
is read in one place, recognized as the style of a text in another, and written in a third. A comma after the last value is
in `parser.ts`, `layout.ts`, `pieces.ts` and `values.ts`; keys without quotes also in `format.ts` and `keep-comments.ts`.

The aim is a file that has it all:

 - how it is **read**: what the scanner and the parser have to accept, and where;
 - how it is **recognized**: what in a text says that it is written in that way;
 - how it is **written**, when a text is written in that way.

Then to add an extension is to add a file, and to remove one is to remove it.

**When:** with the third or the fourth extension. With two of them, what they have in common would be a guess.

**The price:** `scanner.ts` and `parser.ts` are almost the ones of Microsoft, so that their changes can be merged. To open them
to the extensions is to move away from there. The other way is a reader of our own for `parse` and the functions that edit,
and to leave theirs to `ital8jsonc/jsonc-parser`.

**What must not change:**

 - without extensions, a text is JSON with comments and nothing else;
 - whoever accepts a text gives the same answer, whatever the other extensions are;
 - the rules about comments, and the check of the result before giving it back;
 - `extend('trailingComma')`, for who uses it.

## 2. New extensions, one at a time

Each one doubles the combinations to try: two of them are 4, five are 32.

What JSON5 has and is missing here, as an example. With the two extensions of today, 72 of its 114
[official tests](https://github.com/json5/json5-tests) give the right answer. The others need:

 - strings and keys in single quotes;
 - strings on more than one line, and more escapes;
 - hexadecimal numbers;
 - a plus sign before a number;
 - numbers that start or end with the point: `.5`, `5.`;
 - `Infinity` and `NaN`;
 - other blank characters, and escapes in the keys without quotes.

To decide for each one: what happens when a value that JSON does not have, as `Infinity`, has to be written.

## 3. Collections

A file that is only a list of others:

```js
export const json5 = { includes: ['trailingComma', 'unquotedKeys', 'singleQuotes' /* … */] };
```

It was tried on a copy, and it is simple: what is named twice counts once, a collection can be in another one, and two that
name each other do not go on forever.

A collection takes the name of a format only when it passes all the tests of that format. JSON5 could be the first. JSON6 is
an example of something harder, that is not only a list:

 - it has values that JSON does not have: `undefined`, and empty places in an array. `[1,,2]` would be written as
   `[1,null,2]`, and `{a: undefined}` as `{}`;
 - it accepts keys as `content-type` without quotes, and JSON5 refuses them: `unquotedKeys` would mean two different things.

## Not for now: extensions written by others

What this library promises is that no comment is lost without saying so. It could not promise it for code that it does not
know.
