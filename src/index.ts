/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { createJsonc } from './impl/jsonc.js';
import { JSONPath, Segment } from './main.js';

// The functions of this library. Those that come from Microsoft's jsonc-parser are in main.ts, and are published apart, as
// `ital8jsonc/jsonc-parser`: `parse` has the same name here, and does something else.

export type { JSONPath, Segment } from './main.js';

/**
 * What {@linkcode parse} throws: a `SyntaxError` that says where the text is broken.
 */
export interface JsoncSyntaxError extends SyntaxError {
	/** The error, with the name that `printParseErrorCode` of jsonc-parser gives to it, or `TooDeep` for more than 1000 levels. */
	code: string;
	/** Where the error starts, counted from 0. */
	offset: number;
	/** The same position as a line and a column, both counted from 1. */
	line: number;
	column: number;
}

/**
 * What {@linkcode setValue}, {@linkcode insertValue}, {@linkcode removeValue} and {@linkcode renameKey} throw when they
 * refuse to do something. If the text is broken, they throw a {@linkcode JsoncSyntaxError} instead. {@linkcode parse} throws
 * one of these if the text is not a string, and {@linkcode extend} if it does not know a name.
 */
export interface JsoncEditError extends Error {
	code: EditErrorCode;
}

/**
 * - `InvalidText`, `InvalidPath`, `InvalidValue`, `InvalidOptions` (a `TypeError`): what was given makes no sense.
 * - `PathNotFound`: the object to insert into, or the key to insert next to, does not exist.
 * - `NotAContainer`: there is something else where the path wants an object, or an array.
 * - `IndexOutOfRange` (a `RangeError`): the array would have a hole.
 * - `KeyExists`: the object already has a key with that name.
 * - `DuplicateKey`: the key is written more than once in the same object.
 * - `UnknownExtension` (a `TypeError`): there is no extension with the name given to {@linkcode extend}.
 * - `InternalError`: a bug of this package. The text has not been changed.
 */
export type EditErrorCode = 'InvalidText' | 'InvalidPath' | 'InvalidValue' | 'InvalidOptions' | 'PathNotFound' | 'NotAContainer' | 'IndexOutOfRange'
	| 'KeyExists' | 'DuplicateKey' | 'UnknownExtension' | 'InternalError';

/**
 * The result of {@linkcode setValue}, {@linkcode insertValue}, {@linkcode removeValue} and {@linkcode renameKey}.
 */
export interface EditedText {
	/**
	 * The new text, or the same one if there was nothing to change.
	 */
	text: string;
	changed: boolean;
	/**
	 * The comments that could not be kept, in the order of the text, because what they were about is no longer there. The
	 * comments of what you remove go away with it, and are not listed.
	 */
	droppedComments: DroppedComment[];
}

export interface DroppedComment {
	/**
	 * What the comment was about, in the old text: a key, an element, or the object or array it was in.
	 */
	path: JSONPath;
	/**
	 * The comment as it was written, with its `//`.
	 */
	text: string;
}

/**
 * Where to put a new key: before another key of the same object, and its comments, or after it. Only one of the two.
 * Without options it goes at the end of the object.
 */
export type InsertionOptions = { before?: string; after?: undefined } | { after?: string; before?: undefined };

/**
 * The functions of this library. The ones that are exported on their own accept JSON with comments, and nothing else.
 */
export interface Jsonc {
	/**
	 * Parses the given text and returns the object the JSON content represents. As `JSON.parse`, it never returns the value of
	 * a broken text: on the first error it throws a `SyntaxError` with the position, see {@linkcode JsoncSyntaxError}.
	 *
	 * It accepts JSON, comments and a leading byte order mark. If a text is refused only because it needs an extension, the
	 * error says which one: see {@linkcode extend}.
	 */
	parse(text: string): any;

	/**
	 * Sets a value and keeps the comments. Only what is different is written again: with a whole object or array as value,
	 * the parts that do not change keep their comments and their layout.
	 *
	 * @param text JSON with comments. If it is broken, a `SyntaxError` is thrown as in {@linkcode Jsonc.parse}.
	 * @param path Keys and indexes, from the root. An empty path is the whole document. What does not exist is created;
	 * for an array the index can be, at most, the one after the last element.
	 * @param value Anything JSON can write. The order of the keys does not count: they stay where they are.
	 * @param options Where to put the key, if it is new.
	 * @throws A {@linkcode JsoncEditError} if it cannot be done.
	 */
	setValue(text: string, path: readonly Segment[], value: unknown, options?: InsertionOptions): EditedText;

	/**
	 * Inserts a value and keeps the comments. In an array, the last segment of the path is the index the new element will
	 * have, or -1 to add it at the end. In an object it is a key that must not exist yet.
	 */
	insertValue(text: string, path: readonly Segment[], value: unknown, options?: InsertionOptions): EditedText;

	/**
	 * Removes a key or an array element, together with its comments. If it does not exist, nothing changes.
	 */
	removeValue(text: string, path: readonly Segment[]): EditedText;

	/**
	 * Renames a key, which stays in its place with its value and its comments. If it does not exist, nothing changes. If the
	 * object already has the new key, an error is thrown.
	 *
	 * @param path The path of the key with its old name.
	 * @param newKey The new name.
	 */
	renameKey(text: string, path: readonly Segment[], newKey: string): EditedText;
}

/**
 * What can be added to JSON with comments:
 * - `trailingComma`: a comma after the last value, `[1, 2,]`.
 * - `unquotedKeys`: keys without quotes, when they are JavaScript identifiers, `{ port: 8080 }`.
 */
export type ExtensionName = 'trailingComma' | 'unquotedKeys';

/**
 * The same functions, for texts that can have something more than JSON with comments. Those of the package, and those that
 * others have extended, do not change.
 *
 * What is written follows the text: a file that has no trailing commas does not get them.
 *
 * @throws A {@linkcode JsoncEditError} with the code `UnknownExtension` if there is no extension with that name.
 */
export function extend(...names: ExtensionName[]): Jsonc {
	return createJsonc(names);
}

const base = createJsonc([]);

/** The value of a text, that is JSON with comments. A broken text has none: it throws. See {@linkcode Jsonc.parse}. */
export const parse: Jsonc['parse'] = base.parse;

/** Changes a value, or adds it if it does not exist, and keeps the comments. See {@linkcode Jsonc.setValue}. */
export const setValue: Jsonc['setValue'] = base.setValue;

/** Adds a value, in a position of an array or as a new key of an object, and keeps the comments. See {@linkcode Jsonc.insertValue}. */
export const insertValue: Jsonc['insertValue'] = base.insertValue;

/** Removes a key or an element, with its comments. See {@linkcode Jsonc.removeValue}. */
export const removeValue: Jsonc['removeValue'] = base.removeValue;

/** Renames a key, that stays in its place. See {@linkcode Jsonc.renameKey}. */
export const renameKey: Jsonc['renameKey'] = base.renameKey;
