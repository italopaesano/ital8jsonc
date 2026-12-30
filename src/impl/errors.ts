/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { EditErrorCode, JsoncEditError } from '../index.js';
import { Segment } from '../main.js';

/** An error with a code, for the programs: the message is for the people, and can change. */
export function editError(code: EditErrorCode, message: string): JsoncEditError {
	const Type = code === 'IndexOutOfRange' ? RangeError : code.startsWith('Invalid') ? TypeError : Error;
	return Object.assign(new Type(message), { code });
}

/** Who reads a file without saying its encoding has bytes, and not a text. */
export function checkText(text: unknown): void {
	if (typeof text !== 'string') {
		const type = typeof text === 'object' && text !== null ? text.constructor?.name || 'object' : String(text);
		const hint = ArrayBuffer.isView(text) ? ': a file must be read with its encoding, "utf8"' : '';
		throw editError('InvalidText', `The text must be a string, not ${type}${hint}`);
	}
}

export function show(path: readonly Segment[]): string {
	return path.length === 0 ? 'The root' : JSON.stringify(path);
}
